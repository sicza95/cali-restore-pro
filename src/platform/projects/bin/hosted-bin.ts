import type { BinOutboxRow } from '../../vault/bin-outbox';
import { seal } from '../../vault/crypto';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { BinDisplay } from '../../vault/bin-store';
import type { LocalVault } from '../../vault/vault';
import { projectAssetIds } from '../browser/assets';
import { upgradeProject } from '../projects';
import { sealRevision } from '../revisions';
import type { SavedProject } from '../types';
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
import { prepareRestore, type PreparedRestore, type RestoreOptions } from './restore-prep';
import { findEntity } from './subtree';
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
  const headBase = (checkpoint: SyncCheckpoint) => ({
    epoch: checkpoint.epoch,
    head: checkpoint.revision ? { revision: checkpoint.revision } : null,
  });
  const live = async (project: string) => {
    const changed = await vault.projects().changed(project, 0);
    if (!changed) return null;
    const saved = { ...JSON.parse(changed.text), revision: changed.revision } as SavedProject;
    return { saved, text: changed.text };
  };

  /** Seals a queued trash against the current checkpoint; undefined when it must wait. */
  async function sealTrash(row: BinOutboxRow, checkpoint: SyncCheckpoint) {
    const store = vault.bin();
    const listed = (await store.list()).find(({ entry }) => entry.deletionId === row.deletionId);
    const current = await live(row.projectId);
    // A sync review that kept the cloud copy brought the entity back: the intent no longer applies.
    if (!listed || !current || findEntity(upgradeProject(current.saved), listed.entry.entity)) {
      if (listed) await outbox().release(row);
      return;
    }
    const { entry, display } = listed;
    const ref = entry.entity;
    if (ref.kind === 'project' || !entry.manifest) throw new BinError('incomplete_recovery');
    const key = await queue.projectKey(row.projectId, checkpoint.epoch);
    const { manifest, chunks } = await store.payload(row.deletionId);
    const id = row.deletionId;
    const sealedText = (purpose: `bin:${string}`, text: string) =>
      seal(key.key, row.projectId, purpose, text).then(({ salt, ciphertext }) => ({
        salt,
        ciphertext,
      }));
    const command: Omit<HostedCommand, 'digest'> = {
      operationId: row.operationId,
      writerProtocol: binWriterProtocol,
      intent: 'trash',
      deletionIds: [id],
      expectedVersions: {},
      head: await sealRevision(row.projectId, headBase(checkpoint), key, current.text),
      trash: {
        deletionId: id,
        entityKind: ref.kind,
        entityId: ref.kind === 'object' ? ref.objectId : ref.surfaceId,
        objectId: ref.kind === 'surface' ? ref.objectId : null,
        manifestSchema: manifest.schema,
        manifestSha256: entry.manifest.sha256,
        coverageMissing: manifest.coverage.missing,
        sourceRevision: manifest.sourceRevision,
        logicalBytes: manifest.logicalBytes,
        chunkCount: chunks.length,
        assets: manifest.assets,
        display: await sealedText(`bin:${id}:display`, JSON.stringify(display)),
        manifest: await sealedText(`bin:${id}:manifest`, JSON.stringify(manifest)),
      },
    };
    return {
      ...row,
      stage: 'dispatched',
      failure: undefined,
      conflictAt: undefined,
      command: { ...command, digest: await commandDigest(command) },
      chunks: await sealChunks(key, row.projectId, id, chunks),
      assets: [...new Set([...manifest.assets, ...projectAssetIds(upgradeProject(current.saved))])],
      checkpoint,
      localRevision: current.saved.revision,
    } satisfies BinOutboxRow;
  }

  /** A restore whose response was lost: the server has it, so finish it on the current graph. */
  async function commitRestore(row: BinOutboxRow, outcome: HostedOutcome) {
    const current = await live(row.projectId);
    const prep = await prepareRestore(
      vault.bin(),
      current?.saved ?? null,
      row.deletionId,
      row.restore ?? {},
      context,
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
      if (row.intent === 'restore') await outbox().settle(row);
      else
        await outbox().replace(row, {
          ...row,
          stage: 'conflict',
          failure: error.code,
          conflictAt: row.checkpoint?.revision,
          command: undefined,
          chunks: undefined,
        });
      throw error;
    }
  }

  /** One pass over the outbox; true when something should be retried later. */
  async function dispatch(csrf: string, manualProject?: string) {
    let retry = false;
    const rows = await outbox().list();
    const counts = new Map<string, number>();
    for (const { projectId } of rows) counts.set(projectId, (counts.get(projectId) ?? 0) + 1);
    for (let row of rows) {
      if (manualProject && row.projectId !== manualProject) continue;
      try {
        // Older clients could queue multiple deletions in the same graph. A new head can
        // carry just one deletion until the others have been undone on this device.
        if (row.stage !== 'dispatched' && counts.get(row.projectId)! > 1) continue;
        const checkpoint = await ready(row.projectId, manualProject === row.projectId);
        if (!checkpoint) continue;
        if (row.stage === 'conflict') {
          // Only a stale head is retried, once ordinary sync has moved the checkpoint on.
          if (row.failure !== 'stale_revision' || checkpoint.revision === row.conflictAt) continue;
        }
        const reconcile = row.stage === 'dispatched';
        if (!reconcile) {
          if (row.intent !== 'trash') continue;
          const sealed = await sealTrash(row, checkpoint);
          if (!sealed) continue;
          await outbox().replace(row, sealed);
          row = sealed;
        }
        const outcome = await send(row, csrf, reconcile);
        if (row.intent === 'trash') await outbox().acceptTrash(row, outcome);
        else await commitRestore(row, outcome);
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
    if (!(await checkpointOf(project))?.paused || !(await pending()))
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
    if (!checkpoint || held || project.expected !== checkpoint.localRevision)
      throw new BinError('pending_sync');
    if (change.transitions.some((row) => row.scope !== 'hosted' || row.provisional))
      throw new BinError('pending_sync');
    const key = await queue.projectKey(projectId, checkpoint.epoch);
    const entries = change.transitions.map((row) => ({
      deletionId: row.deletionId,
      version: row.version - 1,
    }));
    if (options.batch?.whole) entries.push(options.batch.whole);
    const command: Omit<HostedCommand, 'digest'> = {
      operationId: prep.plan.operation.operationId,
      writerProtocol: binWriterProtocol,
      intent: 'restore',
      deletionIds: entries.map(({ deletionId }) => deletionId),
      expectedVersions: Object.fromEntries(
        entries.map(({ deletionId, version }) => [deletionId, version]),
      ),
      head: await sealRevision(projectId, headBase(checkpoint), key, prep.text),
      trash: null,
    };
    const row: BinOutboxRow = {
      operationId: command.operationId,
      deletionId: entry.deletionId,
      projectId,
      intent: 'restore',
      stage: 'dispatched',
      command: { ...command, digest: await commandDigest(command) },
      checkpoint,
      localRevision: checkpoint.localRevision,
      restore: options,
      restoreAt: prep.now,
    };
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
