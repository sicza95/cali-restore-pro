import type { HostedOutcome } from '../projects/bin/hosted-remote';
import { sameCheckpoint } from './bin-outbox-state';
import { getThen } from './bin-transaction';
import type { ProjectRow } from './project-store';
import type { SyncCheckpoint } from './revision-queue';
import { projectTable, revisionQueueTable, revisionSyncTable } from './store';

/** Moves the checkpoint past an accepted head; aborts if sync moved it meanwhile. */
export function advanceCheckpoint(
  tx: IDBTransaction,
  key: (...parts: string[]) => IDBValidKey,
  base: SyncCheckpoint,
  head: HostedOutcome['head'],
  localRevision: number,
  next: () => void,
  abort: () => void,
  requireUnpaused = false,
) {
  const sync = tx.objectStore(revisionSyncTable);
  getThen(sync, key(base.project), (value) => {
    const current = value as SyncCheckpoint | undefined;
    if (
      !sameCheckpoint(current, base) ||
      head?.epoch !== base.epoch ||
      (requireUnpaused && current?.paused)
    )
      return abort();
    sync.put(
      {
        ...base,
        paused: current?.paused,
        revision: head.revision,
        localRevision,
      } satisfies SyncCheckpoint,
      key(base.project),
    );
    next();
  });
}

/** Checks the snapshot used to seal a Bin head while holding the write transaction. */
export function checkBinProject(
  tx: IDBTransaction,
  key: IDBValidKey,
  base: SyncCheckpoint,
  revision: number,
  next: () => void,
  abort: () => void,
) {
  getThen(tx.objectStore(revisionQueueTable), key, (draft) => {
    if (draft) return abort();
    getThen(tx.objectStore(revisionSyncTable), key, (value) => {
      const saved = value as SyncCheckpoint | undefined;
      if (!sameCheckpoint(saved, base) || saved?.paused !== base.paused) return abort();
      getThen(tx.objectStore(projectTable), key, (project) => {
        if ((project as ProjectRow | undefined)?.revision !== revision) return abort();
        next();
      });
    });
  });
}
