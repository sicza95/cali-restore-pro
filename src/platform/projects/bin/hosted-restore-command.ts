import type { BinOutboxRow } from '../../vault/bin-outbox';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { LocalVault } from '../../vault/vault';
import { sealProjectRevision } from '../revision-assets';
import { binWriterProtocol } from './constants';
import { BinError } from './errors';
import { sealHostedRecovery } from './hosted-recovery-seal';
import { commandDigest, type HostedCommand, type HostedSplit } from './hosted-remote';
import { headBase } from './hosted-trash-command';
import type { PreparedRestore, RestoreOptions } from './restore-prep';

/** Seals the same server-first restore for a direct request and a queued inverse. */
export async function buildRestoreRow(
  vault: LocalVault,
  prep: PreparedRestore,
  options: RestoreOptions,
  checkpoint: SyncCheckpoint,
  queued?: BinOutboxRow,
): Promise<BinOutboxRow> {
  const { entry, change } = prep;
  const projectId = entry.entity.projectId;
  if (entry.entity.kind === 'project' || !prep.text || !('next' in change.project))
    throw new BinError('forbidden');
  if (change.project.expected !== checkpoint.localRevision) throw new BinError('pending_sync');
  if (change.transitions.some((row) => row.scope !== 'hosted' || row.provisional))
    throw new BinError('pending_sync');
  const key = await vault.revisions().projectKey(projectId, checkpoint.epoch);
  const entries = change.transitions.map((row) => ({
    deletionId: row.deletionId,
    version: row.version - 1,
  }));
  const legacy = options.hostedProject?.legacy
    ? options.hostedProject.target
    : options.batch?.whole;
  if (legacy) entries.push(legacy);
  const splits: HostedSplit[] = [];
  const stage: NonNullable<BinOutboxRow['splits']> = [];
  for (const { bundle, display, sealed, ancestorDeletionId } of prep.splits) {
    const { entity } = bundle.manifest;
    if (entity.kind === 'project') throw new BinError('incomplete_recovery');
    const { descriptor, staged } = await sealHostedRecovery(key, projectId, bundle, display);
    splits.push({
      ...descriptor,
      ancestorDeletionId,
      entityKind: entity.kind,
      entityId: entity.kind === 'object' ? entity.objectId : entity.surfaceId,
      objectId: entity.kind === 'surface' ? entity.objectId : null,
    });
    stage.push({ deletionId: descriptor.deletionId, chunks: staged, sealed });
  }
  const command: Omit<HostedCommand, 'digest'> = {
    operationId: prep.plan.operation.operationId,
    writerProtocol: binWriterProtocol,
    intent: 'restore',
    deletionIds: entries.map(({ deletionId }) => deletionId),
    expectedVersions: Object.fromEntries(
      entries.map(({ deletionId, version }) => [deletionId, version]),
    ),
    head: await sealProjectRevision(projectId, headBase(checkpoint), key, prep.text),
    trash: null,
    ...(splits.length && { splits }),
  };
  return {
    ...queued,
    operationId: command.operationId,
    deletionId: entry.deletionId,
    projectId,
    intent: 'restore',
    stage: 'dispatched',
    command: { ...command, digest: await commandDigest(command) },
    checkpoint,
    localRevision: checkpoint.localRevision,
    restore: options,
    restoreAt: prep.now,
    ...(stage.length && { splits: stage }),
  };
}
