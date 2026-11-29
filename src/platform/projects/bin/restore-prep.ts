import type { BinDocuments, ProjectWrite } from '../../vault/bin-store';
import type { BinOutboxRow } from '../../vault/bin-outbox';
import { upgradeProject } from '../projects';
import type { ProjectV2, SavedProject, SavedProjectV2 } from '../types';
import { decodeBundle } from './bundle';
import { BinError } from './errors';
import { checkBatchVersions } from './batch';
import type { BinTarget } from './selection';
import { operationDigest } from './digest';
import { applyGraphEdits } from './graph';
import { terminalFence } from './plan-purge';
import { planRestoreGroup, type BinRestoreInput, type BinRestorePlan } from './plan-restore';
import type { BinCommandContext } from './plan-trash';
import type { BinEntity } from './subtree';
import type { BinEntry } from './types';
import type { LocalVault } from '../../vault/vault';
import type { BinRecoveryBody } from './capture';
import { restoreDocuments } from './restore-documents';
import { sealRestoreSplits } from './seal-restore-splits';

export const stripRevision = (project: SavedProjectV2) => {
  const value: Partial<SavedProjectV2> = { ...project };
  delete value.revision;
  return value;
};

export async function decodedEntry(store: BinDocuments, deletionId: string) {
  const { row, manifest, chunks } = await store.payload(deletionId);
  if (!row.entry.manifest) throw new Error('Bin entry has no manifest');
  return { manifest, body: await decodeBundle(row.entry.manifest, manifest, chunks) };
}

export type RestoreOptions = {
  destinationObjectId?: string;
  unarchive?: string[];
  hostedProject?: { target: BinTarget; legacy: boolean };
  batch?: {
    operationId: string;
    targets: BinTarget[];
    selected?: BinTarget[];
    effects: BinTarget[];
    generated?: BinTarget[];
    whole?: BinTarget;
  };
};

/** Plan the whole command against one graph, adding each ancestor only once. */
export function planRestores(
  project: SavedProject | null,
  targets: readonly BinEntry[],
  catalog: readonly BinEntry[],
  payloads: ReadonlyMap<string, BinEntity>,
  context: BinCommandContext,
  options: RestoreOptions & Pick<BinRestoreInput, 'bodies' | 'paths'> = {},
): BinRestorePlan {
  return planRestoreGroup({ project, catalog, payloads, ...options }, targets, context);
}

export type PreparedRestore = Awaited<ReturnType<typeof prepareRestore>>;

/** Cancels an unaccepted trash and restores its subtree in the same local commit. */
export function finishLocalCancel(store: BinDocuments, prep: PreparedRestore, row: BinOutboxRow) {
  // The server has no accepted trash entry to split when cancelling an unsent deletion.
  if (prep.plan.splits.length || prep.change.transitions.length !== 1)
    throw new BinError('pending_sync');
  return store.finish({ ...prep.change, cancel: row });
}

/**
 * Plans a restore against the current local graph and seals the next project row, without
 * writing. `text` is the restored graph a hosted command carries as its head.
 */
