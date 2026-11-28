import type { BinOutboxRow } from '../../vault/bin-outbox';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { LocalVault } from '../../vault/vault';
import { upgradeProject, validateProject } from '../projects';
import { openRevision } from '../revisions';
import { canonical } from './digest';
import { applyGraphEdits } from './graph';
import { planTrash, type BinCommandContext } from './plan-trash';
import { decodedEntry, stripRevision } from './restore-prep';
import { findEntity } from './subtree';
import type { BinEntry } from './types';

export function conflictAction(
  row: BinOutboxRow,
  checkpoint: SyncCheckpoint,
  manual: boolean,
): 'release' | 'rebase' | 'retry' | 'wait' {
  if (
    ['not_retained', 'project_purged', 'missing_parent', 'identity_collision'].some(
      (reason) => reason === row.failure,
    )
  )
    return 'release';
  if (
    checkpoint.revision !== row.conflictAt ||
    checkpoint.epoch !== (row.conflictEpoch ?? row.checkpoint?.epoch ?? checkpoint.epoch)
  )
    return 'retry';
  if (row.failure === 'stale_revision') return 'rebase';
  return manual ? 'retry' : 'wait';
}

/** Replays only the deletion, over a newer graph whose captured subtree matches the original. */
export async function rebaseTrash(
  vault: LocalVault,
  row: BinOutboxRow,
  checkpoint: SyncCheckpoint,
  context: (entry: BinEntry) => BinCommandContext,
) {
  const { projectId, deletionId, baseLocalRevision, trashRevision } = row;
  if (
    !navigator.onLine ||
    trashRevision === undefined ||
    baseLocalRevision !== checkpoint.localRevision ||
    trashRevision !== baseLocalRevision + 1
  )
    return false;
  const queue = vault.revisions();
  if ((await queue.drafts()).some((draft) => draft.project === projectId)) return false;
  const current = await vault.projects().changed(projectId, 0);
  if (current?.revision !== trashRevision) return false;
  const { epoch, head } = await queue.readRemote(projectId);
  if (epoch !== checkpoint.epoch || head?.epoch !== epoch || head.revision <= checkpoint.revision)
    return false;
  const text = await openRevision(projectId, head, await queue.projectKey(projectId, epoch));
  const graph = upgradeProject(validateProject(JSON.parse(text), projectId));
  const store = vault.bin();
  const { entry } = (await store.payload(deletionId)).row;
  if (entry.entity.kind === 'project') return false;
  const entity = findEntity(graph, entry.entity);
  if (!entity) {
    const next = await store.sealProject(projectId, trashRevision + 1, text);
    await vault.binOutbox().rebase(row, checkpoint, head, next);
    return false;
  }
  const { body } = await decodedEntry(store, deletionId);
  if (canonical(entity) !== canonical(body.captured)) return false;
  const base = { ...graph, revision: trashRevision };
  const command = { ...context(entry), operationId: row.operationId };
  const plan = planTrash(base, entry.entity, deletionId, command);
  const changed = applyGraphEdits(base, plan.edits, new Map(), command.now);
  const next = await store.sealProject(
    projectId,
    trashRevision + 1,
    JSON.stringify(stripRevision(changed)),
  );
  await vault.binOutbox().rebase(row, checkpoint, head, next, {
    ...row,
    stage: 'queued',
    failure: undefined,
    conflictAt: undefined,
    conflictEpoch: undefined,
    command: undefined,
    chunks: undefined,
    assets: undefined,
    checkpoint: undefined,
    localRevision: undefined,
    baseLocalRevision: trashRevision,
    trashRevision: next.revision,
  });
  return true;
}
