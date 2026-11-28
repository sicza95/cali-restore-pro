import type { RevisionHead } from '../projects/revisions';
import { advanceCheckpoint, checkBinProject } from './bin-checkpoint';
import type { BinOutboxRow } from './bin-outbox';
import { outboxPending, sameOutboxRow } from './bin-outbox-state';
import type { BinEntryRow } from './bin-store';
import { getThen, type BinTransact } from './bin-transaction';
import type { ProjectRow } from './project-store';
import type { SyncCheckpoint } from './revision-queue';
import { binEntryTable, binOutboxTable, projectTable } from './store';

export function commitBinRebase(
  transact: BinTransact,
  key: (...parts: string[]) => IDBValidKey,
  row: BinOutboxRow,
  base: SyncCheckpoint,
  head: RevisionHead,
  project: ProjectRow,
  requeued?: BinOutboxRow,
) {
  return transact<void>('readwrite', (tx, finish, abort) => {
    const outbox = tx.objectStore(binOutboxTable);
    const rowKey = key(row.projectId, row.operationId);
    const projectKey = key(row.projectId);
    const entryKey = key(row.deletionId);
    const entries = tx.objectStore(binEntryTable);
    getThen(outbox, rowKey, (value) => {
      if (!sameOutboxRow(value as BinOutboxRow | undefined, row)) return abort();
      checkBinProject(
        tx,
        projectKey,
        base,
        row.trashRevision!,
        () => {
          getThen(entries, entryKey, (value) => {
            const saved = value as BinEntryRow | undefined;
            if (!saved || saved.entry.pending?.operationId !== row.operationId) return abort();
            advanceCheckpoint(
              tx,
              key,
              base,
              head,
              requeued ? row.trashRevision! : project.revision,
              () => {
                tx.objectStore(projectTable).put(project, projectKey);
                const entry = requeued
                  ? { ...saved.entry, pending: outboxPending(requeued) }
                  : { ...saved.entry, scope: 'local' as const, provisional: false, pending: null };
                entries.put({ ...saved, entry }, entryKey);
                if (requeued) outbox.put(requeued, rowKey);
                else outbox.delete(rowKey);
                finish(undefined);
              },
              abort,
            );
          });
        },
        abort,
      );
    });
  });
}
