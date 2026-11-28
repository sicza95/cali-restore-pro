import { validateProject } from '../projects/projects';
import { projectAssetIds, remapEntityAssets } from '../projects/browser/assets';
import type { Project } from '../projects/types';
import { newCode } from './crypto';
import { localFiles } from './file-store';
import {
  assertID,
  assertShape,
  chunkCount,
  fileCipher,
  parseManifest,
  partBytes,
} from './file-format';
import type { FileShape } from './file-format';
import { projectDocuments } from './project-store';
import type { RestoredOriginal } from './project-store';
import { documentShapes, restoreDocuments } from './backup-documents';
import type { BackupDocuments, DocumentShape } from './backup-documents';
import {
  binFrameBytes,
  binIndex,
  decodeBinEntry,
  openBackupBin,
  type BackupBin,
  type DecodedBackupBin,
} from './backup-bin';
import {
  backupGraphRemap,
  backupIdentities,
  rebindBackupBin,
  type CopyOptions,
} from './backup-bin-remap';
import { binDocuments } from './bin-store';
import { existingBinIds } from './backup-bin-store';
import {
  backupCipher,
  backupHeader,
  backupHeaderBytes,
  backupVersion,
  indexSize,
  maxBackupBytes,
  maxIndexBytes,
} from './backup-format';

type Original = FileShape & { id: string };
type BackupIndex = {
  project: Project;
  projectRevision?: number;
  originals: Original[];
  documents?: DocumentShape[];
  bin?: BackupBin;
};
type Options = {
  signal?: AbortSignal;
  progress?: (fraction: number) => void;
  copy?: CopyOptions;
  includeBin?: boolean;
};
const encode = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const unit = (value: unknown) => value === 'metric' || value === 'imperial';
const name = (value: unknown) => typeof value === 'string' && !!value.trim() && value.length <= 120;

function attachmentIds(project: Project) {
  validateProject(project, project.id);
  assertID(project.id);
  if (
    !name(project.name) ||
    typeof project.archived !== 'boolean' ||
    !Number.isFinite(project.updatedAt) ||
    Math.abs(project.updatedAt) > 8.64e15 ||
    !unit(project.settings.units)
  )
    throw new Error('Invalid project settings');

  const ids = projectAssetIds(project);
  for (const object of project.objects) {
    assertID(object.id);
    if (!name(object.name) || (object.units !== null && !unit(object.units)))
      throw new Error('Invalid restoration object');
    for (const surface of object.surfaces) {
      assertID(surface.id);
      if (!name(surface.name) || (surface.units !== null && !unit(surface.units)))
        throw new Error('Invalid restoration surface');
      for (const image of surface.images) {
        assertID(image.id);
        if (image.role !== 'mapping' && image.role !== 'reference')
          throw new Error('Invalid original role');
        ids.add(image.id);
      }
    }
  }
  return ids;
}

function archiveSize(
  indexBytes: number,
  originals: Original[],
  documents: DocumentShape[],
  bin?: BackupBin,
) {
  const bytes = originals.reduce(
    (total, shape) => total + shape.manifestBytes + shape.sourceBytes + 16 * chunkCount(shape),
    backupHeaderBytes +
      indexBytes +
      binFrameBytes(bin) +
      documents.reduce((total, shape) => total + shape.bytes, 0),
  );
  if (indexBytes > maxIndexBytes || bytes > maxBackupBytes) throw new Error('Backup is too large');
  return bytes;
}

