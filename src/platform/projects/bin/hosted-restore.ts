import type { BinDetail } from '../../api';
import { aead, plaintextCode } from '../../vault/aead';
import { importCode, open } from '../../vault/crypto';
import type { LocalVault } from '../../vault/vault';
import { upgradeProject, validateProject } from '../projects';
import { openRevision, RevisionError } from '../revisions';
import type { Project } from '../types';
import { decodeBundle } from './bundle';
import { BinError, isBinError } from './errors';
import { hostedRemote } from './hosted-remote';
import { downloadBinAssets } from './hosted-assets';
import { planRestore } from './plan-restore';
import type { BinCommandContext } from './plan-trash';
import type { RestoreOptions } from './restore-prep';
import type { BinTarget } from './selection';
import type { BinEntityRef, BinEntry, BinManifest } from './types';
import { canonical } from './digest';

type Target = BinTarget;

export function checkDetail(
  detail: BinDetail,
  projectId: string,
  target: Target,
  action: 'restore' | 'device_export' = 'restore',
): BinEntityRef {
  if (detail.projectId !== projectId || detail.deletionId !== target.deletionId)
    throw new BinError('incomplete_recovery');
  if (detail.state !== 'retained') throw new BinError('not_retained');
  if (detail.version !== target.version) throw new BinError('stale_revision');
  for (const required of ['read', action] as const) {
    const capability = detail.capabilities[required];
    if (!capability?.allowed)
      throw new BinError(capability?.reason ?? 'forbidden', { action: required });
  }
  if (detail.entityKind === 'object')
    return { kind: 'object', projectId, objectId: detail.entityId };
  if (detail.entityKind === 'project' && detail.entityId === projectId && !detail.legacy)
    return { kind: 'project', projectId };
  if (detail.entityKind === 'surface' && detail.objectId)
    return { kind: 'surface', projectId, objectId: detail.objectId, surfaceId: detail.entityId };
  throw new BinError('incomplete_recovery');
}

/** Verifies the recovery payload, then opens or refreshes a clean device copy of the live head. */
export async function prepareHostedRestore(
  vault: LocalVault,
  organisationId: string,
  projectId: string,
  target: Target,
  options: {
    targets?: readonly Target[];
    generated?: readonly Target[];
    throughProject?: Target;
    inspect?: (entry: BinEntry) => BinCommandContext;
  } = {},
) {
  const queue = vault.revisions();
  const store = vault.bin();
  const remote = hostedRemote(queue.signal);
  if (!navigator.onLine) throw new BinError('offline');
  const checkpoint = (await queue.checkpoints()).find(({ project }) => project === projectId);
  if (
    checkpoint?.paused ||
    (await queue.drafts()).some(({ project }) => project === projectId) ||
    (await vault.binOutbox().list()).some((row) => row.projectId === projectId) ||
    (await vault.projects().changed(projectId, 0))?.revision !== checkpoint?.localRevision
  )
    throw new BinError('pending_sync');

  let hostedProject: RestoreOptions['hostedProject'];
  if (options.throughProject || (!options.targets && !options.inspect)) {
    const whole = (await remote.catalog(organisationId)).find(
      (row) =>
        row.projectId === projectId && row.entityKind === 'project' && row.state === 'retained',
    );
    if (
      options.throughProject &&
      (whole?.deletionId !== options.throughProject.deletionId ||
        whole.version !== options.throughProject.version)
    )
      throw new BinError('stale_revision');
    if (whole)
      hostedProject = {
        target: { deletionId: whole.deletionId, version: whole.version },
        legacy: whole.legacy,
      };
  }
  const state = await (
    hostedProject ? remote.restoreHead(target.deletionId) : queue.readRemote(projectId)
  ).catch((error: unknown) => {
    if (error instanceof RevisionError && [401, 403, 404].includes(error.status))
      throw new BinError('forbidden');
    throw error;
  });
  const head = state.head;
  if (!head || head.epoch !== state.epoch || (checkpoint && checkpoint.epoch !== head.epoch))
    throw new BinError('pending_sync');
  const code = aead.enabled
    ? await queue.projectCode(projectId, head.epoch).catch(() => {
        throw new BinError('incomplete_recovery');
      })
    : plaintextCode;
  const key = { epoch: head.epoch, key: await importCode(code) };

  const text = await openRevision(projectId, head, key);
  const graph = validateProject(JSON.parse(text) as Project, projectId);
  const targets = [];
  const selected = options.targets ?? [target];
  for (const item of selected) {
    const detail = await remote.detail(item.deletionId);
    targets.push({ detail, entity: checkDetail(detail, projectId, item) });
  }
  if (hostedProject && !hostedProject.legacy) {
    const detail = await remote.detail(hostedProject.target.deletionId);
    const entity = checkDetail(detail, projectId, hostedProject.target);
    if (entity.kind !== 'project') throw new BinError('incomplete_recovery');
    targets.push({ detail, entity });
  }
  for (const { entity } of [...targets]) {
    if (
      entity.kind === 'surface' &&
      !graph.objects.some(({ id }) => id === entity.objectId) &&
      !targets.some(
        ({ entity: parent }) => parent.kind === 'object' && parent.objectId === entity.objectId,
      )
    ) {
      if (options.targets && !options.generated?.length)
        throw new BinError('missing_parent', { objectId: entity.objectId });
      const ancestor = await hostedAncestor(remote, organisationId, projectId, entity.objectId);
      if (
        options.targets &&
        !options.generated?.some(
          ({ deletionId, version }) =>
            deletionId === ancestor.detail.deletionId && version === ancestor.detail.version,
        )
      )
        throw new BinError('stale_revision');
      targets.push(ancestor);
    }
  }

  // Verify every payload of the dependency group before caching any of them.
  const recovered = [];
  for (const row of targets)
    recovered.push(
      await downloadRecovery(remote, store, key.key, row.detail, row.entity, organisationId),
    );
  if (options.inspect) {
    const entry = recovered[0]!.sealed.row.entry;
    const captured = new Map(
      recovered.map(({ sealed, captured }) => [sealed.row.entry.deletionId, captured]),
    );
    const whole = hostedProject && !hostedProject.legacy && hostedProject.target.deletionId;
    if (whole) captured.set(whole, upgradeProject(graph));
    const plan = planRestore(
      {
        project: whole ? null : { ...graph, revision: head.revision },
        entry,
        catalog: recovered.map(({ sealed }) => sealed.row.entry),
        payloads: captured,
      },
      options.inspect(entry),
    );
    return { group: plan.group, hostedProject };
  }
  // A deleted hosted project keeps the originals pinned until the atomic restore. The
  // ordinary original reader opens again with the project, and can load them on demand.
  if (!hostedProject)
    for (const { sealed } of recovered) await downloadBinAssets(vault, projectId, sealed.pins);
  for (const { sealed } of recovered) await store.retain(sealed);
  if (!checkpoint) {
    if (!(await queue.acceptKey(projectId, head, code, text))) throw new BinError('stale_revision');
  } else if (head.revision !== checkpoint.revision) {
    if (head.revision < checkpoint.revision) throw new BinError('stale_revision');
    const next = await store.sealProject(projectId, checkpoint.localRevision + 1, text);
    await vault.binOutbox().refreshProject(checkpoint, next, head);
  }
  return { hostedProject };
}

