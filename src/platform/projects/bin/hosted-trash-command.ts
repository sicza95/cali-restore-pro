import type { BinOutboxRow } from '../../vault/bin-outbox';
import { seal } from '../../vault/crypto';
import type { SyncCheckpoint } from '../../vault/revision-queue';
import type { LocalVault } from '../../vault/vault';
import { projectAssetIds } from '../browser/assets';
import { upgradeProject } from '../projects';
import { sealProjectRevision } from '../revision-assets';
import type { SavedProject } from '../types';
import { binWriterProtocol } from './constants';
import { BinError } from './errors';
import { exclusiveTrashAssets } from './exclusive-trash-assets';
import { sealChunks } from './hosted-chunks';
import { commandDigest, type HostedCommand } from './hosted-remote';
import { findEntity } from './subtree';

export const headBase = (checkpoint: SyncCheckpoint) => ({
  epoch: checkpoint.epoch,
  head: checkpoint.revision ? { revision: checkpoint.revision } : null,
});

export async function readLive(vault: LocalVault, project: string) {
  const changed = await vault.projects().changed(project, 0);
  if (!changed) return null;
  const saved = { ...JSON.parse(changed.text), revision: changed.revision } as SavedProject;
  return { saved, text: changed.text };
}

/** Seals a queued trash against the current checkpoint; undefined when it must wait. */
export async function sealTrash(vault: LocalVault, row: BinOutboxRow, checkpoint: SyncCheckpoint) {
  const store = vault.bin();
  const listed = (await store.list()).find(({ entry }) => entry.deletionId === row.deletionId);
  const current = await readLive(vault, row.projectId);
  // A sync review that kept the cloud copy brought the entity back: the intent no longer applies.
  if (!listed || !current || findEntity(upgradeProject(current.saved), listed.entry.entity)) {
    if (listed) await vault.binOutbox().release(row);
    return;
  }
  const { entry, display } = listed;
  const ref = entry.entity;
  if (ref.kind === 'project' || !entry.manifest) throw new BinError('incomplete_recovery');
  const key = await vault.revisions().projectKey(row.projectId, checkpoint.epoch);
  const { manifest, chunks } = await store.payload(row.deletionId);
  const liveAssets = projectAssetIds(upgradeProject(current.saved));
  const exclusiveAssets = await exclusiveTrashAssets(
    vault,
    row.projectId,
    manifest.assets,
    liveAssets,
  );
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
    head: await sealProjectRevision(row.projectId, headBase(checkpoint), key, current.text),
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
      exclusiveAssets,
      display: await sealedText(`bin:${id}:display`, JSON.stringify(display)),
      manifest: await sealedText(`bin:${id}:manifest`, JSON.stringify(manifest)),
    },
  };
  return {
    ...row,
    stage: 'dispatched',
    failure: undefined,
    conflictAt: undefined,
    conflictEpoch: undefined,
    command: { ...command, digest: await commandDigest(command) },
    chunks: await sealChunks(key, row.projectId, id, chunks),
    assets: [...new Set([...manifest.assets, ...liveAssets])],
    checkpoint,
    localRevision: current.saved.revision,
  } satisfies BinOutboxRow;
}
