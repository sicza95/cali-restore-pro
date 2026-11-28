import { decodeBundle } from '../projects/bin/bundle';
import type { BinRecoveryBody } from '../projects/bin/capture';
import { requiredCoverage } from '../projects/bin/coverage';
import { canonical } from '../projects/bin/digest';
import { entityId, subtreeAssetIds, subtreeCounts, subtreeJournals } from '../projects/bin/subtree';
import type { BinEntry, BinManifest } from '../projects/bin/types';
import type { Project } from '../projects/types';
import { upgradeProject, validateProject } from '../projects/projects';
import type { CapturedBin } from './backup-bin-store';
import type { BinDisplay } from './bin-store';
import { open } from './crypto';
import { assertID } from './file-format';
import { maxBackupBytes } from './backup-format';

export const backupBinChunkBytes = 384 * 1024; // Fits a local Bin envelope after base64 encoding.
export type BackupBinEntry = {
  entry: BinEntry;
  display: BinDisplay;
  manifest: BinManifest;
  pins: string[];
};
export type BackupBin = { schema: 1; entries: BackupBinEntry[] };
type Bytes = Uint8Array<ArrayBuffer>;
export type DecodedBackupBin = BackupBinEntry & { body: BinRecoveryBody };

const invalid = () => new Error('Invalid backup Bin');
const same = (left: unknown, right: unknown) => canonical(left) === canonical(right);
const sorted = (ids: string[]) => [...ids].sort();
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;

export function binIndex(index: { bin?: unknown }, version: number, project: string) {
  if (version < 3) {
    if ('bin' in index) throw invalid();
    return undefined;
  }
  const bin = index.bin as BackupBin | undefined;
  if (bin?.schema !== 1 || !Array.isArray(bin.entries)) throw invalid();
  const seen = new Set<string>();
  for (const { entry, display, manifest, pins } of bin.entries) {
    const { entity, coverage } = entry;
    // Project backups start with a live project. A whole-project deletion has no live graph.
    if (entity.projectId !== project || (entity.kind !== 'object' && entity.kind !== 'surface'))
      throw invalid();
    assertID(entity.objectId);
    assertID(entityId(entity));
    assertID(entry.deletionId);
    assertID(entry.operationId);
    const required = requiredCoverage(entity.kind);
    if (
      seen.has(entry.deletionId) ||
      entry.scope !== 'local' ||
      entry.state !== 'retained' ||
      entry.purgeReason !== undefined ||
      entry.pending !== null ||
      entry.provisional !== false ||
      (entry.deletedBy !== null && typeof entry.deletedBy !== 'string') ||
      (entry.organisationId !== null && typeof entry.organisationId !== 'string') ||
      !positive(entry.version) ||
      !positive(entry.sourceRevision) ||
      !Number.isSafeInteger(entry.deletedAt) ||
      !Number.isSafeInteger(entry.recoverUntil) ||
      entry.recoverUntil <= entry.deletedAt ||
      !entry.manifest ||
      manifest.deletionId !== entry.deletionId ||
      !same(entity, manifest.entity) ||
      entry.sourceRevision !== manifest.sourceRevision ||
      manifest.sourceEpoch !== null ||
      !same(entry.coverage, manifest.coverage) ||
      !same(entry.counts, manifest.counts) ||
      coverage.legacy !== false ||
      !same(coverage.included, required) ||
      !same(coverage.missing, []) ||
      typeof display.name !== 'string' ||
      !Array.isArray(display.path) ||
      display.path.some((name) => typeof name !== 'string') ||
      !Array.isArray(pins) ||
      new Set(pins).size !== pins.length ||
      !Array.isArray(manifest.assets) ||
      !same(sorted(pins), sorted(manifest.assets)) ||
      !Array.isArray(manifest.chunks) ||
      !manifest.chunks.length ||
      manifest.chunks.some(
        (chunk, index) =>
          chunk.index !== index || !positive(chunk.bytes) || chunk.bytes > backupBinChunkBytes,
      )
    )
      throw invalid();
    pins.forEach(assertID);
    seen.add(entry.deletionId);
  }
  return bin;
}

