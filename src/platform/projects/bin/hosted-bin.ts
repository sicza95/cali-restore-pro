import type { BinOutboxRow } from '../../vault/bin-outbox';
import { seal } from '../../vault/crypto';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { BinDisplay } from '../../vault/bin-store';
import type { LocalVault } from '../../vault/vault';
import { binWriterProtocol } from './constants';
import { BinError, isBinError } from './errors';
import { uploadBinAssets } from './hosted-assets';
import { sealChunks } from './hosted-chunks';
import {
  BinTransportError,
  commandDigest,
  hostedRemote,
  finishHostedEntries,
  type HostedCommand,
  type HostedOutcome,
} from './hosted-remote';
import type { BinBundle } from './bundle';
import type { BinCommandContext } from './plan-trash';
import { buildRestoreRow } from './hosted-restore-command';
import { readLive, sealTrash } from './hosted-trash-command';
import { conflictAction, rebaseTrash } from './replan';
import {
  finishLocalCancel,
  prepareRestore,
  type PreparedRestore,
  type RestoreOptions,
} from './restore-prep';
import type { BinEntry } from './types';

/**
 * Hosted Bin commands. A hosted child deletion is committed locally first and queued here; the
 * server receives graph head and Bin entry in one command, never the graph change alone.
 * Restore needs the server first and finishes locally only after it accepts.
 */
