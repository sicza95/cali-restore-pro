import { expect, it } from 'vitest';
import { localProjects, newProject } from '../projects';
import {
  account,
  bin,
  entries,
  fake,
  hosted,
  sync,
  trashNorth,
  useHostedFixture,
} from './hosted-bin-fixture';
import { reconcilePurgedProjects } from './purged-projects';

useHostedFixture();

const projects = async () => (await localProjects(fake.vault).list()).map(({ id }) => id);

it('forgets a copy another device purged, with its cached Bin entries and sync state', async () => {
  const project = await hosted();
  await trashNorth(project);
  await bin().dispatch('csrf');
  expect(await entries()).not.toEqual([]);

  // Not purged yet: nothing changes.
  expect((await reconcilePurgedProjects(fake.vault)).forgotten.size).toBe(0);
  expect(await projects()).toEqual([project.id]);

  fake.purged.add(project.id);
  const result = await reconcilePurgedProjects(fake.vault);
  expect([...result.forgotten]).toEqual([project.id]);
  expect(result.kept.size).toBe(0);
  expect(await projects()).toEqual([]);
  expect(await entries()).toEqual([]);
  expect(await fake.vault.revisions().checkpoints()).toEqual([]);
  // Forgotten copies are no longer asked about.
  await reconcilePurgedProjects(fake.vault);
  expect(fake.lookups.at(-1)).toEqual([project.id]);
});

it('asks only about hosted copies and keeps a purged copy with staged writes', async () => {
  const project = await hosted();
  const own = await localProjects(fake.vault).save(
    newProject('Sketch', null, null, 'EUR', undefined, account),
  );
  await localProjects(fake.vault).save({ ...project, name: 'Chapel (offline edit)' });
  await sync().stagePending();
  fake.purged.add(project.id);
  fake.purged.add(own.id);

  const result = await reconcilePurgedProjects(fake.vault);
  expect(fake.lookups).toEqual([[project.id]]);
  expect(result.forgotten.size).toBe(0);
  expect([...result.kept]).toEqual([project.id]);
  expect((await projects()).sort()).toEqual([project.id, own.id].sort());
});

it('keeps pending Bin recovery data when another device purged the whole project', async () => {
  const project = await hosted();
  const { entry } = await trashNorth(project);
  fake.purged.add(project.id);
  expect([...(await reconcilePurgedProjects(fake.vault)).kept]).toEqual([project.id]);
  expect(await projects()).toEqual([project.id]);
  expect(await entries()).toEqual([expect.objectContaining({ deletionId: entry.deletionId })]);
  expect((await fake.vault.bin().payload(entry.deletionId)).chunks.length).toBeGreaterThan(0);
});
