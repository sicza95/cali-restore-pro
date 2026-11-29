import { expect, it, vi } from 'vitest';
import { TransferError } from '../../vault/file-transfer';
import { type BinEntryRow } from '../../vault/bin-store';
import { binEntryTable, connect, fileTable } from '../../vault/store';
import type { LocalVault } from '../../vault/vault';
import { localProjects } from '../projects';
import {
  account,
  bin,
  entries,
  fake,
  hosted,
  local,
  openDevice,
  sync,
  trashNorth,
  useHostedFixture,
} from './hosted-bin-fixture';
import { captureHostedBin, finishHostedTransfer, retryHostedTransfers } from './hosted-transfer';
import { reconcilePurgedProjects } from './purged-projects';
import { decodedEntry } from './restore-prep';

useHostedFixture();

const organisation = '33333333-3333-4333-8333-333333333333';
const asset = '44444444-4444-4444-8444-444444444444';
const capture = (project: string) => captureHostedBin(fake.vault, organisation, project);
const finish = ({ deletionIds, cachedRows }: Awaited<ReturnType<typeof capture>>) =>
  finishHostedTransfer(fake.vault, deletionIds, cachedRows);

async function put(table: string, id: string, value: unknown) {
  const db = await connect();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(table, 'readwrite');
      tx.objectStore(table).put(value, [account, id]);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const putAsset = (project: string, id: string = asset) =>
  put(fileTable, id, { project, ready: true, sourceBytes: 100, manifestBytes: 20 });

async function history(withAsset = false) {
  const project = await hosted(async (value) => {
    if (withAsset) {
      value.objects[0]!.surfaces[0]!.images.push({ id: asset, role: 'mapping' });
      await putAsset(value.id);
      fake.vault.files = () => ({ upload: vi.fn() }) as unknown as ReturnType<LocalVault['files']>;
    }
  });
  const north = await trashNorth(project);
  await bin().dispatch('csrf');
  const south = project.objects[0]!.surfaces[1]!;
  const { entry } = await bin().trash(await local(), {
    kind: 'surface',
    surfaceId: south.id,
    objectId: project.objects[0]!.id,
  });
  await bin().dispatch('csrf');
  return { project, north, south, second: entry.deletionId };
}

it('captures exact versions, reuses identical cached entries and restores the history locally', async () => {
  const { project, north, south, second } = await history();
  const first = north.entry.deletionId;
  const original = await capture(project.id);
  expect(original.binTransfer).toEqual({ [first]: 1, [second]: 1 });
  const graph = await local();

  await openDevice();
  await localProjects(fake.vault).save({ ...graph, revision: 0 });
  fake.retained.get(first)!.version = 2;
  fake.capabilities.restore = { allowed: false, reason: 'quota_exceeded' };
  const received = await capture(project.id);
  expect(received.binTransfer).toEqual({ [first]: 2, [second]: 1 });
  expect(await capture(project.id)).toEqual(received);
  const before = await entries();
  expect(before).toHaveLength(2);
  expect(before.every(({ scope }) => scope === 'hosted')).toBe(true);

  fake.retained.clear();
  await finish(received);
  await sync().forget(project.id);
  expect(await entries()).toEqual(
    before.map((entry) => ({ ...entry, scope: 'local', provisional: false, pending: null })),
  );
  expect((await decodedEntry(fake.vault.bin(), first)).body.captured).toEqual(north.surface);
  await bin().restore(first);
  await bin().restore(second);
  expect((await local()).objects[0]!.surfaces).toEqual([north.surface, south]);
});

it('leaves the device Bin empty when a later chunk in the capture is corrupted', async () => {
  const { project, north } = await history();
  const chunk = fake.chunks.get(north.entry.deletionId + '/0')!;
  chunk.body = btoa('corrupt');
  await openDevice();
  await expect(capture(project.id)).rejects.toMatchObject({ code: 'incomplete_recovery' });
  expect(await entries()).toEqual([]);
});

it('rolls back newly cached entries when another cached entry conflicts', async () => {
  const { project, north } = await history();
  const id = north.entry.deletionId;
  const { row } = await fake.vault.bin().payload(id);
  await openDevice();
  const conflicting = { ...row, entry: { ...row.entry, version: row.entry.version + 1 } };
  await put(binEntryTable, id, conflicting);

  await expect(capture(project.id)).rejects.toMatchObject({ code: 'stale_revision' });
  expect(await entries()).toEqual([conflicting.entry]);
});

it('requires every pinned asset to be present after downloading it', async () => {
  const { project } = await history(true);
  await openDevice();
  const download = vi.fn().mockResolvedValue(undefined);
  const metadata = vi.fn().mockRejectedValue(new Error('Local file unavailable'));
  fake.vault.files = () => ({ download, metadata }) as unknown as ReturnType<LocalVault['files']>;
  await expect(capture(project.id)).rejects.toMatchObject({ code: 'incomplete_recovery' });
  expect(download).toHaveBeenCalledWith({ project: project.id, id: asset });
  expect(metadata).toHaveBeenCalledTimes(2);
  expect(await entries()).toEqual([]);
  download.mockRejectedValue(new TransferError(404, 'not_found'));
  await expect(capture(project.id)).rejects.toMatchObject({ code: 'incomplete_recovery' });
  expect(await entries()).toEqual([]);
});

it('keeps the permission reason when device export is denied', async () => {
  const { project } = await history();
  await openDevice();
  fake.capabilities.device_export = { allowed: false, reason: 'forbidden' };
  await expect(capture(project.id)).rejects.toMatchObject({
    code: 'forbidden',
    detail: { action: 'device_export' },
  });
  expect(await entries()).toEqual([]);
});

it.each([{ quota: 0 }, { quota: 1000, usage: 999 }])(
  'refuses device space estimate %j before downloading originals or caching entries',
  async (estimate) => {
    const { project } = await history(true);
    await openDevice();
    const files = (fake.vault.files = vi.fn());
    vi.stubGlobal('navigator', {
      onLine: true,
      storage: { estimate: vi.fn().mockResolvedValue(estimate) },
    });
    await expect(capture(project.id)).rejects.toMatchObject({
      code: 'quota_exceeded',
      detail: { device: true },
    });
    expect(files).not.toHaveBeenCalled();
    expect(await entries()).toEqual([]);
  },
);

it('aborts the entire finish when a cached entry changed after capture', async () => {
  const { project, north } = await history();
  const result = await capture(project.id);
  const id = north.entry.deletionId;
  const { row } = await fake.vault.bin().payload(id);
  const changed: BinEntryRow = {
    ...row,
    entry: { ...row.entry, recoverUntil: row.entry.recoverUntil + 1000 },
  };
  await put(binEntryTable, id, changed);
  await expect(finish(result)).rejects.toMatchObject({ code: 'stale_revision' });
  expect((await entries()).map(({ scope }) => scope)).toEqual(['hosted', 'hosted']);
});

it('preserves transferred entries and pinned originals during hosted-project purge reconciliation', async () => {
  const { project, north } = await history(true);
  const unpinned = '55555555-5555-4555-8555-555555555555';
  await putAsset(project.id, unpinned);
  fake.vault.files = () =>
    ({ metadata: vi.fn().mockResolvedValue({ name: 'original' }) }) as unknown as ReturnType<
      LocalVault['files']
    >;
  await finish(await capture(project.id));
  fake.purged.add(project.id);
  const result = await reconcilePurgedProjects(fake.vault);
  expect([...result.forgotten]).toEqual([project.id]);
  expect(await entries()).toHaveLength(2);
  expect(await fake.vault.bin().assetBytes(asset)).toBe(120);
  expect(await fake.vault.bin().assetBytes(unpinned)).toBeUndefined();
  expect((await decodedEntry(fake.vault.bin(), north.entry.deletionId)).body.captured).toEqual(
    north.surface,
  );
});

it('retries a failed conversion after the server 204, preserving every entry and original', async () => {
  const { project, north } = await history(true);
  fake.vault.files = () =>
    ({ metadata: vi.fn().mockResolvedValue({ name: 'original' }) }) as unknown as ReturnType<
      LocalVault['files']
    >;
  const captured = await capture(project.id);
  const store = fake.vault.bin();
  const original = await store.payload(north.entry.deletionId);
  const convert = vi
    .fn(store.finishHostedTransfer)
    .mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
    .mockRejectedValueOnce(new Error('Transaction aborted'));
  vi.spyOn(fake.vault, 'bin').mockReturnValue({ ...store, finishHostedTransfer: convert });
  const server = fetch;
  let removed = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/hosting') && init?.method === 'DELETE') {
        removed = true;
        fake.retained.clear();
        return new Response(null, { status: 204 });
      }
      if (path.endsWith('/visibility'))
        return removed
          ? Response.json({ error: 'not_found' }, { status: 404 })
          : Response.json({ visibility: 'private' });
      if (path === '/api/v1/hosted-project-trash') return Response.json([]);
      return server(path, init);
    }),
  );

  await retryHostedTransfers(fake.vault);
  expect(convert).not.toHaveBeenCalled(); // Still hosted: capture alone never authorizes conversion.
  expect(
    (await fetch(`/api/v1/hosted-projects/${project.id}/hosting`, { method: 'DELETE' })).status,
  ).toBe(204);
  await expect(finish(captured)).rejects.toMatchObject({ name: 'QuotaExceededError' });
  await retryHostedTransfers(fake.vault); // Another failure must keep the durable marker.
  expect(await store.pendingHostedTransfers()).toHaveLength(2);
  expect((await entries()).every(({ scope }) => scope === 'hosted')).toBe(true);
  expect(await store.assetBytes(asset)).toBe(120);

  vi.mocked(fake.vault.bin).mockRestore(); // The next load creates a fresh store from IndexedDB.
  await retryHostedTransfers(fake.vault);
  await finish(captured); // A duplicate finish is harmless, including after a reload.
  await retryHostedTransfers(fake.vault);
  expect(await store.pendingHostedTransfers()).toEqual([]);
  expect(await fake.vault.revisions().checkpoints()).toEqual([]);
  expect(await entries()).toHaveLength(2);
  expect((await entries()).every(({ scope }) => scope === 'local')).toBe(true);
  const restored = await store.payload(north.entry.deletionId);
  expect(restored.manifest).toEqual(original.manifest);
  expect(restored.chunks).toEqual(original.chunks);
  expect(await store.assetBytes(asset)).toBe(120);
  await bin().restore(north.entry.deletionId);
  expect((await local()).objects[0]!.surfaces).toContainEqual(north.surface);
});

it.each([403, 503])('keeps captured entries hosted when visibility returns %s', async (status) => {
  const { project } = await history();
  await capture(project.id);
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ error: 'forbidden' }, { status })),
  );
  await retryHostedTransfers(fake.vault);
  expect(await fake.vault.bin().pendingHostedTransfers()).toHaveLength(2);
  expect((await entries()).every(({ scope }) => scope === 'hosted')).toBe(true);
});

it('does not mistake a trashed hosted project for removed hosting', async () => {
  const { project } = await history();
  await capture(project.id);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/api/v1/hosted-project-trash'
        ? Response.json([{ id: project.id }])
        : Response.json({ error: 'not_found' }, { status: 404 }),
    ),
  );
  await retryHostedTransfers(fake.vault);
  expect(await fake.vault.bin().pendingHostedTransfers()).toHaveLength(2);
  expect((await entries()).every(({ scope }) => scope === 'hosted')).toBe(true);
});
