import type { HostedChunk, HostedCommand, HostedOutcome } from '../projects/bin/hosted-remote';
import type { RestoreOptions } from '../projects/bin/restore-prep';
import type { BinFailureCode, BinLifecycleIntent, BinPendingStage } from '../projects/bin/types';
import { advanceCheckpoint, checkBinProject } from './bin-checkpoint';
import { commitBinRebase } from './bin-rebase';
import { outboxPending, sameCheckpoint, sameOutboxRow } from './bin-outbox-state';
import type { BinEntryRow, SealedBin } from './bin-store';
import { binTransaction, getThen } from './bin-transaction';
import type { SyncCheckpoint } from './revision-queue';
import type { ProjectRow } from './project-store';
import type { RevisionHead } from '../projects/revisions';
import {
  accountRange,
  binEntryTable,
  binOutboxTable,
  projectTable,
  revisionQueueTable,
  revisionSyncTable,
} from './store';

/**
 * A hosted lifecycle command waiting for, or sent to, the server. The local change is already
 * committed for trash, and ordinary sync waits until its Bin entry reaches the server.
 */
export type BinOutboxRow = {
  operationId: string;
  deletionId: string;
  projectId: string;
  intent: Extract<BinLifecycleIntent, 'trash' | 'restore'>;
  stage: BinPendingStage;
  /** Kept unchanged for receipt lookup and a safe retry if the server did not commit. */
  command?: HostedCommand;
  chunks?: HostedChunk[];
  /** The original seals are reused for staging and local completion after a lost response. */
  splits?: { deletionId: string; chunks: HostedChunk[]; sealed: SealedBin }[];
  assets?: string[];
  /** Sync checkpoint the head was sealed against, and the local revision it carries. */
  checkpoint?: SyncCheckpoint;
  localRevision?: number;
  failure?: BinFailureCode;
  /** Server head revision when the conflict was seen; retried once the checkpoint moves on. */
  conflictAt?: number;
  conflictEpoch?: string;
  baseLocalRevision?: number;
  trashRevision?: number;
  cancel?: { options: RestoreOptions; at: number };
  /** Restore choices, reapplied when a lost restore response is reconciled. */
  restore?: RestoreOptions;
  restoreAt?: number;
  inverseOf?: string;
};

export { advanceCheckpoint } from './bin-checkpoint';

