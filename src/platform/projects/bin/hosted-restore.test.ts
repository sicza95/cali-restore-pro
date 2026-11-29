import { expect, it } from 'vitest';
import { plaintextCode } from '../../vault/aead';
import { localProjects, newObject, newSurface } from '../projects';
import { groupBatch, type BatchItem } from './batch';
import { documents } from './bin-fixtures';
import { hostedRemote } from './hosted-remote';
import {
  account,
  bin,
  checkpoint,
  entries,
  fake,
  hosted,
  local,
  openDevice,
  sync,
  trashNorth,
  useHostedFixture,
} from './hosted-bin-fixture';

useHostedFixture();

it('restores an accepted entry on the server first, then on this device', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  await bin().restore(entry.deletionId);
  expect(fake.commands[1]).toMatchObject({
    intent: 'restore',
    deletionIds: [entry.deletionId],
    expectedVersions: { [entry.deletionId]: 1 },
    head: { expected: 2, referencedAssets: [] },
  });
  const restored = await local();
  expect(restored.objects[0]!.surfaces.map(({ id }) => id)).toContain(surface.id);
  expect(await checkpoint()).toMatchObject({ revision: 3, localRevision: restored.revision });
  expect(await entries()).toEqual([]);
  expect(await fake.vault.binOutbox().list()).toEqual([]);
});

it('leaves the entry and the graph unchanged when the server refuses a restore', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  fake.fails = [{ status: 403, error: 'forbidden' }];
  await expect(bin().restore(entry.deletionId)).rejects.toMatchObject({ code: 'forbidden' });
  expect((await entries())[0]).toMatchObject({ state: 'retained', pending: null });
  expect((await local()).objects[0]!.surfaces.map(({ id }) => id)).not.toContain(surface.id);
  expect(await fake.vault.binOutbox().list()).toEqual([]);
});

it('requires other local changes to sync before a hosted restore', async () => {
  const { entry, project } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  await localProjects(fake.vault).save({ ...project!, name: 'Chapel (edited)' });
  await expect(bin().restore(entry.deletionId)).rejects.toMatchObject({ code: 'pending_sync' });
});

it('permanently deletes an accepted entry on the server and then locally', async () => {
  const { entry } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  const target = [{ deletionId: entry.deletionId, version: 1 }];
  fake.fails = ['lost'];
  await expect(bin().purge(target)).rejects.toThrow();
  expect(await entries()).toHaveLength(1);
  await bin().purge(target);
  expect(fake.commands[1]).toMatchObject({ intent: 'purge', head: null });
  expect(fake.commands).toHaveLength(2);
  expect(fake.receiptLookups).toEqual([
    fake.commands[1]!.operationId,
    fake.commands[1]!.operationId,
  ]);
  expect(await entries()).toEqual([]);
});

it('finishes a restore whose response was lost from the stored receipt', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  const synced = (await checkpoint()).localRevision;
  fake.fails = ['lost'];
  await expect(bin().restore(entry.deletionId)).rejects.toThrow();
  expect((await entries())[0]!.pending).toMatchObject({ intent: 'restore', stage: 'dispatched' });
  expect(await bin().dispatch('csrf')).toBe(false);
  expect(fake.commands).toHaveLength(2);
  expect(fake.receiptLookups).toEqual([fake.commands[1]!.operationId]);
  expect(fake.head).toBe(3);
  expect((await local()).objects[0]!.surfaces.map(({ id }) => id)).toContain(surface.id);
  expect(await checkpoint()).toMatchObject({ revision: 3, localRevision: synced + 1 });
  await sync().stagePending();
  await fake.vault.revisions().retry('csrf');
  expect(fake.head).toBe(3);
});