export async function prepareRestore(
  store: BinDocuments,
  current: SavedProject | null,
  deletionId: string,
  options: RestoreOptions,
  context: (entry: BinEntry) => BinCommandContext,
  now: number,
  vault: LocalVault,
) {
  const listed = await store.list();
  const catalog = listed.map(({ entry }) => entry);
  const found = catalog.find((row) => row.deletionId === deletionId);
  if (!found) throw new BinError('not_retained');
  // The caller decides what the entry's own pending command means (cancel, wait or replay).
  const cancelsLocalTrash =
    found.provisional && found.pending?.intent === 'trash' && found.pending.stage !== 'dispatched';
  const entry: BinEntry = {
    ...found,
    scope: cancelsLocalTrash ? 'local' : found.scope,
    pending: null,
  };
  const projectId = entry.entity.projectId;
  const siblings = catalog
    .filter((row) => row.entity.projectId === projectId && row.state === 'retained')
    .map((row) => (row.deletionId === deletionId ? entry : row));
  const batch = options.batch;
  const hostedProject = options.hostedProject?.legacy ? undefined : options.hostedProject?.target;
  if (hostedProject && !current) throw new BinError('pending_sync');
  const effects = batch?.effects;
  const generated = batch?.generated ?? [];
  if (effects) checkBatchVersions(effects, siblings);
  else if (hostedProject) checkBatchVersions([hostedProject], siblings);
  const targets = batch
    ? (batch.selected ?? batch.targets).map((target) =>
        siblings.find((row) => row.deletionId === target.deletionId)!,
      )
    : [entry];
  const selected = new Set(targets.map((row) => row.deletionId));
  const planned = new Set([...(effects ?? []), ...generated].map(({ deletionId }) => deletionId));
  const candidates = effects
    ? siblings.filter(({ deletionId }) => planned.has(deletionId))
    : found.scope === 'hosted' && !cancelsLocalTrash
      ? siblings.filter((row) => row.scope === 'hosted')
      : siblings;
  const payloads = new Map<string, BinEntity>();
  const manifests = new Map<string, readonly string[]>();
  const epochs = new Map<string, number | null>();
  const bodies = new Map<string, BinRecoveryBody>();
  for (const row of candidates)
    if (selected.has(row.deletionId) || row.entity.kind !== 'surface') {
      const { manifest, body } = await decodedEntry(store, row.deletionId);
      payloads.set(
        row.deletionId,
        row.deletionId === hostedProject?.deletionId ? upgradeProject(current!) : body.captured,
      );
      bodies.set(row.deletionId, body);
      manifests.set(row.deletionId, manifest.assets);
      epochs.set(row.deletionId, manifest.sourceEpoch);
    }
  const plan = planRestores(
    hostedProject ? null : current,
    targets,
    candidates,
    payloads,
    { ...context(entry), now, ...(batch ? { operationId: batch.operationId } : {}) },
    {
      ...options,
      bodies,
      paths: new Map(listed.map(({ entry, display }) => [entry.deletionId, display.path])),
    },
  );
  if (effects) {
    const used = new Set(plan.group.map(({ deletionId }) => deletionId));
    checkBatchVersions(
      [...effects, ...generated.filter(({ deletionId }) => used.has(deletionId))],
      plan.group,
      true,
    );
  }
  const splits = await sealRestoreSplits(store, plan.splits, epochs);
  const digest = await operationDigest(plan.operation);
  const projectEntry = plan.edits.find((edit) => edit.op === 'restore-project');
  const childEdits = plan.edits.filter((edit) => edit.op !== 'restore-project');
  let project: ProjectWrite | { id: string; restoreRowFrom: string };
  let text: string | null = null;
  let documents;
  if (projectEntry && !hostedProject && !childEdits.length)
    project = { id: projectId, restoreRowFrom: projectEntry.deletionId };
  else {
    const base = projectEntry
      ? {
          ...(plan.payloads.get(projectEntry.deletionId) as ProjectV2),
          revision:
            hostedProject && current
              ? current.revision
              : siblings.find((row) => row.deletionId === projectEntry.deletionId)!.sourceRevision,
        }
      : { ...upgradeProject(current!), revision: current!.revision };
    const next = applyGraphEdits(base, childEdits, plan.payloads, now);
    const expected = projectEntry && !hostedProject ? null : current!.revision;
    const revision = base.revision + 1;
    const restored = await restoreDocuments(
      vault,
      { ...next, revision },
      plan.group.map(({ deletionId }) => bodies.get(deletionId)!),
      plan.splits,
    );
    documents = await store.sealRestoredDocuments(projectId, restored);
    text = JSON.stringify(stripRevision(next));
    project = { id: projectId, expected, next: await store.sealProject(projectId, revision, text) };
  }
  return {
    entry: found,
    now,
    plan,
    splits,
    text,
    change: {
      transitions: plan.transitions,
      splits: splits.map(({ sealed }) => sealed),
      manifests,
      fences: plan.transitions.map((row) => terminalFence(row, digest)),
      project,
      documents,
    },
  };
}
