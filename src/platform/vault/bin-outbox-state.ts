import type { BinPending } from '../projects/bin/types';
import type { BinOutboxRow } from './bin-outbox';
import type { SyncCheckpoint } from './revision-queue';
import { binOutboxTable } from './store';

export const holdsOrdinarySync = (row: BinOutboxRow) =>
  row.intent !== 'restore' || row.stage !== 'queued';

export function checkOrdinarySync(
  tx: IDBTransaction,
  key: string[],
  next: (held: boolean) => void,
) {
  const request = tx.objectStore(binOutboxTable).getAll(IDBKeyRange.bound(key, [...key, []]));
  request.onsuccess = () => next((request.result as BinOutboxRow[]).some(holdsOrdinarySync));
}

export const sameCheckpoint = (current: SyncCheckpoint | undefined, expected: SyncCheckpoint) =>
  current?.epoch === expected.epoch &&
  current.revision === expected.revision &&
  current.localRevision === expected.localRevision;

export function sameOutboxRow(current: BinOutboxRow | undefined, expected: BinOutboxRow) {
  return (
    current?.stage === expected.stage &&
    current.command?.digest === expected.command?.digest &&
    current.failure === expected.failure &&
    current.conflictAt === expected.conflictAt &&
    current.conflictEpoch === expected.conflictEpoch &&
    current.trashRevision === expected.trashRevision &&
    current.cancel?.at === expected.cancel?.at
  );
}

export const outboxPending = (row: BinOutboxRow): BinPending => ({
  intent: row.intent,
  operationId: row.operationId,
  stage: row.stage,
  ...(row.failure ? { failure: row.failure } : {}),
  ...(row.cancel ? { cancelRequested: true } : {}),
});
