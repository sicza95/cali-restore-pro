import { aead, plaintextCode } from '../../vault/aead';
import type { BinEntryRow } from '../../vault/bin-store';
import { importCode } from '../../vault/crypto';
import type { LocalVault } from '../../vault/vault';
import { BinError, isBinError } from './errors';
import { downloadBinAssets } from './hosted-assets';
import { BinTransportError, hostedRemote } from './hosted-remote';
import { checkDetail, downloadRecovery } from './hosted-restore';

async function hostedBinEntries(vault: LocalVault, organisationId: string, projectId: string) {
  if (!navigator.onLine) throw new BinError('offline');
  const remote = hostedRemote(vault.revisions().signal);
  const rows = await remote.catalog(organisationId);
  return rows.filter(
    (row) => row.projectId === projectId && row.state === 'retained' && !row.legacy,
  );
}

export async function hasHostedBin(vault: LocalVault, organisationId: string, projectId: string) {
  return (await hostedBinEntries(vault, organisationId, projectId)).length > 0;
}

async function checkDeviceSpace(bytes: number) {
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  if (
    estimate?.quota === 0 ||
    (estimate?.quota !== undefined && estimate.quota - (estimate.usage ?? 0) < bytes)
  )
    throw new BinError('quota_exceeded', { device: true });
}

/** Verify the entire hosted history before caching any entries or authorizing removal. */
export async function captureHostedBin(
  vault: LocalVault,
  organisationId: string,
  projectId: string,
) {
  try {
    const rows = await hostedBinEntries(vault, organisationId, projectId);
    if (!rows.length) return { binTransfer: {}, deletionIds: [], cachedRows: [] };
    const queue = vault.revisions();
    const remote = hostedRemote(queue.signal);
    const store = vault.bin();
    const details = [];
    for (const row of rows) {
      const detail = await remote.detail(row.deletionId);
      const entity = checkDetail(detail, projectId, row, 'device_export');
      details.push({ detail, entity });
    }
    const key = await recoveryKey(vault, projectId);
    const recovery = [];
    let bytes = 0;
    for (const { detail, entity } of details) {
      const { sealed, manifest } = await downloadRecovery(
        remote,
        store,
        key,
        detail,
        entity,
        organisationId,
      );
      if (
        !Number.isSafeInteger(manifest.logicalBytes) ||
        manifest.logicalBytes < 0 ||
        manifest.logicalBytes !== detail.logicalBytes
      )
        throw new BinError('incomplete_recovery');
      bytes += manifest.logicalBytes + manifest.chunks.reduce((sum, chunk) => sum + chunk.bytes, 0);
      recovery.push(sealed);
    }
    await checkDeviceSpace(bytes);
    const assets = [...new Set(recovery.flatMap(({ pins }) => pins))];
    await downloadBinAssets(vault, projectId, assets);
    if (assets.length) {
      const files = vault.files();
      for (const id of assets)
        if (!(await files.metadata({ project: projectId, id }).catch(() => undefined)))
          throw new BinError('incomplete_recovery');
    }
    const cachedRows = await store.retain(recovery, true);
    return {
      binTransfer: Object.fromEntries(rows.map(({ deletionId, version }) => [deletionId, version])),
      deletionIds: rows.map(({ deletionId }) => deletionId),
      cachedRows,
    };
  } catch (error) {
    if (!navigator.onLine || (error instanceof BinTransportError && error.status === 0))
      throw new BinError('offline');
    if (error instanceof DOMException && error.name === 'QuotaExceededError')
      throw new BinError('quota_exceeded', { device: true });
    if (
      isBinError(error) &&
      !error.detail?.action &&
      ['expired', 'not_retained', 'protocol_outdated'].includes(error.code)
    )
      throw new BinError('incomplete_recovery');
    throw error;
  }
}

async function recoveryKey(vault: LocalVault, projectId: string) {
  if (!aead.enabled) return importCode(plaintextCode);
  const queue = vault.revisions();
  const checkpoint = (await queue.checkpoints()).find(({ project }) => project === projectId);
  if (!checkpoint) throw new BinError('incomplete_recovery');
  return queue
    .projectKey(projectId, checkpoint.epoch)
    .then(({ key }) => key)
    .catch(() => {
      throw new BinError('incomplete_recovery');
    });
}

/** Switch the cached rows to device-only storage after the server accepts removal. */
export function finishHostedTransfer(
  vault: LocalVault,
  deletionIds: readonly string[],
  cachedRows: readonly BinEntryRow[],
  forgetSync = false,
) {
  return vault.bin().finishHostedTransfer(deletionIds, cachedRows, forgetSync);
}

/** A failed local finish keeps its marker and pins. Only a confirmed absence permits retry. */
export async function retryHostedTransfers(vault: LocalVault) {
  if (!navigator.onLine) return;
  const queue = vault.revisions();
  const store = vault.bin();
  const rows = await store.pendingHostedTransfers();
  const projects = new Set(rows.map(({ entry }) => entry.entity.projectId));
  for (const project of projects) {
    try {
      const response = await fetch(`/api/v1/hosted-projects/${project}/visibility`, {
        cache: 'no-store',
        redirect: 'error',
        signal: queue.signal,
      });
      if (response.status !== 404) continue;
      const body = (await response.json()) as { error?: string };
      if (body.error !== 'not_found') continue;
      // Visibility also hides trashed projects, whose hosting and Bin history still exist.
      const trashResponse = await fetch('/api/v1/hosted-project-trash', {
        cache: 'no-store',
        redirect: 'error',
        signal: queue.signal,
      });
      if (!trashResponse.ok) continue;
      const trash = (await trashResponse.json()) as { id: string }[];
      if (trash.some(({ id }) => id === project)) continue;
      const cached = rows.filter(({ entry }) => entry.entity.projectId === project);
      await finishHostedTransfer(
        vault,
        cached.map(({ entry }) => entry.deletionId),
        cached,
        true,
      );
    } catch {
      // Uncertain server state or a failed transaction leaves every row for the next load.
      queue.signal.throwIfAborted();
    }
  }
}