it('refreshes a clean device with an older graph before restoring a hosted item', async () => {
  const before = await hosted();
  const originalHead = fake.savedHead;
  const originalText = (await fake.vault.projects().changed(before.id, 0))!.text;
  const { entry, surface, project } = await trashNorth(before);
  await bin().dispatch('csrf');
  await localProjects(fake.vault).save({ ...project!, name: 'Chapel (newer cloud edit)' });
  await sync().stagePending();
  await fake.vault.revisions().retry('csrf');
  fake.controller.abort();
  await openDevice();
  await fake.vault.revisions().acceptKey(before.id, originalHead, plaintextCode, originalText);
  await bin().restoreRemote(account, project!.id, { deletionId: entry.deletionId, version: 1 });
  expect(await local()).toMatchObject({ name: 'Chapel (newer cloud edit)' });
  expect((await local()).objects[0]!.surfaces).toEqual(expect.arrayContaining([surface]));
  expect(await checkpoint()).toMatchObject({ revision: 4, localRevision: 3 });
  expect(await entries()).toEqual([]);
});

it('rejects a corrupt hosted bundle before opening a project on a new device', async () => {
  const { entry, project } = await trashNorth(await hosted());
  await bin().dispatch('csrf');
  fake.chunks.set(`${entry.deletionId}/0`, { sha256: '', body: btoa('{}') });
  fake.controller.abort();
  await openDevice();
  await expect(
    bin().restoreRemote(account, project!.id, {
      deletionId: entry.deletionId,
      version: 1,
    }),
  ).rejects.toMatchObject({ code: 'incomplete_recovery' });
  expect(await local()).toBeUndefined();
  expect(fake.commands).toHaveLength(1);
});

async function trashSurfaceThenObject(singleSurface = false) {
  const saved = await hosted(
    singleSurface
      ? (value) => {
          value.objects[0]!.surfaces.pop();
          return Promise.resolve();
        }
      : undefined,
  );
  const { entry, surface, project } = await trashNorth(saved);
  await bin().dispatch('csrf');
  const object = project!.objects[0]!;
  const parent = await bin().trash(project!, { kind: 'object', objectId: object.id });
  await bin().dispatch('csrf');
  expect(fake.retained.size).toBe(2);
  return { entry, surface, object, parent: parent.entry, project: project! };
}

it('restores a surface together with its deleted object on another device', async () => {
  const { entry, surface, object, parent, project } = await trashSurfaceThenObject(true);
  fake.controller.abort();
  await openDevice();
  const plan = await bin().restoreRemote(account, project.id, {
    deletionId: entry.deletionId,
    version: 1,
  });
  if ('deferred' in plan) throw new Error('Expected a completed restore');
  expect(plan.group.map(({ deletionId }) => deletionId)).toEqual([
    parent.deletionId,
    entry.deletionId,
  ]);
  expect(fake.commands.at(-1)).toMatchObject({
    intent: 'restore',
    deletionIds: [parent.deletionId, entry.deletionId],
    expectedVersions: { [parent.deletionId]: 1, [entry.deletionId]: 1 },
  });
  const restored = (await local()).objects.find(({ id }) => id === object.id)!;
  expect(restored.surfaces.map(({ id }) => id).sort()).toEqual(
    [...object.surfaces, surface].map(({ id }) => id).sort(),
  );
  expect(fake.retained.size).toBe(0);
  expect(await entries()).toEqual([]);
});

it('restores only the object shell and selected surface, and later restores the split', async () => {
  const { entry, object, parent, project, surface } = await trashSurfaceThenObject();
  const original = fake.retained.get(parent.deletionId)!;
  fake.controller.abort();
  await openDevice();
  await bin().restoreRemote(account, project.id, entry);
  expect((await local()).objects[0]?.surfaces).toEqual([surface]);
  const [split] = await entries();
  expect(split).toMatchObject({
    entity: { kind: 'surface', objectId: object.id, surfaceId: object.surfaces[0]!.id },
    deletedAt: Date.parse(original.deletedAt),
    deletedBy: original.deletedBy,
    recoverUntil: Date.parse(original.recoverUntil),
    version: 1,
    scope: 'hosted',
    provisional: false,
  });
  expect(fake.commands.at(-1)?.splits).toEqual([
    expect.objectContaining({
      ancestorDeletionId: parent.deletionId,
      deletionId: split!.deletionId,
    }),
  ]);
  await bin().restoreRemote(account, project.id, split!);
  expect((await local()).objects[0]?.surfaces).toEqual([surface, ...object.surfaces]);
  expect(await entries()).toEqual([]);
});