export function hostedBin(
  vault: LocalVault,
  context: (entry: BinEntry) => BinCommandContext,
  clock: () => number = Date.now,
) {
  const queue = vault.revisions();
  const remote = hostedRemote(queue.signal);
  const outbox = () => vault.binOutbox();
  const checkpointOf = async (project: string) =>
    (await queue.checkpoints()).find((row) => row.project === project);
  /** A lifecycle head waits for ordinary writes, and for consent when sync is paused. */
  async function ready(project: string, allowPaused = false) {
    const checkpoint = await checkpointOf(project);
    if (!checkpoint || (checkpoint.paused && !allowPaused)) return;
    if ((await queue.drafts()).some((row) => row.project === project)) return;
    return checkpoint;
  }
  /** A restore whose response was lost: the server has it, so finish it on the current graph. */
  async function commitRestore(row: BinOutboxRow, outcome: HostedOutcome) {
    const current = await readLive(vault, row.projectId);
    const prep = await prepareRestore(
      vault.bin(),
      current?.saved ?? null,
      row.deletionId,
      row.restore ?? {},
      (entry) => ({ ...context(entry), operationId: row.operationId }),
      row.restoreAt ?? clock(),
      vault,
    );
    // When there were later device edits, ordinary sync carries them after reconciliation.
    const unchanged = current?.saved.revision === row.localRevision;
    const next = prep.change.project;
    await vault.bin().finish({
      ...prep.change,
      hosted: {
        row,
        checkpoint: row.checkpoint!,
        outcome,
        localRevision: unchanged && 'next' in next ? next.next.revision : row.localRevision!,
      },
    });
  }

  async function send(row: BinOutboxRow, csrf: string, reconcile = false) {
    try {
      const command = row.command!;
      if (reconcile) {
        const outcome = await remote.lookup(row.projectId, command);
        if (outcome) return outcome;
      }
      for (const [index, chunk] of (row.chunks ?? []).entries())
        await remote.stage(row.projectId, row.deletionId, index, chunk, csrf);
      if (command.trash)
        await uploadBinAssets(vault, row.projectId, row.assets ?? command.trash.assets, csrf);
      return await remote.execute(row.projectId, command, csrf);
    } catch (error) {
      if (!isBinError(error)) throw error;
      if (row.intent === 'restore')
        await outbox().settle(row, row.inverseOf ? error.code : undefined);
      else {
        const conflict = {
          ...row,
          stage: 'conflict' as const,
          failure: error.code,
          conflictAt: row.checkpoint?.revision,
          conflictEpoch: row.checkpoint?.epoch,
          command: undefined,
          chunks: undefined,
        };
        await outbox().replace(row, conflict);
        if (conflictAction(conflict, row.checkpoint!, false) === 'release')
          await outbox().release(conflict);
      }
      throw error;
    }
  }

  async function cancelLocal(row: BinOutboxRow) {
    const current = await readLive(vault, row.projectId);
    const prep = await prepareRestore(
      vault.bin(),
      current?.saved ?? null,
      row.deletionId,
      row.cancel!.options,
      context,
      row.cancel!.at,
      vault,
    );
    await finishLocalCancel(vault.bin(), prep, row);
  }

  async function restoreQueued(row: BinOutboxRow, checkpoint: SyncCheckpoint, csrf: string) {
    const current = await readLive(vault, row.projectId);
    // Newer device edits belong in an ordinary revision before we plan an inverse.
    if (!current || current.saved.revision !== checkpoint.localRevision) return;
    const options = row.restore?.batch
      ? { ...row.restore, batch: { ...row.restore.batch, operationId: row.operationId } }
      : (row.restore ?? {});
    let dispatched: BinOutboxRow;
    try {
      const prep = await prepareRestore(
        vault.bin(),
        current.saved,
        row.deletionId,
        options,
        (entry) => ({ ...context(entry), operationId: row.operationId }),
        row.restoreAt ?? clock(),
        vault,
      );
      dispatched = await buildRestoreRow(vault, prep, options, checkpoint, row);
    } catch (error) {
      if (isBinError(error) && error.code !== 'pending_sync' && error.code !== 'stale_revision')
        await outbox().settle(row, error.code);
      throw error;
    }
    await outbox().replace(row, dispatched);
    await commitRestore(dispatched, await send(dispatched, csrf));
  }

  async function dispatchTrash(row: BinOutboxRow, csrf: string) {
    const receipt = await remote.lookup(row.projectId, row.command!);
    if (receipt) return outbox().acceptTrash(row, receipt, crypto.randomUUID());
    // A restore request may have arrived while we were waiting for the lookup.
    const current = (await outbox().list()).find((item) => item.operationId === row.operationId);
    if (current?.stage !== 'dispatched' || current.command?.digest !== row.command!.digest) return;
    if (current.cancel) {
      // A request still in flight may commit after this lookup. The server then retains
      // its Bin entry, and the next ordinary sync surfaces a conflict with the local copy.
      const queued = {
        ...current,
        stage: 'queued' as const,
        command: undefined,
        chunks: undefined,
      };
      await outbox().replace(current, queued);
      await cancelLocal(queued);
      return;
    }
    return outbox().acceptTrash(current, await send(current, csrf), crypto.randomUUID());
  }

  /** One pass over the outbox; true when something should be retried later. */
  async function dispatch(csrf: string, manualProject?: string) {
    let retry = false;
    const rows = await outbox().list();
    const counts = new Map<string, number>();
    for (const { projectId } of rows) counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
    for (const row of rows) {
      if (manualProject && row.projectId !== manualProject) continue;
      try {
        // Older clients could queue multiple deletions in the same graph. A new head can
        // carry just one deletion until the others have been undone on this device.
        if (row.stage !== 'dispatched' && counts.get(row.projectId)! > 1) continue;
        const checkpoint = await ready(row.projectId, manualProject === row.projectId);
        if (!checkpoint) continue;
        if (row.intent === 'restore') {
          if (row.stage === 'queued') await restoreQueued(row, checkpoint, csrf);
          else if (row.stage === 'dispatched')
            await commitRestore(row, await send(row, csrf, true));
          continue;
        }
        let inverse: BinOutboxRow | undefined;
        if (row.stage === 'dispatched') inverse = await dispatchTrash(row, csrf);
        else if (row.cancel) await cancelLocal(row);
        else {
          const action =
            row.stage === 'conflict' ? conflictAction(row, checkpoint, !!manualProject) : 'retry';
          if (action === 'release') await outbox().release(row);
          if (action === 'rebase')
            retry = (await rebaseTrash(vault, row, checkpoint, context)) || retry;
          if (action !== 'retry') continue;
          const sealed = await sealTrash(vault, row, checkpoint);
          if (!sealed) continue;
          await outbox().replace(row, sealed);
          inverse = await outbox().acceptTrash(
            sealed,
            await send(sealed, csrf),
            crypto.randomUUID(),
          );
        }
        if (inverse && counts.get(row.projectId) === 1) {
          const base = await ready(row.projectId, manualProject === row.projectId);
          if (base) await restoreQueued(inverse, base, csrf);
        }
      } catch (error) {
        queue.signal.throwIfAborted();
        if (!isBinError(error)) retry = true;
      }
    }
    return retry;
  }

  async function syncOnce(project: string, csrf: string) {
    const pending = async () => (await outbox().list()).find((row) => row.projectId === project);
    if (!navigator.onLine) throw new BinError('offline');
    const base = await checkpointOf(project);
    const row = await pending();
    if (!base || !row || (!base.paused && row.stage !== 'conflict'))
      throw new BinError('pending_sync');
    // This draft was sealed before the Bin edit and can safely advance the checkpoint first.
    await queue.retryProject(project, csrf);
    await dispatch(csrf, project);
    const remaining = await pending();
    if (remaining) throw new BinError(remaining.failure ?? 'pending_sync');
  }

  /** Server-first restore of an accepted hosted entry; the local graph changes after it accepts. */
  async function restore(
    prep: PreparedRestore,
    options: RestoreOptions,
    csrf: string,
    remember?: (row: BinOutboxRow) => void,
  ) {
    const { entry, change } = prep;
    const project = change.project;
    const projectId = entry.entity.projectId;
    if (entry.entity.kind === 'project' || !prep.text || !('next' in project))
      throw new BinError('forbidden');
    const checkpoint = await ready(projectId);
    const held = (await outbox().list()).some((row) => row.projectId === projectId);
    // Other unsynchronised local changes would ride along in the head: sync them first.
    if (!checkpoint || held) throw new BinError('pending_sync');
    const row = await buildRestoreRow(vault, prep, options, checkpoint);
    await outbox().add(row);
    remember?.(row);
    const outcome = await send(row, csrf);
    await vault.bin().finish({
      ...change,
      hosted: { row, checkpoint, outcome, localRevision: project.next.revision },
    });
  }

  /**
   * Moves a whole hosted project to the Bin, server first. The hosted head stays behind the
   * deletion gate; the sealed bundle and name let every manager's device list and verify it.
   */
  async function trashProject(
    bundle: BinBundle,
    entry: BinEntry,
    display: BinDisplay,
    csrf: string,
  ) {
    const projectId = entry.entity.projectId;
    const checkpoint = await ready(projectId);
    const held = (await outbox().list()).some((row) => row.projectId === projectId);
    // Unsent device edits would be missing from the hosted copy the Bin keeps, and a device
    // behind the hosted head would describe an older project than the one retained.
    if (!checkpoint || held || entry.sourceRevision !== checkpoint.localRevision)
      throw new BinError('pending_sync');
    const remoteState = await queue.readRemote(projectId);
    if (
      remoteState.epoch !== checkpoint.epoch ||
      (remoteState.head?.revision ?? 0) !== checkpoint.revision
    )
      throw new BinError('pending_sync');
    const { manifest, chunks, ref } = bundle;
    if (manifest.coverage.missing.length) throw new BinError('incomplete_recovery');
    const key = await queue.projectKey(projectId, checkpoint.epoch);
    const id = entry.deletionId;
    const sealedText = (purpose: `bin:${string}`, text: string) =>
      seal(key.key, projectId, purpose, text).then(({ salt, ciphertext }) => ({
        salt,
        ciphertext,
      }));
    const command: Omit<HostedCommand, 'digest'> = {
      operationId: entry.operationId,
      writerProtocol: binWriterProtocol,
      intent: 'trash',
      deletionIds: [id],
      expectedVersions: {},
      head: null,
      trash: {
        deletionId: id,
        entityKind: 'project',
        entityId: projectId,
        objectId: null,
        manifestSchema: manifest.schema,
        manifestSha256: ref.sha256,
        coverageMissing: [],
        sourceRevision: manifest.sourceRevision,
        logicalBytes: manifest.logicalBytes,
        chunkCount: chunks.length,
        assets: manifest.assets,
        display: await sealedText(`bin:${id}:display`, JSON.stringify(display)),
        manifest: await sealedText(`bin:${id}:manifest`, JSON.stringify(manifest)),
      },
    };
    const sealed = await sealChunks(key, projectId, id, chunks);
    for (const [index, chunk] of sealed.entries())
      await remote.stage(projectId, id, index, chunk, csrf);
    await uploadBinAssets(vault, projectId, manifest.assets, csrf);
    return remote.execute(projectId, { ...command, digest: await commandDigest(command) }, csrf);
  }

  /** Permanently deletes accepted hosted entries on the server. */
  async function purge(projectId: string, entries: readonly BinEntry[], csrf: () => string) {
    const hosted = entries.filter((row) => row.scope === 'hosted' && !row.provisional);
    if (!hosted.length) return;
    await finishHostedEntries(remote, projectId, hosted, csrf());
  }

  return {
    dispatch,
    syncOnce,
    restore,
    async retryRestore(row: BinOutboxRow, csrf: string) {
      const pending = (await outbox().list()).find(
        ({ operationId }) => operationId === row.operationId,
      );
      if (!pending) {
        if (await remote.lookup(row.projectId, row.command!)) return;
        const checkpoint = await ready(row.projectId);
        if (
          !checkpoint ||
          checkpoint.epoch !== row.checkpoint?.epoch ||
          checkpoint.revision !== row.checkpoint.revision ||
          checkpoint.localRevision !== row.localRevision
        )
          throw new BinError('stale_revision');
        await outbox().add(row);
      }
      await commitRestore(row, await send(row, csrf, true));
    },
    purge,
    trashProject,
    purgeRemote: (project: string, entry: { deletionId: string; version: number }, csrf: string) =>
      finishHostedEntries(remote, project, [entry], csrf),
    /**
     * Restores a whole hosted project; its head never left the server. A deletion from before
     * the Bin is addressed by the project ID.
     */
    restoreProject: (
      project: string,
      entry: { deletionId: string; version: number },
      csrf: string,
    ) => finishHostedEntries(remote, project, [entry], csrf, 'restore'),
    retryable: (error: unknown) => error instanceof BinTransportError,
  };
}

export type HostedBin = ReturnType<typeof hostedBin>;
