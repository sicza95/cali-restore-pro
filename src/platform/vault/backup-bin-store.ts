import type { BinEntryRow, SealedBin } from './bin-store';
import type { Envelope } from './crypto';
import { binTransaction } from './bin-transaction';
import { accountRange, binEntryTable, binFenceTable, binPayloadTable, binPinTable } from './store';

export const backupBinTables = [binEntryTable, binPayloadTable, binPinTable];
export type CapturedBin = { row: BinEntryRow; chunks: Envelope[]; pins: string[] };
export type RestoredBin = { sealed: SealedBin; sourceDeletionId: string };

export function existingBinIds(account: string, stamp: string, signal: AbortSignal) {
  return binTransaction(
    account,
    stamp,
    signal,
  )<Set<string>>('readonly', (tx, done) => {
    const keys = tx.objectStore(binEntryTable).getAllKeys(accountRange(account));
    keys.onsuccess = () => done(new Set((keys.result as [string, string][]).map(([, id]) => id)));
  });
}

export function captureBin(
  tx: IDBTransaction,
  account: string,
  project: string,
  done: (entries: CapturedBin[]) => void,
) {
  const pins = tx.objectStore(binPinTable).getAllKeys(accountRange(account));
  const rows = tx.objectStore(binEntryTable).getAll(accountRange(account));
  rows.onsuccess = () => {
    // Hosted entries are server-authoritative and excluded, including any cached recovery data.
    const selected = (rows.result as BinEntryRow[]).filter(
      ({ entry }) =>
        entry.scope === 'local' && entry.state === 'retained' && entry.entity.projectId === project,
    );
    const pinsByDeletion = new Map(selected.map(({ entry }) => [entry.deletionId, [] as string[]]));
    for (const [, file, deletion] of pins.result as [string, string, string][])
      pinsByDeletion.get(deletion)?.push(file);
    const captured: CapturedBin[] = [];
    let remaining = selected.length;
    if (!remaining) return done(captured);
    selected.forEach((row, i) => {
      const id = row.entry.deletionId;
      const chunks = tx
        .objectStore(binPayloadTable)
        .getAll(IDBKeyRange.bound([account, id], [account, id, Infinity]));
      chunks.onsuccess = () => {
        captured[i] = { row, chunks: chunks.result as Envelope[], pins: pinsByDeletion.get(id)! };
        if (--remaining === 0) done(captured);
      };
    });
  };
}

/** Fences are keyed by the old graph identity. Check by deletion ID before the project is written. */
export function restoreBin(
  tx: IDBTransaction,
  account: string,
  entries: readonly RestoredBin[],
  done: (assets: Set<string>, skippedExpired: number) => void,
) {
  const pending = new Set(
    entries.flatMap(({ sealed, sourceDeletionId }) => [
      sourceDeletionId,
      sealed.row.entry.deletionId,
    ]),
  );
  const blocked = new Set<string>();
  const fences = tx.objectStore(binFenceTable).openKeyCursor(accountRange(account));
  fences.onsuccess = () => {
    const cursor = fences.result;
    if (cursor && pending.size) {
      const deletionId = (cursor.primaryKey as [string, string, string, string])[3];
      if (pending.delete(deletionId)) blocked.add(deletionId);
      cursor.continue();
      return;
    }
    const now = Date.now();
    const assets = new Set<string>();
    let skippedExpired = 0;
    for (const { sealed, sourceDeletionId } of entries) {
      const { row, chunks, pins } = sealed;
      if (row.entry.recoverUntil <= now) {
        skippedExpired++;
        continue;
      }
      const id = row.entry.deletionId;
      if (blocked.has(sourceDeletionId) || blocked.has(id)) continue;
      tx.objectStore(binEntryTable).add(row, [account, id]);
      chunks.forEach((chunk, index) =>
        tx.objectStore(binPayloadTable).add(chunk, [account, id, index]),
      );
      for (const asset of pins) {
        tx.objectStore(binPinTable).add(id, [account, asset, id]);
        assets.add(asset);
      }
    }
    done(assets, skippedExpired);
  };
}
