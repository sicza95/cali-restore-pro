import { expect, it } from 'vitest';
import { binEntryTable, commitVault, vaultTable } from '../../vault/store';
import { localProjects } from '../projects';
import { groupBatch, type BatchItem } from './batch';
import { binRecoveryMs } from './constants';
import {
  account,
  advanceClock,
  bin,
  hasFile,
  own,
  projects,
  raw,
  seeded,
  shared,
  t0,
  useLocalBinFixture,
  vault,
} from './local-bin-fixture';

useLocalBinFixture();
it('moves a surface into Bin atomically and restores it with original IDs after a restart', async () => {
  const project = await seeded();
  const north = project.objects[0]!.surfaces[0]!;
  const { entry, project: next } = await bin().trash(project, {
    kind: 'surface',
    objectId: project.objects[0]!.id,
    surfaceId: north.id,
  });
  expect(next!.objects[0]!.surfaces.map(({ id }) => id)).not.toContain(north.id);
  expect((await projects())[0]!.revision).toBe(next!.revision);
  const listed = await bin().list();
  expect(listed).toEqual([
    {
      entry: expect.objectContaining({
        deletionId: entry.deletionId,
        state: 'retained',
        recoverUntil: t0 + binRecoveryMs,
      }),
      display: { name: 'North', path: ['Chapel', 'Altar'] },
    },
  ]);
  expect(listed[0]!.entry.coverage).toMatchObject({ missing: [], legacy: false });
  await bin().restore(entry.deletionId);
  const [restored] = await projects();
  expect(restored!.objects[0]!.surfaces.find(({ id }) => id === north.id)).toEqual(north);
  expect(await bin().list()).toEqual([]);
});

it('keeps a trashed project out of the library and puts the same row back on restore', async () => {
  const project = await seeded();
  const { entry } = await bin().trash(project, { kind: 'project' });
  expect(await projects()).toEqual([]);
  expect(await hasFile(own)).toBe(true);
  await bin().restore(entry.deletionId);
  expect(await projects()).toEqual([project]);
});

it('purges without deleting photos still referenced elsewhere', async () => {
  const project = await seeded();
  const objectId = project.objects[0]!.id;
  const { entry } = await bin().trash(project, { kind: 'object', objectId });
  const plan = await bin().purge([{ deletionId: entry.deletionId, version: entry.version }]);
  expect(plan.denied).toEqual([]);
  expect(await hasFile(own)).toBe(false);
  expect(await hasFile(shared)).toBe(true);
  expect(await bin().list()).toEqual([]);
  await expect(bin().restore(entry.deletionId)).rejects.toThrow();
});

it('purges a trashed project with its retained children and project files', async () => {
  const project = await seeded();
  const objectId = project.objects[1]!.id;
  const child = await bin().trash(project, { kind: 'object', objectId });
  const whole = await bin().trash(child.project!, { kind: 'project' });
  const plan = await bin().purge([{ deletionId: whole.entry.deletionId, version: 1 }]);
  expect(plan.counts).toEqual({ selected: 1, cascaded: 1, total: 2 });
  expect(await bin().list()).toEqual([]);
  expect(await hasFile(shared)).toBe(false);
  expect(await hasFile(own)).toBe(false);
});

it('commits nothing when the project or vault changed after planning', async () => {
  const project = await seeded();
  await localProjects(vault).save({ ...project, name: 'Concurrent' });
  await expect(
    bin().trash(project, { kind: 'object', objectId: project.objects[0]!.id }),
  ).rejects.toThrow();
  expect(await bin().list()).toEqual([]);
  expect((await projects())[0]!.name).toBe('Concurrent');
  const [current] = await projects();
  await raw(vaultTable, (store) => store.put({ stamp: 'other' }, account));
  await expect(bin().trash(current!, { kind: 'project' })).rejects.toThrow();
  await raw(vaultTable, (store) => store.put({ stamp: 'stamp' }, account));
  expect(await bin().list()).toEqual([]);
  expect(await projects()).toHaveLength(1);
});

it('expires by deadline and forgets Bin data with the account', async () => {
  const project = await seeded();
  const { entry } = await bin().trash(project, {
    kind: 'object',
    objectId: project.objects[0]!.id,
  });
  advanceClock(binRecoveryMs - 1);
  expect(await bin().expire()).toEqual([]);
  advanceClock(1);
  await expect(bin().restore(entry.deletionId)).rejects.toMatchObject({ code: 'expired' });
  expect((await bin().expire()).map(({ purgeReason }) => purgeReason)).toEqual(['expired']);
  expect(await bin().list()).toEqual([]);
  await bin().trash((await projects())[0]!, { kind: 'project' });
  await commitVault(account, 'stamp', undefined);
  expect(await raw(binEntryTable, (store) => store.count())).toBe(0);
});

it('restores an object and two separately deleted surfaces as one device write', async () => {
  const project = await seeded();
  const parent = project.objects[0]!;
  const [north, south] = parent.surfaces;
  const first = await bin().trash(project, {
    kind: 'surface',
    objectId: parent.id,
    surfaceId: north!.id,
  });
  const second = await bin().trash(first.project!, {
    kind: 'surface',
    objectId: parent.id,
    surfaceId: south!.id,
  });
  const third = await bin().trash(second.project!, { kind: 'object', objectId: parent.id });
  const items: BatchItem[] = [first, second, third].map(({ entry }) => ({
    deletionId: entry.deletionId,
    version: entry.version,
    projectId: project.id,
    projectName: project.name,
    kind: entry.entity.kind,
    name: entry.entity.kind,
    route: 'device',
  }));
  const [group] = groupBatch('restore', items, items);
  await bin().batch.executor('personal', 'restore')(group!);
  const [saved] = await projects();
  expect(saved!.revision).toBe(third.project!.revision + 1);
  expect(saved!.objects.find(({ id }) => id === parent.id)?.surfaces).toEqual([north, south]);
  expect(await bin().list()).toEqual([]);
});