export function projectBackups(
  root: CryptoKey,
  account: string,
  stamp: string,
  locked: AbortSignal,
) {
  const files = localFiles(account, stamp);
  const signalFor = (options: Options) =>
    options.signal ? AbortSignal.any([locked, options.signal]) : locked;

  return {
    async export(projectId: string, options: Options = {}) {
      const signal = signalFor(options);
      const includeBin = options.includeBin === true;
      const captured = await projectDocuments(root, account, stamp, signal).backupRows(
        projectId,
        includeBin,
      );
      if (!captured.project) throw new Error('Project unavailable');
      const project = validateProject(JSON.parse(captured.project) as Project, projectId);
      const bin = includeBin
        ? await openBackupBin(captured.bin ?? [], root, account, project, signal)
        : undefined;
      const ids = attachmentIds(project);
      for (const { pins } of bin?.bin.entries ?? []) for (const pin of pins) ids.add(pin);
      const originals: Original[] = [];
      for (const id of ids) {
        signal.throwIfAborted();
        const row = await files.header(id);
        if (!row?.ready || row.project !== projectId) throw new Error('Original unavailable');
        const shape = { id, sourceBytes: row.sourceBytes, manifestBytes: row.manifestBytes };
        assertShape(shape);
        originals.push(shape);
      }
      const records: { kind: keyof BackupDocuments; bytes: Uint8Array<ArrayBuffer> }[] = [];
      for (const kind of ['estimate', 'report'] as const) {
        const text = captured[kind];
        if (text !== undefined) records.push({ kind, bytes: encode.encode(text) });
      }
      const documents = documentShapes(
        records.map(({ kind, bytes }) => ({ kind, bytes: bytes.length + 16 })),
      );
      const index = encode.encode(
        JSON.stringify({
          project,
          projectRevision: captured.revision,
          originals,
          documents,
          ...(bin ? { bin: bin.bin } : {}),
        } satisfies BackupIndex),
      );
      const total = archiveSize(index.byteLength + 16, originals, documents, bin?.bin);
      const header = backupHeader(index.byteLength + 16, includeBin ? 3 : 2);
      const code = newCode();
      const archive = await backupCipher(code, header);
      const parts: BlobPart[] = [header, await archive.seal(index)];
      let offset = header.length + index.byteLength + 16;
      for (const plain of [...records.map(({ bytes }) => bytes), ...(bin?.frames ?? [])]) {
        signal.throwIfAborted();
        try {
          parts.push(await archive.seal(plain));
          offset += plain.length + 16;
        } finally {
          plain.fill(0);
        }
        options.progress?.(offset / total);
      }
      for (const shape of originals) {
        const source = await fileCipher(root, account, projectId, shape.id);
        for (let part = 0; part <= chunkCount(shape); part++) {
          signal.throwIfAborted();
          const bytes = await files.read(shape.id, part);
          if (bytes?.byteLength !== partBytes(shape, part)) throw new Error('Original incomplete');
          const plain = await source.open(part, bytes);
          try {
            if (part === 0) parseManifest(plain, shape);
            parts.push(await archive.seal(plain));
          } finally {
            new Uint8Array(plain).fill(0);
          }
          offset += bytes.byteLength;
          options.progress?.(offset / total);
        }
      }
      signal.throwIfAborted();
      return { blob: new Blob(parts, { type: 'application/octet-stream' }), code };
    },

    async import(blob: Blob, code: string, options: Options = {}) {
      const signal = signalFor(options);
      if (blob.size < backupHeaderBytes || blob.size > maxBackupBytes)
        throw new Error('Invalid backup size');
      const header = new Uint8Array(await blob.slice(0, backupHeaderBytes).arrayBuffer());
      const indexBytes = indexSize(header);
      const archive = await backupCipher(code, header);
      let offset = backupHeaderBytes;
      const read = async (size: number) => {
        signal.throwIfAborted();
        if (offset + size > blob.size) throw new Error('Incomplete backup');
        const bytes = await blob.slice(offset, offset + size).arrayBuffer();
        offset += size;
        const plain = await archive.open(bytes);
        return plain;
      };

      const index = JSON.parse(decode.decode(await read(indexBytes))) as BackupIndex;
      const { project, projectRevision, originals, documents: shapes } = index;
      const version = backupVersion(header);
      const documents = version === 1 ? [] : documentShapes(shapes);
      if (version === 1 && shapes !== undefined) throw new Error('Invalid legacy index');
      if (!Array.isArray(originals)) throw new Error('Invalid original index');
      const ids = attachmentIds(project);
      const bin = binIndex(index, version, project.id);
      for (const { pins } of bin?.entries ?? []) for (const pin of pins) ids.add(pin);
      const assetSizes = new Map<string, number>();
      for (const shape of originals) {
        assertShape(shape);
        if (!ids.delete(shape.id)) throw new Error('Unexpected or repeated original');
        assetSizes.set(shape.id, shape.sourceBytes + shape.manifestBytes);
      }
      if (ids.size || archiveSize(indexBytes, originals, documents, bin) !== blob.size)
        throw new Error('Incomplete or oversized backup');

      const id = crypto.randomUUID();
      const records: BackupDocuments = {};
      for (const shape of documents) {
        const plain = await read(shape.bytes);
        try {
          records[shape.kind] = decode.decode(plain);
        } finally {
          new Uint8Array(plain).fill(0);
        }
      }
      const entries: DecodedBackupBin[] = [];
      for (const item of bin?.entries ?? []) {
        const chunks: Uint8Array<ArrayBuffer>[] = [];
        const assetBytes = item.pins.reduce((total, id) => total + assetSizes.get(id)!, 0);
        let payloadBytes = 0;
        try {
          for (const { bytes } of item.manifest.chunks) {
            chunks.push(new Uint8Array(await read(bytes + 16)));
            payloadBytes += bytes;
            options.progress?.(offset / blob.size);
          }
          if (item.manifest.logicalBytes !== payloadBytes + assetBytes)
            throw new Error('Invalid backup Bin size');
          entries.push(await decodeBinEntry(project, item, chunks));
        } finally {
          for (const chunk of chunks) chunk.fill(0);
        }
      }
      const fileIds = new Map<string, string>();
      const restored: RestoredOriginal[] = [];
      for (const shape of originals) {
        const fileId = crypto.randomUUID();
        fileIds.set(shape.id, fileId);
        const destination = await fileCipher(root, account, id, fileId);
        const parts: ArrayBuffer[] = [];
        for (let part = 0; part <= chunkCount(shape); part++) {
          const plain = await read(partBytes(shape, part));
          try {
            if (part === 0) parseManifest(plain, shape);
            parts.push(await destination.seal(part, plain));
          } finally {
            new Uint8Array(plain).fill(0);
          }
          options.progress?.(offset / blob.size);
        }
        restored.push({
          id: fileId,
          header: {
            project: id,
            ready: true,
            started: Date.now(),
            sourceBytes: shape.sourceBytes,
            manifestBytes: shape.manifestBytes,
          },
          parts,
        });
      }
      const identities = backupIdentities(options.copy);
      const graph = backupGraphRemap(fileIds, identities);
      const next = validateProject(
        {
          ...remapEntityAssets(project, fileIds),
          id,
          ...(project.assets
            ? { assets: project.assets.map((asset) => ({ ...asset, id: fileIds.get(asset.id)! })) }
            : {}),
          objects: project.objects.map(graph.object),
        },
        id,
      );
      if (options.copy) {
        next.name = options.copy.name;
        next.archived = false;
        next.createdAt = Date.now();
        next.updatedAt = Date.now();
        next.createdBy = options.copy.createdBy;
      }
      const existing =
        !options.copy && entries.length
          ? await existingBinIds(account, stamp, signal)
          : new Set<string>();
      const recovery = await rebindBackupBin(
        binDocuments(root, account, stamp, signal),
        entries,
        next,
        fileIds,
        identities,
        assetSizes,
        existing,
        signal,
      );
      const skippedExpiredBinEntries = await projectDocuments(root, account, stamp, signal).restore(
        id,
        JSON.stringify(next),
        restored,
        options.copy ? {} : restoreDocuments(records, project.id, id, fileIds, projectRevision),
        bin ? { entries: recovery, liveAssets: projectAssetIds(next) } : undefined,
      );
      const result = { ...next, revision: 1 };
      // Import callers can save this as a project. Keep the transfer result out of its document.
      return Object.defineProperty(result, 'skippedExpiredBinEntries', {
        value: skippedExpiredBinEntries,
      }) as typeof result & { skippedExpiredBinEntries: number };
    },
  };
}