/** The retained hosted object a surface restore needs; it returns in the same command. */
async function hostedAncestor(
  remote: ReturnType<typeof hostedRemote>,
  organisationId: string,
  projectId: string,
  objectId: string,
) {
  const row = (await remote.catalog(organisationId)).find(
    (row) =>
      row.projectId === projectId &&
      row.state === 'retained' &&
      row.entityKind === 'object' &&
      row.entityId === objectId &&
      !row.legacy,
  );
  if (!row) throw new BinError('missing_parent', { objectId });
  const detail = await remote.detail(row.deletionId);
  const target = { deletionId: row.deletionId, version: row.version };
  return { detail, entity: checkDetail(detail, projectId, target) };
}

export async function downloadRecovery(
  remote: ReturnType<typeof hostedRemote>,
  store: ReturnType<LocalVault['bin']>,
  key: CryptoKey,
  detail: BinDetail,
  entity: BinEntityRef,
  organisationId: string,
) {
  const { projectId } = entity;
  const { deletionId, version } = detail;
  const read = (purpose: string, envelope: { salt: string; ciphertext: string }) =>
    open(key, projectId, `bin:${deletionId}:${purpose}`, { ...envelope, version: 1 }).catch(() => {
      throw new BinError('incomplete_recovery');
    });
  const ref = { schema: detail.manifestSchema, sha256: detail.manifestSha256 };
  try {
    const manifest = JSON.parse(await read('manifest', detail.manifest)) as BinManifest;
    const deletedAt = Date.parse(detail.deletedAt);
    const recoverUntil = Date.parse(detail.recoverUntil);
    if (
      manifest.deletionId !== deletionId ||
      canonical(manifest.entity) !== canonical(entity) ||
      manifest.coverage.missing.length ||
      manifest.coverage.legacy ||
      manifest.chunks.length !== detail.chunkCount ||
      detail.chunkCount < 1 ||
      detail.chunkCount > 64 ||
      manifest.sourceRevision !== detail.sourceRevision ||
      !Number.isFinite(deletedAt) ||
      !Number.isFinite(recoverUntil)
    )
      throw new BinError('incomplete_recovery');
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for (let index = 0; index < detail.chunkCount; index++) {
      const envelope = JSON.parse(await remote.chunk(deletionId, index));
      chunks.push(
        Uint8Array.from(atob(await read(String(index), envelope)), (c) => c.charCodeAt(0)),
      );
    }
    const { captured } = await decodeBundle(ref, manifest, chunks);
    const entry: BinEntry = {
      deletionId,
      organisationId,
      entity,
      version,
      deletedAt,
      recoverUntil,
      state: 'retained',
      scope: 'hosted',
      provisional: false,
      pending: null,
      deletedBy: detail.deletedBy,
      manifest: ref,
      coverage: manifest.coverage,
      counts: manifest.counts,
      sourceRevision: manifest.sourceRevision,
      operationId: deletionId,
    };
    const display = detail.display && JSON.parse(await read('display', detail.display));
    const sealed = await store.seal({ manifest, ref, chunks }, entry, {
      name: captured.name,
      path:
        Array.isArray(display?.path) &&
        display.path.every((part: unknown) => typeof part === 'string')
          ? display.path
          : [],
    });
    return { sealed, captured, manifest };
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      error instanceof TypeError ||
      error instanceof DOMException ||
      (isBinError(error) && error.detail?.status === 404)
    )
      throw new BinError('incomplete_recovery');
    throw error;
  }
}
