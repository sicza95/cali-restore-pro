import type { BinEntry } from '../projects/bin/types';
import type { LocalFile } from './file-store';
import type { ProjectRow } from './project-store';
import type { SyncCheckpoint } from './revision-queue';
import { getThen } from './bin-transaction';
import {
  accountRange,
  binEntryTable,
  binOutboxTable,
  binPayloadTable,
  binPinTable,
  estimateTable,
  fileTable,
  journalTable,
  projectTable,
  reportTable,
  revisionQueueTable,
  revisionSyncTable,
  thumbnailTable,
} from './store';

type Key = (...parts: (string | number | never[])[]) => IDBValidKey[];

/** Hard removal inside a Bin transaction; only purges reach these. */
export function binRemoval(account: string, key: Key) {
  /** Every project-scoped row: graph, documents, thumbnails and the project's own files. */
  function removeProjectRows(
    tx: IDBTransaction,
    id: string,
    done: () => void,
    preserveBinFiles = false,
  ) {
    const own = IDBKeyRange.bound(key(id), key(id, []));
    tx.objectStore(projectTable).delete(key(id));
    tx.objectStore(estimateTable).delete(key(id));
    tx.objectStore(reportTable).delete(key(id));
    tx.objectStore(journalTable).delete(own);
    tx.objectStore(thumbnailTable).delete(own);
    const files = tx.objectStore(fileTable);
    const cursor = files.openCursor(accountRange(account));
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return done();
      const [, file, part] = row.key as [string, string, number?];
      const next = () => row.continue([account, file, []]);
      if (part === undefined && (row.value as LocalFile | undefined)?.project === id) {
        if (preserveBinFiles) return removeFiles(tx, [file], next);
        files.delete(IDBKeyRange.bound(key(file), key(file, Infinity)));
      }
      next();
    };
  }

  /** Hosted Bin entries of one project with their sealed chunks and pins; terminal fences stay. */
  function removeProjectEntries(tx: IDBTransaction, id: string, done: () => void) {
    const gone = new Set<string>();
    const entries = tx.objectStore(binEntryTable).openCursor(accountRange(account));
    entries.onsuccess = () => {
      const row = entries.result;
      if (!row) return removePins();
      const entry = (row.value as { entry?: BinEntry } | undefined)?.entry;
      if (entry?.entity.projectId === id && entry.scope === 'hosted') {
        gone.add(entry.deletionId);
        tx.objectStore(binPayloadTable).delete(
          IDBKeyRange.bound(key(entry.deletionId), key(entry.deletionId, Infinity)),
        );
        row.delete();
      }
      row.continue();
    };
    function removePins() {
      if (!gone.size) return done();
      const pins = tx.objectStore(binPinTable).openKeyCursor(accountRange(account));
      pins.onsuccess = () => {
        const row = pins.result;
        if (!row) return done();
        if (gone.has((row.primaryKey as [string, string, string])[2]))
          tx.objectStore(binPinTable).delete(row.primaryKey);
        row.continue();
      };
    }
  }

  /**
   * The device copy of a hosted project the server purged: project rows, its sync checkpoint,
   * epoch keys, queued write and outbox rows, so nothing tries to send it again, and the Bin
   * entries this device cached for it.
   */
  function forgetHostedProject(tx: IDBTransaction, id: string, done: () => void) {
    const own = IDBKeyRange.bound(key(id), key(id, []));
    tx.objectStore(revisionSyncTable).delete(own);
    tx.objectStore(revisionQueueTable).delete(key(id));
    tx.objectStore(binOutboxTable).delete(own);
    removeProjectEntries(tx, id, () => removeProjectRows(tx, id, done, true));
  }

  /** Checks for unpublished work in the same transaction that removes a clean copy. */
  function forgetCleanHostedProject(
    tx: IDBTransaction,
    id: string,
    done: (removed: boolean) => void,
  ) {
    const project = key(id);
    const outbox = tx.objectStore(binOutboxTable).getKey(IDBKeyRange.bound(project, key(id, [])));
    outbox.onsuccess = () => {
      if (outbox.result !== undefined) return done(false);
      getThen(tx.objectStore(revisionQueueTable), project, (draft) => {
        if (draft) return done(false);
        getThen(tx.objectStore(revisionSyncTable), project, (checkpoint) => {
          const base = checkpoint as SyncCheckpoint | undefined;
          if (!base) return done(false);
          getThen(tx.objectStore(projectTable), project, (document) => {
            if ((document as ProjectRow | undefined)?.revision !== base.localRevision)
              return done(false);
            forgetHostedProject(tx, id, () => done(true));
          });
        });
      });
    };
  }

  /** Deletes collectable files, skipping any that another Bin entry still pins. */
  function removeFiles(tx: IDBTransaction, ids: readonly string[], done: () => void) {
    const [next, ...rest] = ids;
    if (!next) return done();
    const pins = tx
      .objectStore(binPinTable)
      .getAllKeys(IDBKeyRange.bound(key(next), key(next, [])));
    pins.onsuccess = () => {
      if (!pins.result.length)
        tx.objectStore(fileTable).delete(IDBKeyRange.bound(key(next), key(next, Infinity)));
      removeFiles(tx, rest, done);
    };
  }

  return { removeProjectRows, forgetCleanHostedProject, removeFiles };
}
