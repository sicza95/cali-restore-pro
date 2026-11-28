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
import { planRestore, type BinRestorePlan } from './plan-restore';
import type { BinCommandContext } from './plan-trash';
import type { BinEntity } from './subtree';
import type { BinEntry } from './types';
import type { LocalVault } from '../../vault/vault';
import type { BinRecoveryBody } from './capture';
import { restoreDocuments } from './restore-documents';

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
  batch?: { operationId: string; targets: BinTarget[]; effects: BinTarget[]; whole?: BinTarget };
};

/** Plan the whole command against one graph, adding each ancestor only once. */
export function planRestores(
  project: SavedProject | null,
  targets: readonly BinEntry[],
  catalog: readonly BinEntry[],
  payloads: ReadonlyMap<string, BinEntity>,
  context: BinCommandContext,
  options: RestoreOptions = {},
): BinRestorePlan {
  let graph = project ? { ...upgradeProject(project), revision: project.revision } : null;
  let combined: BinRestorePlan | undefined;
  for (const entry of targets) {
    if (combined?.group.some((row) => row.deletionId === entry.deletionId)) continue;
    const plan = planRestore({ project: graph, entry, catalog, payloads, ...options }, context);
    const whole = plan.edits.find((edit) => edit.op === 'restore-project');
    if (whole)
      graph = { ...(payloads.get(whole.deletionId) as ProjectV2), revision: entry.sourceRevision };
    if (graph) graph = applyGraphEdits(graph, plan.edits, payloads, context.now);
    if (!combined) combined = plan;
    else {
      combined.group.push(...plan.group);
      combined.edits.push(...plan.edits);
      combined.transitions.push(...plan.transitions);
      combined.pins = [...new Set([...combined.pins, ...plan.pins])].sort();
      combined.operation.deletionIds.push(...plan.operation.deletionIds);
      Object.assign(combined.operation.expectedVersions, plan.operation.expectedVersions);
    }
  }
  if (!combined) throw new BinError('not_retained');
  return combined;
}
export type PreparedRestore = Awaited<ReturnType<typeof prepareRestore>>;

/** Cancels an unaccepted trash and restores its subtree in the same local commit. */
export function finishLocalCancel(store: BinDocuments, prep: PreparedRestore, row: BinOutboxRow) {
  if (prep.change.transitions.length !== 1) throw new BinError('pending_sync');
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
  const catalog = (await store.list()).map(({ entry }) => entry);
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
  if (batch) checkBatchVersions(batch.effects, siblings);
  const targets = batch
    ? batch.targets.map((target) => siblings.find((row) => row.deletionId === target.deletionId)!)
    : [entry];
  const selected = new Set(targets.map((row) => row.deletionId));
  const candidates = batch
    ? siblings.filter((row) => batch.effects.some((item) => item.deletionId === row.deletionId))
    : siblings;
  const payloads = new Map<string, BinEntity>();
  const manifests = new Map<string, readonly string[]>();
  const bodies = new Map<string, BinRecoveryBody>();
  for (const row of candidates)
    if (selected.has(row.deletionId) || row.entity.kind !== 'surface') {
      const { manifest, body } = await decodedEntry(store, row.deletionId);
      payloads.set(row.deletionId, body.captured);
      bodies.set(row.deletionId, body);
      manifests.set(row.deletionId, manifest.assets);
    }
  const plan = batch
    ? planRestores(
        current,
        targets,
        candidates,
        payloads,
        { ...context(entry), now, operationId: batch.operationId },
        options,
      )
    : planRestore(
        { project: current, entry, catalog: siblings, payloads, ...options },
        { ...context(entry), now },
      );
  if (batch) checkBatchVersions(batch.effects, plan.group, true);
  const digest = await operationDigest(plan.operation);
  const projectEntry = plan.edits.find((edit) => edit.op === 'restore-project');
  const childEdits = plan.edits.filter((edit) => edit.op !== 'restore-project');
  let project: ProjectWrite | { id: string; restoreRowFrom: string };
  let text: string | null = null;
  let documents;
  if (projectEntry && !childEdits.length)
    project = { id: projectId, restoreRowFrom: projectEntry.deletionId };
  else {
    const base = projectEntry
      ? {
          ...(payloads.get(projectEntry.deletionId) as ProjectV2),
          revision: siblings.find((row) => row.deletionId === projectEntry.deletionId)!
            .sourceRevision,
        }
      : { ...upgradeProject(current!), revision: current!.revision };
    const next = applyGraphEdits(base, childEdits, payloads, now);
    const expected = projectEntry ? null : current!.revision;
    const revision = base.revision + 1;
    const restored = await restoreDocuments(
      vault,
      { ...next, revision },
      plan.group.map(({ deletionId }) => bodies.get(deletionId)!),
    );
    documents = await store.sealRestoredDocuments(projectId, restored);
    text = JSON.stringify(stripRevision(next));
    project = { id: projectId, expected, next: await store.sealProject(projectId, revision, text) };
  }
  return {
    entry: found,
    now,
    plan,
    text,
    change: {
      transitions: plan.transitions,
      manifests,
      fences: plan.transitions.map((row) => terminalFence(row, digest)),
      project,
      documents,
    },
  };
}