export function binFrameBytes(bin?: BackupBin) {
  return (bin?.entries ?? []).reduce(
    (total, { manifest }) =>
      total + manifest.chunks.reduce((sum, { bytes }) => sum + bytes + 16, 0),
    0,
  );
}

export async function openBackupBin(
  rows: CapturedBin[],
  root: CryptoKey,
  account: string,
  project: Project,
  signal: AbortSignal,
) {
  const bin: BackupBin = { schema: 1, entries: [] };
  const frames: Bytes[] = [];
  let bytes = 0;
  for (const {
    row: { entry, manifest, display },
    chunks,
    pins,
  } of rows) {
    signal.throwIfAborted();
    const purpose = `bin:${entry.deletionId}` as const;
    const item: BackupBinEntry = {
      entry,
      display: JSON.parse(await open(root, account, `${purpose}:display`, display)) as BinDisplay,
      manifest: JSON.parse(
        await open(root, account, `${purpose}:manifest`, manifest),
      ) as BinManifest,
      pins,
    };
    const single: BackupBin = { schema: 1, entries: [item] };
    binIndex({ bin: single }, 3, project.id);
    bytes += binFrameBytes(single);
    if (bytes > maxBackupBytes) throw new Error('Backup is too large');
    const opened = await Promise.all(
      chunks.map(async (chunk, index) =>
        Uint8Array.from(atob(await open(root, account, `${purpose}:${index}`, chunk)), (c) =>
          c.charCodeAt(0),
        ),
      ),
    );
    await decodeBinEntry(project, item, opened);
    bin.entries.push(item);
    frames.push(...opened);
  }
  binIndex({ bin }, 3, project.id);
  return { bin, frames };
}

export async function decodeBinEntry(
  project: Project,
  item: BackupBinEntry,
  chunks: Bytes[],
): Promise<DecodedBackupBin> {
  const { entry, manifest, pins } = item;
  const body = await decodeBundle(entry.manifest!, manifest, chunks);
  const captured = body.captured;
  const graph = project.version === 2 ? project : upgradeProject(project);
  const { entity } = entry;
  if (entity.kind === 'project' || 'objects' in captured || captured.id !== entityId(entity))
    throw invalid();
  if ('surfaces' in captured !== (entity.kind === 'object')) throw invalid();
  const objects =
    'surfaces' in captured
      ? [captured]
      : [
          {
            id: entity.objectId,
            name: 'Object',
            units: null,
            createdAt: null,
            updatedAt: null,
            createdBy: null,
            surfaces: [captured],
          },
        ];
  validateProject({ ...graph, cover: undefined, objects }, project.id);
  if (
    !same(subtreeAssetIds(captured), sorted(pins)) ||
    !same(subtreeCounts(captured), entry.counts)
  )
    throw invalid();
  const allowedJournals = new Set(
    subtreeJournals(project.id, captured).map(
      ({ surface, source }) => `journal:${surface}:${source}`,
    ),
  );
  const versions = body.journals.map(({ surface, source, revision, text }) => {
    const key = `journal:${surface}:${source}`;
    if (!allowedJournals.has(key) || typeof text !== 'string' || !positive(revision))
      throw invalid();
    return { key, version: revision };
  });
  for (const doc of body.documents) {
    if (doc.scope !== 'subtree' || !positive(doc.revision)) throw invalid();
    if (doc.kind === 'estimate') {
      if (![doc.rows.phases, doc.rows.extras, doc.rows.objects].every(Array.isArray))
        throw invalid();
    } else if (doc.kind === 'report') {
      if (
        !Array.isArray(doc.rows.excluded) ||
        !doc.rows.surfaces ||
        Array.isArray(doc.rows.surfaces)
      )
        throw invalid();
    } else throw invalid();
    versions.push({ key: doc.kind, version: doc.revision });
  }
  if (
    new Set(versions.map(({ key }) => key)).size !== versions.length ||
    !same(versions, manifest.documents)
  )
    throw invalid();
  return { ...item, body };
}