export function binOutbox(account: string, stamp: string, signal: AbortSignal) {
  const transact = binTransaction(account, stamp, signal);
  const key = (...parts: string[]) => [account, ...parts];
  const rowKey = (row: Pick<BinOutboxRow, 'projectId' | 'operationId'>) =>
    key(row.projectId, row.operationId);
  /** Mirrors the row's stage on its Bin entry so the Bin page can show it. */
  function mirror(tx: IDBTransaction, row: BinOutboxRow, abort: () => void) {
    const entries = tx.objectStore(binEntryTable);
    getThen(entries, key(row.deletionId), (value) => {
      const saved = value as BinEntryRow | undefined;
      if (!saved) return abort();
      entries.put(
        {
          ...saved,
          entry: { ...saved.entry, pending: outboxPending(row), restoreFailure: undefined },
        },
        key(row.deletionId),
      );
    });
  }
  /** Replaces a row only while it is still the one the caller read. */
  const replace = (previous: BinOutboxRow, next: BinOutboxRow) =>
    transact<void>('readwrite', (tx, finish, abort) => {
      const outbox = tx.objectStore(binOutboxTable);
      getThen(outbox, rowKey(previous), (value) => {
        if (!sameOutboxRow(value as BinOutboxRow | undefined, previous)) return abort();
        const commit = () => {
          outbox.put(next, rowKey(next));
          mirror(tx, next, abort);
          finish(undefined);
        };
        if (
          previous.intent === 'restore' &&
          previous.stage === 'queued' &&
          next.stage === 'dispatched'
        )
          checkBinProject(
            tx,
            key(next.projectId),
            next.checkpoint!,
            next.localRevision!,
            commit,
            abort,
          );
        else commit();
      });
    });

  return {
    /** Refresh an unchanged device copy before planning against a newer cloud head. */
    refreshProject: (
      base: SyncCheckpoint,
      next: ProjectRow,
      head: NonNullable<HostedOutcome['head']>,
    ) =>
      transact<void>('readwrite', (tx, finish, abort) => {
        const project = key(base.project);
        const pending = tx
          .objectStore(binOutboxTable)
          .getKey(IDBKeyRange.bound(project, [...project, []]));
        pending.onsuccess = () => {
          if (pending.result !== undefined) return abort();
          getThen(tx.objectStore(revisionQueueTable), project, (draft) => {
            if (draft) return abort();
            const projects = tx.objectStore(projectTable);
            getThen(projects, project, (current) => {
              if ((current as typeof next | undefined)?.revision !== base.localRevision)
                return abort();
              advanceCheckpoint(
                tx,
                key,
                base,
                head,
                next.revision,
                () => {
                  projects.put(next, project);
                  finish(undefined);
                },
                abort,
                true,
              );
            });
          });
        };
      }),
    list: () =>
      transact<BinOutboxRow[]>('readonly', (tx, finish) => {
        const request = tx.objectStore(binOutboxTable).getAll(accountRange(account));
        request.onsuccess = () => finish(request.result as BinOutboxRow[]);
      }),
    replace,
    rebase: (
      row: BinOutboxRow,
      base: SyncCheckpoint,
      head: RevisionHead,
      project: ProjectRow,
      requeued?: BinOutboxRow,
    ) => commitBinRebase(transact, key, row, base, head, project, requeued),
    /** Commits an accepted trash: checkpoint, entry deadline and version, and the row together. */
    acceptTrash: (row: BinOutboxRow, outcome: HostedOutcome, inverseId: string) =>
      transact<BinOutboxRow | undefined>('readwrite', (tx, finish, abort) => {
        const outbox = tx.objectStore(binOutboxTable);
        getThen(outbox, rowKey(row), (value) => {
          const current = value as BinOutboxRow | undefined;
          if (
            !current?.command ||
            current.command.digest !== row.command?.digest ||
            !row.checkpoint
          )
            return abort();
          const inverse: BinOutboxRow | undefined = current.cancel && {
            operationId: inverseId,
            deletionId: row.deletionId,
            projectId: row.projectId,
            intent: 'restore',
            stage: 'queued',
            restore: current.cancel.options,
            restoreAt: current.cancel.at,
            inverseOf: row.operationId,
          };
          advanceCheckpoint(
            tx,
            key,
            row.checkpoint,
            outcome.head,
            row.localRevision!,
            () => {
              const entries = tx.objectStore(binEntryTable);
              getThen(entries, key(row.deletionId), (saved) => {
                const entryRow = saved as BinEntryRow | undefined;
                const deadline = outcome.recoverUntil[row.deletionId];
                if (!entryRow || !deadline) return abort();
                entries.put(
                  {
                    ...entryRow,
                    entry: {
                      ...entryRow.entry,
                      provisional: false,
                      pending: inverse ? outboxPending(inverse) : null,
                      recoverUntil: Date.parse(deadline),
                      version: outcome.versions[row.deletionId] ?? entryRow.entry.version,
                    },
                  },
                  key(row.deletionId),
                );
                outbox.delete(rowKey(row));
                if (inverse) outbox.add(inverse, rowKey(inverse));
                finish(inverse);
              });
            },
            abort,
          );
        });
      }),
    /** Records a command before it is sent, so a lost response can be replayed. */
    add: (row: BinOutboxRow) =>
      transact<void>('readwrite', (tx, finish, abort) => {
        const outbox = tx.objectStore(binOutboxTable);
        const project = key(row.projectId);
        const pending = outbox.getKey(IDBKeyRange.bound(project, [...project, []]));
        pending.onsuccess = () => {
          if (pending.result !== undefined) return abort();
          getThen(tx.objectStore(revisionQueueTable), project, (draft) => {
            if (draft) return abort();
            getThen(tx.objectStore(revisionSyncTable), project, (value) => {
              const checkpoint = value as SyncCheckpoint | undefined;
              if (
                !row.checkpoint ||
                checkpoint?.paused ||
                !sameCheckpoint(checkpoint, row.checkpoint)
              )
                return abort();
              getThen(tx.objectStore(projectTable), project, (document) => {
                if ((document as ProjectRow | undefined)?.revision !== row.localRevision)
                  return abort();
                outbox.add(row, rowKey(row));
                mirror(tx, row, abort);
                finish(undefined);
              });
            });
          });
        };
      }),
    /** Ends a hosted trash that no longer applies; the entry stays as a local recovery copy. */
    release: (row: BinOutboxRow) => end(row, { scope: 'local', provisional: false, pending: null }),
    /** A refused restore changed nothing on the server; the entry stays as it was. */
    settle: (row: BinOutboxRow, failure?: BinFailureCode) =>
      end(row, { pending: null, ...(failure ? { restoreFailure: failure } : {}) }),
    rowKey,
  };

  function end(row: BinOutboxRow, patch: Partial<BinEntryRow['entry']>) {
    return transact<void>('readwrite', (tx, finish, abort) => {
      const entries = tx.objectStore(binEntryTable);
      const outbox = tx.objectStore(binOutboxTable);
      getThen(outbox, rowKey(row), (value) => {
        if (!sameOutboxRow(value as BinOutboxRow | undefined, row)) return abort();
        getThen(entries, key(row.deletionId), (value) => {
          const saved = value as BinEntryRow | undefined;
          if (!saved) return abort();
          entries.put({ ...saved, entry: { ...saved.entry, ...patch } }, key(row.deletionId));
          outbox.delete(rowKey(row));
          finish(undefined);
        });
      });
    });
  }
}

export type BinOutbox = ReturnType<typeof binOutbox>;
