import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { backupRecords } from '../../../tests-platform/fixtures/backup-records';
import { decodeBundle, manifestDigest } from '../projects/bin/bundle';
import { binRecoveryMs } from '../projects/bin/constants';
import { localBin } from '../projects/bin/local-bin';
import { localProjects, newObject, newProject, newSurface } from '../projects/projects';
import { emptyJournal, journalText } from '../projects/surface-journal';
import { aead } from './aead';
import type { BackupBin } from './backup-bin';
import {
  backupCipher,
  backupHeader,
  backupHeaderBytes,
  backupVersion,
  indexSize,
} from './backup-format';
import { chunkCount, partBytes, type FileShape } from './file-format';
import type { DocumentShape } from './backup-documents';
import {
  accountRange,
  binEntryTable,
  binPayloadTable,
  binPinTable,
  connect,
  estimateTable,
  fileTable,
  journalTable,
  projectTable,
  reportTable,
} from './store';
import { LocalVault } from './vault';

const key = 'ab'.repeat(32);
const now = Date.now();
const tables = [
  projectTable,
  estimateTable,
  reportTable,
  fileTable,
  journalTable,
  binEntryTable,
  binPayloadTable,
  binPinTable,
];
let source: LocalVault;
let target: LocalVault;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  aead.enabled = true;
  source = new LocalVault('source', () => {});
  target = new LocalVault('target', () => {});
  await source.create(key, false);
  await target.create(key, false);
});

afterEach(() => {
  source.close();
  target.close();
  aead.enabled = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(deletedAt = now) {
  const project = newProject('Backup', 'Parent', 'Deleted surface', 'EUR');
  const object = project.objects[0]!;
  const surface = object.surfaces[0]!;
  object.surfaces.push(newSurface('Live surface'));
  const deletedObject = newObject('Deleted object', 'Child surface');
  project.objects.push(deletedObject);
  const { id: photo } = await source
    .files()
    .stage(project.id, new File(['Bin-only photo'], 'photo.png', { type: 'image/png' }));
  surface.images = [{ id: photo, role: 'mapping' }];
  const live = await localProjects(source).save(project);
  const journal = { ...emptyJournal(), manual: true };
  await source.projects().saveJournal(
    {
      ref: { project: project.id, surface: surface.id, source: photo },
      expected: 0,
      text: journalText(journal),
    },
    live.revision,
  );
  const { estimate, report } = backupRecords(project.id, photo);
  const phase = estimate.draft.phases[0]!;
  phase.surface = surface.id;
  phase.quantity!.surface = surface.id;
  phase.quantity!.object = object.id;
  estimate.draft.objects = [{ id: object.id, name: object.name, surfaces: [surface.id] }];
  report.settings.surfaces = { [surface.id]: report.settings.surfaces['surface-a']! };
  await source.estimates().save(project.id, 0, JSON.stringify(estimate));
  await source.reports().save(project.id, 0, JSON.stringify(report));
  const bin = localBin(source, 'source', () => deletedAt);
  const first = await bin.trash(live, {
    kind: 'surface',
    objectId: object.id,
    surfaceId: surface.id,
  });
  const second = await bin.trash(first.project!, { kind: 'object', objectId: deletedObject.id });
  return {
    project,
    object,
    surface,
    deletedObject,
    photo,
    journal,
    first: first.entry,
    second: second.entry,
  };
}

type ArchiveIndex = {
  bin?: BackupBin;
  originals: (FileShape & { id: string })[];
  documents: DocumentShape[];
};

async function inspect(blob: Blob, code: string) {
  const header = new Uint8Array(await blob.slice(0, backupHeaderBytes).arrayBuffer());
  const cipher = await backupCipher(code, header);
  let offset = backupHeaderBytes;
  const read = async (bytes: number) => {
    const frame = await cipher.open(await blob.slice(offset, offset + bytes).arrayBuffer());
    offset += bytes;
    return new Uint8Array(frame);
  };
  const index = JSON.parse(new TextDecoder().decode(await read(indexSize(header)))) as ArchiveIndex;
  const documents = [];
  for (const { bytes } of index.documents) documents.push(await read(bytes));
  const chunks = [];
  for (const { manifest } of index.bin?.entries ?? [])
    for (const { bytes } of manifest.chunks) chunks.push(await read(bytes + 16));
  const files = [];
  for (const shape of index.originals)
    for (let part = 0; part <= chunkCount(shape); part++)
      files.push(await read(partBytes(shape, part)));
  expect(offset).toBe(blob.size);
  return { index, documents, chunks, files, version: backupVersion(header) };
}

async function archive(index: ArchiveIndex, version: 2 | 3, frames: Uint8Array<ArrayBuffer>[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(index));
  const header = backupHeader(bytes.length + 16, version);
  const cipher = await backupCipher(key, header);
  const parts: BlobPart[] = [header, await cipher.seal(bytes)];
  for (const frame of frames) parts.push(await cipher.seal(frame));
  return new Blob(parts);
}

async function counts(account = 'target') {
  const db = await connect();
  try {
    const tx = db.transaction(tables);
    return await Promise.all(
      tables.map(
        (table) =>
          new Promise<number>((resolve, reject) => {
            const request = tx.objectStore(table).count(accountRange(account));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          }),
      ),
    );
  } finally {
    db.close();
  }
}

it('writes the ordinary v2 index and excludes Bin-only originals', async () => {
  const { project } = await setup();
  const { blob, code } = await source.projectBackups().export(project.id);
  const { index, version } = await inspect(blob, code);
  expect(new TextDecoder().decode(await blob.slice(0, 8).arrayBuffer())).toBe('CRPROJ02');
  expect(version).toBe(2);
  expect(index).not.toHaveProperty('bin');
  expect(index.originals).toEqual([]);
});

it('excludes hosted entries cached for the same project', async () => {
  const { project, first, second } = await setup();
  const db = await connect();
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(binEntryTable, 'readwrite');
      const store = tx.objectStore(binEntryTable);
      const key = ['source', first.deletionId];
      const request = store.get(key);
      request.onsuccess = () => {
        const row = request.result;
        row.entry.scope = 'hosted';
        store.put(row, key);
      };
      tx.oncomplete = () => resolve();
    });
  } finally {
    db.close();
  }
  const { blob, code } = await source.projectBackups().export(project.id, { includeBin: true });
  const { index } = await inspect(blob, code);
  expect(index.bin!.entries.map(({ entry }) => entry.deletionId)).toEqual([second.deletionId]);
  expect(index.originals).toEqual([]);
});

