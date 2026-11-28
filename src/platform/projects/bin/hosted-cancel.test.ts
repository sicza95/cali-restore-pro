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
} from './hosted-bin-fixture';

useHostedFixture();

const outbox = () => fake.vault.binOutbox().list();
const surfaceIds = async () => (await local()).objects[0]!.surfaces.map(({ id }) => id);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('reconciles an accepted deletion before sending one inverse restore', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  fake.fails = ['lost'];
  expect(await bin().dispatch('csrf')).toBe(true);

  expect(await bin().restore(entry.deletionId)).toMatchObject({ deferred: true });
  expect((await entries())[0]?.pending).toMatchObject({
    stage: 'dispatched',
    cancelRequested: true,
  });
  expect(await surfaceIds()).not.toContain(surface.id);
  await bin().dispatch('csrf');

  const [trash, restore] = fake.commands;
  expect(fake.commands).toHaveLength(2);
  expect(fake.receiptLookups).toEqual([trash!.operationId]);
  expect(restore).toMatchObject({
    intent: 'restore',
    deletionIds: [entry.deletionId],
    expectedVersions: { [entry.deletionId]: 1 },
    head: { expected: 2 },
  });
  expect(restore!.operationId).not.toBe(trash!.operationId);
  expect(await surfaceIds()).toContain(surface.id);
  expect(await entries()).toEqual([]);
  expect(await outbox()).toEqual([]);
});

it('cancels locally when the dispatched deletion has no receipt', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  fake.fails = ['unsent'];
  expect(await bin().dispatch('csrf')).toBe(true);
  const [row] = await outbox();
  expect(row?.stage).toBe('dispatched');
  await bin().restore(entry.deletionId);
  await bin().dispatch('csrf');

  expect(fake.receiptLookups).toEqual([row!.operationId]);
  expect(fake.commands).toEqual([]);
  expect(await surfaceIds()).toContain(surface.id);
  expect(await entries()).toEqual([]);
  expect(await outbox()).toEqual([]);
});

it('keeps a readable hosted entry when the inverse restore is refused', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  const original = await fake.vault.bin().payload(entry.deletionId);
  fake.fails = ['lost', { status: 403, error: 'forbidden' }];
  await bin().dispatch('csrf');
  await bin().restore(entry.deletionId);
  await bin().dispatch('csrf');

  expect(fake.commands.map(({ intent }) => intent)).toEqual(['trash', 'restore']);
  expect((await entries())[0]).toMatchObject({
    scope: 'hosted',
    provisional: false,
    pending: null,
    restoreFailure: 'forbidden',
  });
  const payload = await fake.vault.bin().payload(entry.deletionId);
  expect(payload.manifest).toEqual(original.manifest);
  expect(payload.chunks).toEqual(original.chunks);
  expect(await surfaceIds()).not.toContain(surface.id);
  expect(await outbox()).toEqual([]);
});

it('syncs later local edits before sealing the queued inverse', async () => {
  const { entry, project, surface } = await trashNorth(await hosted());
  fake.fails = ['lost'];
  await bin().dispatch('csrf');
  await bin().restore(entry.deletionId);
  const edited = await localProjects(fake.vault).save({ ...project!, name: 'Revised chapel' });
  await bin().dispatch('csrf');

  expect(fake.commands).toHaveLength(1);
  expect(await outbox()).toMatchObject([{ intent: 'restore', stage: 'queued' }]);
  expect((await entries())[0]?.pending).toMatchObject({ intent: 'restore', stage: 'queued' });
  expect(await sync().stagePending()).toEqual([]);
  expect(await fake.vault.revisions().drafts()).toMatchObject([{ project: edited.id }]);
  await fake.vault.revisions().retry('csrf');
  expect(await checkpoint()).toMatchObject({ revision: 3, localRevision: edited.revision });
  await bin().dispatch('csrf');

  expect(fake.commands[1]).toMatchObject({ intent: 'restore', head: { expected: 3 } });
  expect(await local()).toMatchObject({ name: edited.name });
  expect(await surfaceIds()).toContain(surface.id);
  expect(await outbox()).toEqual([]);
});

it('reconciles a lost inverse response by receipt without executing the command again', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  fake.fails = ['lost', 'lost'];
  await bin().dispatch('csrf');
  await bin().restore(entry.deletionId);
  expect(await bin().dispatch('csrf')).toBe(true);
  expect(await outbox()).toMatchObject([{ intent: 'restore', stage: 'dispatched' }]);
  expect(await surfaceIds()).not.toContain(surface.id);
  await bin().dispatch('csrf');

  expect(fake.receiptLookups).toEqual(fake.commands.map(({ operationId }) => operationId));
  expect(fake.commands.map(({ intent }) => intent)).toEqual(['trash', 'restore']);
  expect(await surfaceIds()).toContain(surface.id);
  expect(await entries()).toEqual([]);
  expect(await outbox()).toEqual([]);
});

it('picks up a restore request saved while the trash response is in flight', async () => {
  const { entry, surface } = await trashNorth(await hosted());
  const request = fetch;
  const committed = deferred();
  const deliver = deferred();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await request(input, init);
    if (init?.method === 'POST' && fake.commands.length === 1) {
      committed.resolve();
      await deliver.promise;
    }
    return response;
  });

  const dispatching = bin().dispatch('csrf');
  try {
    await committed.promise;
    expect(await bin().restore(entry.deletionId)).toEqual({ deferred: true });
  } finally {
    deliver.resolve();
  }
  await dispatching;
  expect(fake.commands.map(({ intent }) => intent)).toEqual(['trash', 'restore']);
  expect(await surfaceIds()).toContain(surface.id);
  expect(await outbox()).toEqual([]);
});
