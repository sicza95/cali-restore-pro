import type { RemoveProjectHostingData } from '../api';
import type { LocalVault } from '../vault/vault';
import { BinError } from './bin/errors';
import { captureHostedBin } from './bin/hosted-transfer';

/** Prepare removal against the same cloud head as the device copy checked by backup export. */
export async function prepareHostingRemoval(
  vault: LocalVault,
  organisation: string,
  project: string,
) {
  if (!navigator.onLine) throw new BinError('offline');
  const queue = vault.revisions();
  if ((await vault.binOutbox().list()).some((row) => row.projectId === project))
    throw new BinError('pending_sync');
  const base = (await queue.checkpoints()).find((row) => row.project === project);
  if (base) {
    const remote = await queue.readRemote(project);
    if (base.epoch !== remote.epoch || base.revision !== (remote.head?.revision ?? 0))
      throw new BinError('stale_revision');
  }
  await vault
    .projectBackups()
    .export(project)
    .catch((cause: unknown) => {
      throw Object.assign(new BinError('incomplete_recovery'), { cause });
    });
  const capture = await captureHostedBin(vault, organisation, project);
  const request = {
    confirm: true,
    expectedHead: base?.revision ? { epoch: base.epoch, revision: base.revision } : undefined,
    binTransfer: capture.binTransfer,
  } satisfies RemoveProjectHostingData['body'];
  return { ...request, deletionIds: capture.deletionIds, cachedRows: capture.cachedRows };
}