it.each([false, true])(
  'restores the original deadlines and recoverable content (copy: %s)',
  async (copy) => {
    const data = await setup();
    const { project, object, surface, deletedObject, photo, first, second, journal } = data;
    const { blob, code } = await source.projectBackups().export(project.id, { includeBin: true });
    expect(new TextDecoder().decode(await blob.slice(0, 8).arrayBuffer())).toBe('CRPROJ03');
    const restored = await target
      .projectBackups()
      .import(blob, code, copy ? { copy: { name: 'Copy', createdBy: null } } : {});
    expect(restored.id).not.toBe(project.id);
    expect(restored.skippedExpiredBinEntries).toBe(0);
    const bin = localBin(target, 'target', () => now);
    const listed = await bin.list();
    expect(listed).toHaveLength(2);
    const child = listed.find(({ entry }) => entry.entity.kind === 'surface')!;
    const parent = listed.find(({ entry }) => entry.entity.kind === 'object')!;
    expect(child.display).toEqual({ name: surface.name, path: [project.name, object.name] });
    expect(child.entry).toMatchObject({
      deletedAt: first.deletedAt,
      recoverUntil: first.recoverUntil,
      entity: { projectId: restored.id, objectId: restored.objects[0]!.id },
    });
    expect(parent.entry).toMatchObject({
      deletedAt: second.deletedAt,
      recoverUntil: second.recoverUntil,
    });
    const { manifest, chunks } = await target.bin().payload(child.entry.deletionId);
    const body = await decodeBundle(child.entry.manifest!, manifest, chunks);
    const [nextPhoto] = manifest.assets;
    expect(nextPhoto).not.toBe(photo);
    expect(body.journals[0]).toMatchObject({
      surface: body.captured.id,
      source: nextPhoto,
      text: journalText(journal),
    });
    expect(child.entry.deletionId === first.deletionId).toBe(!copy);
    expect(parent.entry.deletionId === second.deletionId).toBe(!copy);
    expect(restored.objects[0]!.id === object.id).toBe(!copy);
    expect(restored.objects[0]!.surfaces[0]!.id === object.surfaces[1]!.id).toBe(!copy);
    expect(body.captured.id === surface.id).toBe(!copy);
    const originals = [];
    for await (const chunk of target.files().original({ project: restored.id, id: nextPhoto! }))
      originals.push(chunk);
    expect(await new Blob(originals).text()).toBe('Bin-only photo');
    await bin.restore(child.entry.deletionId);
    await bin.restore(parent.entry.deletionId);
    const [recovered] = await localProjects(target).list();
    const recoveredSurface = recovered!.objects[0]!.surfaces[1]!;
    expect(recoveredSurface).toMatchObject({
      id: body.captured.id,
      images: [{ id: nextPhoto, role: 'mapping' }],
    });
    expect(recovered!.objects[1]!.id === deletedObject.id).toBe(!copy);
    expect(recovered!.objects[1]!.surfaces[0]!.id === deletedObject.surfaces[0]!.id).toBe(!copy);
    expect(
      await target
        .projects()
        .readJournal({ project: restored.id, surface: recoveredSurface.id, source: nextPhoto! }),
    ).toMatchObject({ text: journalText(journal) });
    const estimate = JSON.parse((await target.estimates().changed(restored.id, 0))!.text);
    expect(estimate.draft.phases.at(-1)).toMatchObject({
      surface: recoveredSurface.id,
      scopeSource: nextPhoto,
      quantity: { project: restored.id, object: recovered!.objects[0]!.id },
    });
    const report = JSON.parse((await target.reports().changed(restored.id, 0))!.text);
    expect(report.settings.surfaces[recoveredSurface.id].references).toEqual([nextPhoto]);
  },
);

