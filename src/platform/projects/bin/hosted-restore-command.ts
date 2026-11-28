import type { BinOutboxRow } from '../../vault/bin-outbox';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { LocalVault } from '../../vault/vault';
import { sealRevision } from '../revisions';
import { binWriterProtocol } from './constants';
import { BinError } from './errors';
import { commandDigest, type HostedCommand } from './hosted-remote';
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
  if (options.batch?.whole) entries.push(options.batch.whole);
  const command: Omit<HostedCommand, 'digest'> = {
    operationId: prep.plan.operation.operationId,
    writerProtocol: binWriterProtocol,
    intent: 'restore',
    deletionIds: entries.map(({ deletionId }) => deletionId),
    expectedVersions: Object.fromEntries(
      entries.map(({ deletionId, version }) => [deletionId, version]),
    ),
    head: await sealRevision(projectId, headBase(checkpoint), key, prep.text),
    trash: null,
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
  };
}
