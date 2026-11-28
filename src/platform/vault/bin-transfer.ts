import { canonical } from '../projects/bin/digest';
import { BinError } from '../projects/bin/errors';
import { entityId } from '../projects/bin/subtree';
import type { BinEntryRow, SealedBin } from './bin-store';
import { getThen, type BinTransact } from './bin-transaction';
import { binEntryTable, binFenceTable } from './store';

export function binTransfer(
  transact: BinTransact,
  key: (...parts: string[]) => IDBValidKey,
  putRecovery: (tx: IDBTransaction, sealed: SealedBin) => void,
) {
  return {
    /** Cache verified hosted payloads together, preserving identical cached entries. */
    retain(recovery: SealedBin | readonly SealedBin[]) {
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
              if (!existing) putRecovery(tx, sealed);
              cached.push(existing ?? sealed.row);
              retainNext(index + 1);
            });
          });
        }
        retainNext(0);
      });
    },

    /** Convert exactly the rows the device held when it confirmed the server handoff. */
    finishHostedTransfer(deletionIds: readonly string[], cachedRows: readonly BinEntryRow[]) {
      if (!deletionIds.length) return Promise.resolve();
      const expected = new Map(cachedRows.map((row) => [row.entry.deletionId, canonical(row)]));
      return transact<void>('readwrite', (tx, finish, abort) => {
        const entries = tx.objectStore(binEntryTable);
        for (const id of deletionIds) {
          getThen(entries, key(id), (value) => {
            const row = value as BinEntryRow | undefined;
            if (!row || canonical(row) !== expected.get(id) || row.entry.scope !== 'hosted')
              return abort(new BinError('stale_revision'));
            entries.put(
              {
                ...row,
                entry: { ...row.entry, scope: 'local', provisional: false, pending: null },
              },
              key(id),
            );
          });
        }
        finish(undefined);
      });
    },
  };
}