async function trashThroughProject(kind: 'surface' | 'object') {
  const graph = await hosted(async (value) => {
    value.objects.push(newObject('Door', 'Panel', account));
    const { estimate, report } = documents(value);
    await fake.vault.estimates().save(value.id, 0, JSON.stringify(estimate));
    await fake.vault.reports().save(value.id, 0, JSON.stringify(report));
  });
  const altar = graph.objects[0]!;
  const { entry, project } =
    kind === 'surface'
      ? await trashNorth(graph)
      : await bin().trash(graph, { kind: 'object', objectId: altar.id });
  await bin().dispatch('csrf');
  await bin().trashHostedProject(project!);
  const whole = fake.commands.at(-1)!.trash!.deletionId;
  return { graph, entry, whole };
}

it('restores a surface through the gated project head and verifies the project recovery bundle', async () => {
  const { graph, entry, whole } = await trashThroughProject('surface');
  const chunk = fake.chunks.get(`${whole}/0`)!;
  fake.chunks.set(`${whole}/0`, { sha256: '', body: btoa('{}') });
  fake.controller.abort();
  await openDevice();
  await expect(bin().restoreRemote(account, graph.id, entry)).rejects.toMatchObject({
    code: 'incomplete_recovery',
  });
  expect(await entries()).toEqual([]);
  expect(await local()).toBeUndefined();
  fake.chunks.set(`${whole}/0`, chunk);
  await bin().restoreRemote(account, graph.id, entry);
  const [altar, door] = graph.objects;
  expect((await local()).objects).toEqual([
    expect.objectContaining({ id: altar!.id, surfaces: [altar!.surfaces[0]] }),
  ]);
  const splits = fake.commands.at(-1)!.splits!;
  expect(splits.map(({ ancestorDeletionId, entityId }) => [ancestorDeletionId, entityId])).toEqual([
    [whole, altar!.surfaces[1]!.id],
    [whole, door!.id],
  ]);
  // A fresh device sees the same two entries and restores one into the cloud shell.
  fake.controller.abort();
  await openDevice();
  const catalog = await hostedRemote(fake.controller.signal).catalog(account);
  expect(catalog.map(({ deletionId }) => deletionId).sort()).toEqual(
    splits.map(({ deletionId }) => deletionId).sort(),
  );
  const surfaceSplit = catalog.find(({ entityKind }) => entityKind === 'surface')!;
  await bin().restoreRemote(account, graph.id, surfaceSplit);
  expect((await local()).objects[0]?.surfaces).toEqual(altar!.surfaces);
  const estimate = JSON.parse((await fake.vault.estimates().changed(graph.id, 0))!.text);
  expect(estimate.draft.phases.map(({ surface }: { surface: string }) => surface)).toEqual([
    altar!.surfaces[1]!.id,
  ]);
});

it.each([false, true])(
  'restores an object through a project batch (project selected: %s)',
  async (explicit) => {
    const { graph, entry, whole } = await trashThroughProject('object');
    const project: BatchItem = {
      projectId: graph.id,
      projectName: graph.name,
      name: graph.name,
      kind: 'project',
      route: 'hosted-project',
      deletionId: whole,
      version: 1,
    };
    const object: BatchItem = {
      ...project,
      name: graph.objects[0]!.name,
      kind: 'object',
      route: 'hosted',
      deletionId: entry.deletionId,
    };
    const [group] = groupBatch(
      'restore',
      explicit ? [project, object] : [object],
      [project, object],
      new Map([[object.deletionId, [project]]]),
    );
    await bin().batch.executor(account, 'restore')(group!);
    expect((await local()).objects.map(({ id }) => id)).toEqual(
      explicit ? [graph.objects[1]!.id, graph.objects[0]!.id] : [graph.objects[0]!.id],
    );
    expect(fake.commands.at(-1)?.splits?.map(({ entityId }) => entityId) ?? []).toEqual(
      explicit ? [] : [graph.objects[1]!.id],
    );
  },
);

