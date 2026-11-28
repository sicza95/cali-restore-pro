import { expect, it, vi } from 'vitest';
import { localProjects } from '../projects';
import {
  bin,
  checkpoint,
  entries,
  fake,
  hosted,
  local,
  sync,
  trashNorth,
  useHostedFixture,
  writeRemote,
} from './hosted-bin-fixture';

useHostedFixture();

const outbox = () => fake.vault.binOutbox().list();

it('replans an unchanged surface deletion against the newer remote head', async () => {
  const project = await hosted();
  const { entry, surface, project: trashed } = await trashNorth(project);
  const payload = await fake.vault.bin().payload(entry.deletionId);
  await writeRemote({ ...project, name: 'Renamed on another device' });
  await bin().dispatch('csrf');
  expect(await outbox()).toMatchObject([{ stage: 'conflict', failure: 'stale_revision' }]);

  expect(await bin().dispatch('csrf')).toBe(true);
  expect(await outbox()).toMatchObject([
    {
      stage: 'queued',
      baseLocalRevision: trashed!.revision,
      trashRevision: trashed!.revision + 1,
    },
  ]);
  expect(await checkpoint()).toMatchObject({ revision: 2, localRevision: trashed!.revision });
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(2);
  expect(fake.commands[1]).toMatchObject({
    intent: 'trash',
    deletionIds: [entry.deletionId],
    head: { expected: 2 },
  });
  expect(fake.committed.has(entry.deletionId)).toBe(true);
  const current = await local();
  expect(current.name).toBe('Renamed on another device');
  expect(current.objects[0]!.surfaces.map(({ id }) => id)).not.toContain(surface.id);
  const retained = await fake.vault.bin().payload(entry.deletionId);
  expect(retained.manifest).toEqual(payload.manifest);
  expect(retained.chunks).toEqual(payload.chunks);
  expect(await outbox()).toEqual([]);
});

it('holds a stale deletion when the remote surface changed and preserves its payload', async () => {
  const project = await hosted();
  const { entry } = await trashNorth(project);
  const original = await fake.vault.bin().payload(entry.deletionId);
  project.objects[0]!.surfaces[0]!.name = 'Edited north wall';
  await writeRemote(project);
  await bin().dispatch('csrf');
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toMatchObject([{ stage: 'conflict', failure: 'stale_revision' }]);
  expect((await fake.vault.bin().payload(entry.deletionId)).chunks).toEqual(original.chunks);
});

it('adopts the remote graph and releases a recovery copy when the parent is gone', async () => {
  const project = await hosted();
  const { entry } = await trashNorth(project);
  const cloud = { ...project, objects: [], name: 'Renamed on another device' };
  await writeRemote(cloud);
  await bin().dispatch('csrf');
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toEqual([]);
  expect((await entries())[0]).toMatchObject({ scope: 'local', provisional: false, pending: null });
  expect((await fake.vault.bin().payload(entry.deletionId)).chunks.length).toBeGreaterThan(0);
  const current = await local();
  expect(current).toEqual({ ...cloud, revision: current.revision });
  expect(await checkpoint()).toMatchObject({ revision: 2, localRevision: current.revision });
  await sync().stagePending();
  expect(await fake.vault.revisions().drafts()).toEqual([]);
  await localProjects(fake.vault).save({ ...current, name: 'A later edit' });
  await sync().stagePending();
  expect(await fake.vault.revisions().drafts()).toHaveLength(1);
});

it('waits on a membership refusal until the user explicitly syncs once', async () => {
  const project = await hosted();
  const { entry } = await trashNorth(project);
  fake.fails = [
    { status: 403, error: 'forbidden' },
    { status: 403, error: 'forbidden' },
  ];
  await bin().dispatch('csrf');
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toMatchObject([{ stage: 'conflict', failure: 'forbidden' }]);
  expect((await fake.vault.bin().payload(entry.deletionId)).chunks.length).toBeGreaterThan(0);
  await sync().stagePending();
  expect(await fake.vault.revisions().drafts()).toEqual([]);
  await expect(bin().syncOnce(project.id)).rejects.toMatchObject({ code: 'forbidden' });
  expect(fake.commands).toHaveLength(2);
  await bin().dispatch('csrf');
  expect(fake.commands).toHaveLength(2);
  await bin().syncOnce(project.id);
  expect(fake.committed.has(entry.deletionId)).toBe(true);
  expect(await outbox()).toEqual([]);
});

it('releases a permanently refused deletion as a local recovery copy', async () => {
  const { entry } = await trashNorth(await hosted());
  fake.fails = [{ status: 409, error: 'not_retained' }];
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toEqual([]);
  expect((await entries())[0]).toMatchObject({ scope: 'local', provisional: false, pending: null });
  expect((await fake.vault.bin().payload(entry.deletionId)).chunks.length).toBeGreaterThan(0);
});

it('preserves later device edits when a stale deletion cannot be safely rebased', async () => {
  const project = await hosted();
  const { project: trashed } = await trashNorth(project);
  await writeRemote({ ...project, name: 'Cloud change' });
  await bin().dispatch('csrf');
  const edited = await localProjects(fake.vault).save({ ...trashed!, name: 'Later device edit' });
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toMatchObject([{ stage: 'conflict', failure: 'stale_revision' }]);
  expect(await local()).toEqual(edited);
});

it('aborts a rebase when a local save races with the remote read', async () => {
  const project = await hosted();
  const { project: trashed } = await trashNorth(project);
  await writeRemote({ ...project, name: 'Cloud change' });
  await bin().dispatch('csrf');
  const request = fetch;
  const name = 'Saved while reading the cloud head';
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await request(input, init);
    if (init?.method === 'GET' && String(input).endsWith('/revision'))
      await localProjects(fake.vault).save({ ...trashed!, name });
    return response;
  });

  await bin().dispatch('csrf');
  expect(await local()).toMatchObject({ name });
  expect(await checkpoint()).toMatchObject({ revision: 1, localRevision: project.revision });
  expect(await outbox()).toMatchObject([{ stage: 'conflict', failure: 'stale_revision' }]);
  expect(fake.commands).toHaveLength(1);
});