it.each([
  'chunk hash',
  'missing pin',
  'wrong project',
  'duplicate deletion',
  'schema',
  'v2 bin',
  'coverage',
  'oversized',
  'truncated',
])('rejects %s without writing any rows', async (tamper) => {
  const { project } = await setup();
  const exported = await source.projectBackups().export(project.id, { includeBin: true });
  const { index, documents, chunks, files } = await inspect(exported.blob, exported.code);
  const bin = index.bin!;
  const [item] = bin.entries;
  let version: 2 | 3 = 3;
  switch (tamper) {
    case 'chunk hash':
      item!.manifest.chunks[0]!.sha256 = 'ab'.repeat(32);
      item!.entry.manifest!.sha256 = await manifestDigest(item!.manifest);
      break;
    case 'missing pin':
      index.originals = [];
      files.length = 0;
      break;
    case 'wrong project':
      item!.entry.entity.projectId = crypto.randomUUID();
      break;
    case 'duplicate deletion':
      bin.entries.push(item!);
      break;
    case 'schema':
      Object.assign(bin, { schema: 2 });
      break;
    case 'v2 bin':
      version = 2;
      break;
    case 'coverage':
      item!.entry.coverage.missing = ['reports'];
      break;
    case 'oversized':
      files.push(new Uint8Array(1));
      break;
    case 'truncated':
      files.pop();
      break;
  }
  await expect(
    target
      .projectBackups()
      .import(await archive(index, version, [...documents, ...chunks, ...files]), key),
  ).rejects.toThrow();
  expect(await counts()).toEqual(tables.map(() => 0));
});

it('skips expired entries and their exclusive originals at the original deadline', async () => {
  const { project } = await setup(now - binRecoveryMs - 1);
  const { blob, code } = await source.projectBackups().export(project.id, { includeBin: true });
  const result = await target.projectBackups().import(blob, code);
  expect(result.skippedExpiredBinEntries).toBe(2);
  expect(await counts()).toEqual([1, 1, 1, 0, 0, 0, 0, 0]);
});

it('rechecks terminal fences in the vault when importing into a new project ID', async () => {
  const { project, first, second } = await setup();
  const { blob, code } = await source.projectBackups().export(project.id, { includeBin: true });
  await localBin(source, 'source', () => now).restore(first.deletionId);
  const result = await source.projectBackups().import(blob, code);
  expect(result.id).not.toBe(project.id);
  const listed = await source.bin().list();
  expect(listed.map(({ entry }) => entry.deletionId)).not.toContain(first.deletionId);
  const imported = listed.filter(({ entry }) => entry.entity.projectId === result.id);
  expect(imported).toHaveLength(1);
  expect(imported[0]!.entry.deletionId).not.toBe(second.deletionId);
});

it('rolls back the entire import when a Bin pin write aborts', async () => {
  const { project } = await setup();
  const { blob, code } = await source.projectBackups().export(project.id, { includeBin: true });
  const add = IDBObjectStore.prototype.add;
  let injected = false;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    const request = add.call(this, value, key);
    if (this.name === binPinTable)
      request.onsuccess = () => {
        injected = true;
        this.transaction.abort();
      };
    return request;
  });
  await expect(target.projectBackups().import(blob, code)).rejects.toThrow();
  expect(injected).toBe(true);
  expect(await counts()).toEqual(tables.map(() => 0));
});