it('keeps the whole gated graph when the project is a legacy adapter row', async () => {
  const { graph, entry, whole } = await trashThroughProject('surface');
  const parent = fake.retained.get(whole)!;
  fake.retained.delete(whole);
  fake.retained.set(graph.id, { ...parent, legacy: true });
  fake.controller.abort();
  await openDevice();
  await bin().restoreRemote(account, graph.id, entry);
  expect((await local()).objects.map(({ id }) => id)).toEqual(graph.objects.map(({ id }) => id));
  expect((await local()).objects[0]!.surfaces.map(({ id }) => id).sort()).toEqual(
    graph.objects[0]!.surfaces.map(({ id }) => id).sort(),
  );
  expect(fake.commands.at(-1)?.deletionIds).toContain(graph.id);
  expect(fake.commands.at(-1)?.splits).toBeUndefined();
});

it('uses a split from an earlier batch group when a later selected surface needs it', async () => {
  const graph = await hosted(async (value) => {
    const door = newObject('Door', 'Panel', account);
    door.surfaces.push(newSurface('Frame', account));
    value.objects.push(door);
  });
  const north = await trashNorth(graph);
  await bin().dispatch('csrf');
  const door = graph.objects[1]!;
  const panel = await bin().trash(north.project!, {
    kind: 'surface',
    objectId: door.id,
    surfaceId: door.surfaces[0]!.id,
  });
  await bin().dispatch('csrf');
  await bin().trashHostedProject(panel.project!);
  const whole: BatchItem = {
    projectId: graph.id,
    projectName: graph.name,
    name: graph.name,
    kind: 'project',
    route: 'hosted-project',
    deletionId: fake.commands.at(-1)!.trash!.deletionId,
    version: 1,
  };
  const first: BatchItem = {
    ...whole,
    kind: 'surface',
    name: 'North',
    route: 'hosted',
    deletionId: north.entry.deletionId,
  };
  const second: BatchItem = { ...first, name: 'Panel', deletionId: panel.entry.deletionId };
  const [groupOne] = groupBatch(
    'restore',
    [first],
    [whole, first],
    new Map([[first.deletionId, [whole]]]),
  );
  const [groupTwo] = groupBatch('restore', [second], [second]);
  const execute = bin().batch.executor(account, 'restore');
  await execute(groupOne!);
  const split = fake.commands.at(-1)!.splits!.find(({ entityId }) => entityId === door.id)!;
  await execute(groupTwo!);
  expect(fake.commands.at(-1)!.deletionIds).toContain(split.deletionId);
  expect((await local()).objects.find(({ id }) => id === door.id)?.surfaces).toEqual([
    door.surfaces[0],
  ]);
  expect((await entries()).map(({ entity }) => entity)).toContainEqual({
    kind: 'surface',
    projectId: graph.id,
    objectId: door.id,
    surfaceId: door.surfaces[1]!.id,
  });
});

it('refuses a surface restore when its object is no longer in the Bin', async () => {
  const { entry, parent, project } = await trashSurfaceThenObject();
  await bin().purge([{ deletionId: parent.deletionId, version: 1 }]);
  const sent = fake.commands.length;
  fake.controller.abort();
  await openDevice();
  await expect(
    bin().restoreRemote(account, project.id, { deletionId: entry.deletionId, version: 1 }),
  ).rejects.toMatchObject({ code: 'missing_parent' });
  expect(fake.commands).toHaveLength(sent);
  expect(await entries()).toEqual([]);
});
