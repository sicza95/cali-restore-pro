import { importCode, newCode, open, seal } from './crypto';
import type { Envelope } from './crypto';
import { accountRange, binOutboxTable, projectTable } from './store';
import { revisionBlockFor, revisionRemote, sealRevision } from '../projects/revisions';
import type {
  RevisionBase,
  RevisionBlock,
  RevisionHead,
  RevisionKey,
  RevisionState,
  RevisionWrite,
} from '../projects/revisions';
import { assertID } from './file-format';
import type { ProjectRow } from './project-store';
import { retryRunner } from './revision-runner';
import { revisionTransaction } from './revision-transaction';

export type SyncCheckpoint = {
  project: string;
  epoch: string;
  revision: number;
  localRevision: number;
  paused?: boolean;
};
type EditorWrite = { checkpoint: SyncCheckpoint; localRevision: number };
type ReviewLocal = { expected: number; next?: ProjectRow };
type Draft = {
  id: string;
  project: string;
  write: RevisionWrite;
  local: Envelope;
  blocked?: RevisionBlock;
  editor?: EditorWrite;
};

export function revisionQueue(
  root: CryptoKey,
  account: string,
  stamp: () => string,
  signal: AbortSignal,
) {
  const remote = revisionRemote(account, signal);
  const transaction = revisionTransaction(account, stamp, signal);

  const rows = () =>
    transaction<Draft[]>('readonly', (store, result) => {
      const request = store.getAll(accountRange(account));
      request.onsuccess = () => result(request.result as Draft[]);
    });

  function replace(
    project: string,
    previous: string | undefined,
    next?: Draft,
    review = false,
    ack?: RevisionState,
    reviewedLocal?: ReviewLocal,
  ) {
    return transaction<boolean>('readwrite', (store, result, sync) => {
      const key = [account, project];
      const request = store.get(key);
      request.onsuccess = () => {
        const current = request.result as Draft | undefined;
        if (current?.id !== previous || (review && !current?.blocked)) {
          result(false);
          return;
        }
        const commit = () => {
          if (next) store.put(next, key);
          else store.delete(key);
          if (ack?.head && current?.editor) {
            const head = ack.head;
            const localRevision = current.editor.localRevision;
            const checkpoint = sync.get(key);
            checkpoint.onsuccess = () => {
              sync.put(
                {
                  project,
                  epoch: ack.epoch,
                  revision: head.revision,
                  localRevision,
                  paused: (checkpoint.result as SyncCheckpoint | undefined)?.paused,
                } satisfies SyncCheckpoint,
                key,
              );
              result(true);
            };
            return;
          }
          result(true);
        };
        const commitReviewed = () => {
          if (!reviewedLocal) return commit();
          const projects = store.transaction.objectStore(projectTable);
          const document = projects.get(key);
          document.onsuccess = () => {
            if ((document.result as ProjectRow | undefined)?.revision !== reviewedLocal.expected) {
              result(false);
              return;
            }
            if (reviewedLocal.next) projects.put(reviewedLocal.next, key);
            commit();
          };
        };
        const checkBin = () => {
          const pending = store.transaction
            .objectStore(binOutboxTable)
            .getKey(IDBKeyRange.bound(key, [...key, []]));
          pending.onsuccess = () => {
            if (pending.result === undefined) commitReviewed();
            else result(false);
          };
        };
        if (next?.editor && !next.blocked) {
          const check = sync.get(key);
          check.onsuccess = () => {
            const saved = check.result as SyncCheckpoint | undefined;
            const base = next.editor!.checkpoint;
            if (
              saved?.revision === base.revision &&
              saved.epoch === base.epoch &&
              saved.localRevision === base.localRevision
            )
              checkBin();
            else result(false);
          };
        } else if (next && !next.blocked) checkBin();
        else commit();
      };
    });
  }

  async function stage(
    project: string,
    state: RevisionBase,
    key: RevisionKey,
    text: string,
    reviewed?: string,
    editor?: EditorWrite,
    reviewedLocal?: ReviewLocal,
    sourceRevision?: number,
  ) {
    const id = crypto.randomUUID();
    const write = await sealRevision(project, state, key, text);
    write.sourceRevision =
      sourceRevision ??
      (editor && !reviewedLocal?.next ? editor.checkpoint.revision : write.expected);
    const local = await seal(root, account, `sync:draft:${project}:${id}`, text);
    if (
      !(await replace(
        project,
        reviewed,
        { id, project, write, local, editor },
        reviewed !== undefined,
        undefined,
        reviewedLocal,
      ))
    )
      throw new Error('A queued edit changed; reload it before replacing it');
    const wake = runner.wake;
    if (running) void running.then(wake, wake);
    else wake();
    return id;
  }

  let running: Promise<boolean> | undefined;
  async function drain(csrf: string, manualProject?: string) {
    let retry = false;
    for (const draft of await rows()) {
      if (manualProject && draft.project !== manualProject) continue;
      if (draft.blocked || (!manualProject && (await isPaused(draft.project)))) continue;
      try {
        const ack = await remote.write(draft.project, draft.write, csrf);
        await replace(draft.project, draft.id, undefined, false, ack);
      } catch (error) {
        signal.throwIfAborted();
        const blocked = revisionBlockFor(error);
        if (blocked) await replace(draft.project, draft.id, { ...draft, blocked });
        else retry = true;
      }
    }
    return retry;
  }

  const isPaused = (project: string) =>
    transaction<boolean>('readonly', (_store, result, sync) => {
      const request = sync.get([account, project]);
      request.onsuccess = () => result(!!(request.result as SyncCheckpoint | undefined)?.paused);
    });
  const retry = (csrf: string) => (running ??= drain(csrf).finally(() => (running = undefined)));

  const runner = retryRunner(
    signal,
    async () => {
      for (const draft of await rows())
        if (!draft.blocked && !(await isPaused(draft.project))) return true;
      return false;
    },
    retry,
  );

  async function projectCode(project: string, epoch: string, provision = false) {
    assertID(project);
    assertID(epoch);
    const purpose = `sync:key:${project}:${epoch}` as const;
    const candidate = provision ? await seal(root, account, purpose, newCode()) : undefined;
    const envelope = await transaction<Envelope | undefined>(
      candidate ? 'readwrite' : 'readonly',
      (_store, result, sync) => {
        const key = [account, project, epoch];
        const request = sync.get(key);
        request.onsuccess = () => {
          if (!request.result && candidate) sync.add(candidate, key);
          result((request.result as Envelope | undefined) ?? candidate);
        };
      },
    );
    if (!envelope) throw new Error('Project key unavailable on this device');
    const code = await open(root, account, purpose, envelope);
    signal.throwIfAborted();
    return code;
  }

  return {
    start: runner.start,
    hosting: (project: string, value?: boolean) =>
      transaction<boolean | undefined>(
        value === undefined ? 'readonly' : 'readwrite',
        (_store, result, sync) => {
          const key = [account, project, 'hosting'];
          if (value !== undefined) {
            sync.put({ hosting: value }, key);
            result(value);
            return;
          }
          const request = sync.get(key);
          request.onsuccess = () =>
            result((request.result as { hosting: boolean } | undefined)?.hosting);
        },
      ),
    async setPaused(project: string, paused: boolean) {
      // Let an already submitted write finish before changing its checkpoint.
      if (running) await running;
      await transaction<void>('readwrite', (_store, result, sync) => {
        const request = sync.get([account, project]);
        request.onsuccess = () => {
          const base = request.result as SyncCheckpoint | undefined;
          if (!base) {
            sync.transaction.abort();
            return;
          }
          sync.put({ ...base, paused }, [account, project]);
          result(undefined);
        };
      });
      if (!paused) runner.wake();
    },
    async forgetEditor(project: string) {
      if (running) await running;
      await transaction<void>('readwrite', (store, result, sync) => {
        store.delete([account, project]);
        sync.delete([account, project]);
        sync.put({ hosting: false }, [account, project, 'hosting']);
        result(undefined);
      });
    },
    account,
    signal,
    projectCode,
    projectKey: async (project: string, epoch: string, provision = false) => ({
      epoch,
      key: await importCode(await projectCode(project, epoch, provision)),
    }),
    async acceptKey(project: string, head: RevisionHead, code: string, text: string) {
      const key = [account, project];
      const [epochKey, envelope] = await Promise.all([
        seal(root, account, `sync:key:${project}:${head.epoch}`, code),
        seal(root, account, `project:${project}:1`, text),
      ]);
      return transaction<boolean>('readwrite', (store, result, sync) => {
        const projects = store.transaction.objectStore(projectTable);
        const document = projects.getKey(key);
        document.onsuccess = () => {
          if (!document.result) {
            projects.add({ id: project, revision: 1, envelope } satisfies ProjectRow, key);
            sync.add(
              { project, epoch: head.epoch, revision: head.revision, localRevision: 1 },
              key,
            );
          }
          sync.put(epochKey, [...key, head.epoch]);
          result(!document.result);
        };
      });
    },
    checkpoints: () =>
      transaction<SyncCheckpoint[]>('readonly', (_store, result, sync) => {
        const request = sync.getAll(accountRange(account));
        request.onsuccess = () =>
          result(
            (request.result as (SyncCheckpoint | Envelope)[]).filter(
              (row): row is SyncCheckpoint => 'project' in row,
            ),
          );
      }),
    enableEditor: (project: string, epoch: string) =>
      transaction<void>('readwrite', (_store, result, sync) => {
        sync.add({ project, epoch, revision: 0, localRevision: 0 } satisfies SyncCheckpoint, [
          account,
          project,
        ]);
        result(undefined);
      }),
    stageEditor: (base: SyncCheckpoint, localRevision: number, key: RevisionKey, text: string) =>
      stage(
        base.project,
        { epoch: base.epoch, head: base.revision ? { revision: base.revision } : null },
        key,
        text,
        undefined,
        { checkpoint: base, localRevision },
      ),
    async resolveEditor(
      base: SyncCheckpoint,
      review: { id: string; state: RevisionState },
      key: RevisionKey,
      text: string,
      expected: number,
      replaceLocal: boolean,
    ) {
      if (!replaceLocal && base.revision < (review.state.binRevisionFloor ?? 0))
        throw new Error('The device copy predates a Bin change');
      const revision = expected + Number(replaceLocal);
      const next = replaceLocal
        ? {
            id: base.project,
            revision,
            envelope: await seal(root, account, `project:${base.project}:${revision}`, text),
          }
        : undefined;
      await stage(
        base.project,
        review.state,
        key,
        text,
        review.id,
        { checkpoint: base, localRevision: revision },
        { expected, next },
      );
    },
    stage: (project: string, state: RevisionState, key: RevisionKey, text: string) =>
      stage(project, state, key, text),
    readRemote: async (project: string) => {
      await rows();
      return remote.read(project);
    },
    async drafts() {
      return (await rows()).map(({ id, project, write, blocked }) => ({
        id,
        project,
        expected: write.expected,
        epoch: write.epoch,
        blocked,
      }));
    },
    async review(project: string) {
      const draft = (await rows()).find((row) => row.project === project);
      if (!draft?.blocked) return;
      const { id, blocked, local } = draft;
      const text = await open(root, account, `sync:draft:${project}:${id}`, local);
      signal.throwIfAborted();
      return { id, blocked, text };
    },
    async resolve(
      project: string,
      reviewed: string,
      state: RevisionState,
      key: RevisionKey,
      text: string,
    ) {
      const draft = (await rows()).find((row) => row.project === project && row.id === reviewed);
      if (!draft?.blocked) throw new Error('A queued edit changed; reload it before replacing it');
      return stage(
        project,
        state,
        key,
        text,
        reviewed,
        undefined,
        undefined,
        draft.write.sourceRevision ?? 0,
      );
    },
    discard: (project: string, reviewed: string) => replace(project, reviewed, undefined, true),
    retry,
    retryProject: (project: string, csrf: string) =>
      Promise.resolve(running).then(() => drain(csrf, project)),
  };
}
