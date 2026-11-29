import { canonical } from '../projects/bin/digest';
import { BinError } from '../projects/bin/errors';
import { entityId } from '../projects/bin/subtree';
import type { BinEntryRow, SealedBin } from './bin-store';
import { getThen, type BinTransact } from './bin-transaction';
import { binEntryTable, binFenceTable, revisionSyncTable, revisionQueueTable } from './store';

export function binTransfer(
  transact: BinTransact,
  key: (...parts: (string | never[])[]) => IDBValidKey,
  putRecovery: (tx: IDBTransaction, sealed: SealedBin) => void,
) {
  return {
    /** Cache verified hosted payloads together, preserving identical cached entries. */
    retain(recovery: SealedBin | readonly SealedBin[], hostingTransfer = false) {
      const batch = 'row' in recovery ? [recovery] : recovery;
      if (!batch.length) return Promise.resolve([]);
      return transact<BinEntryRow[]>('readwrite', (tx, finish, abort) => {
        const cached: BinEntryRow[] = [];
        const entries = tx.objectStore(binEntryTable);
        const fences = tx.objectStore(binFenceTable);
        const stale = () => abort(new BinError('stale_revision'));
        function retainNext(index: number) {
          const sealed = batch[index];
          if (!sealed) return finish(cached);
          const { entry } = sealed.row;
          const { deletionId, entity } = entry;
          getThen(fences, key(entity.projectId, entityId(entity), deletionId), (fence) => {
            if (fence) return stale();
            getThen(entries, key(deletionId), (value) => {
              const existing = value as BinEntryRow | undefined;
              const previous = existing?.entry;
              if (
                previous &&
                (previous.pending ||
                  previous.provisional ||
                  previous.state !== 'retained' ||
                  previous.scope !== 'hosted' ||
                  previous.version !== entry.version ||
                  previous.manifest?.sha256 !== entry.manifest?.sha256)
              )
                return stale();
              const row = {
                ...(existing ?? sealed.row),
                ...(hostingTransfer && { hostingTransfer: true as const }),
              };
              if (!existing) putRecovery(tx, { ...sealed, row });
              else if (hostingTransfer) entries.put(row, key(deletionId));
              cached.push(row);
              retainNext(index + 1);
            });
          });
        }
        retainNext(0);
      });
    },

    pendingHostedTransfers() {
      return transact<BinEntryRow[]>('readonly', (tx, finish) => {
        const request = tx.objectStore(binEntryTable).getAll(IDBKeyRange.bound(key(), key([])));
        request.onsuccess = () =>
          finish((request.result as BinEntryRow[]).filter((row) => row.hostingTransfer));
      });
    },

    /** Convert exactly the rows the device held when it confirmed the server handoff. */
    finishHostedTransfer(
      deletionIds: readonly string[],
      cachedRows: readonly BinEntryRow[],
      forgetSync = false,
    ) {
      if (!deletionIds.length) return Promise.resolve();
      const expected = new Map(cachedRows.map((row) => [row.entry.deletionId, row]));
      return transact<void>('readwrite', (tx, finish, abort) => {
        const entries = tx.objectStore(binEntryTable);
        for (const id of deletionIds) {
          getThen(entries, key(id), (value) => {
            const row = value as BinEntryRow | undefined;
            const source = expected.get(id);
            if (!source) return abort(new BinError('stale_revision'));
            const converted = {
              ...source,
              entry: { ...source.entry, scope: 'local', provisional: false, pending: null },
            };
            delete converted.hostingTransfer;
            if (row && canonical(row) === canonical(converted)) return;
            if (!row || canonical(row) !== canonical(source) || row.entry.scope !== 'hosted')
              return abort(new BinError('stale_revision'));
            entries.put(converted, key(id));
            if (forgetSync) {
              const project = row.entry.entity.projectId;
              tx.objectStore(revisionQueueTable).delete(key(project));
              const sync = tx.objectStore(revisionSyncTable);
              sync.delete(key(project));
              sync.put({ hosting: false }, key(project, 'hosting'));
            }
          });
        }
        finish(undefined);
      });
    },
  };
}
