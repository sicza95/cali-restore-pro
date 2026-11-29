import { expect, it } from 'vitest';
import { localProjects } from '../projects';
import { readHostedCatalog } from './hosted-catalog';
import { isBinError } from './errors';
import {
  bin,
  checkpoint,
  deadline,
  epoch,
  fake,
  hosted,
  local,
  useHostedFixture,
} from './hosted-bin-fixture';

useHostedFixture();

it('moves a synchronised hosted project to the server Bin with a sealed bundle and name', async () => {
  const project = await hosted();
  expect(await bin().trashHostedProject(project)).toBe(deadline);
  expect(fake.commands[0]?.trash).not.toHaveProperty('exclusiveAssets');

  expect(fake.commands).toHaveLength(1);
  const [command] = fake.commands;
  expect(command).toMatchObject({
    intent: 'trash',
    head: null,
    trash: {
      entityKind: 'project',
      entityId: project.id,
      objectId: null,
      coverageMissing: [],
    },
  });
  expect(fake.staged).toHaveLength(command!.trash!.chunkCount);
  // Server first: nothing changes in this vault, and the copy stays until restore or purge.
  expect(await bin().list()).toEqual([]);
  expect((await local()).id).toBe(project.id);

  fake.projectId = project.id;
  const [row] = await readHostedCatalog(epoch, fake.vault, new AbortController().signal);
  expect(row?.display).toEqual({ name: 'Chapel', path: [] });
});

it('refuses when this device holds edits the hosted copy does not have', async () => {
  const project = await hosted();
  const edited = await localProjects(fake.vault).save({ ...project, name: 'Chapel (edited)' });
  const failure = await bin()
    .trashHostedProject(edited)
    .catch((error: unknown) => error);
  expect(isBinError(failure) && failure.code).toBe('pending_sync');
  expect(fake.commands).toEqual([]);
  expect(fake.staged).toEqual([]);
});

it('refuses when another device moved the hosted head past this copy', async () => {
  const project = await hosted();
  fake.head += 1;
  fake.savedHead = { ...fake.savedHead, revision: fake.head };
  const failure = await bin()
    .trashHostedProject(project)
    .catch((error: unknown) => error);
  expect(isBinError(failure) && failure.code).toBe('pending_sync');
  expect(fake.commands).toEqual([]);
});

it('restores a whole hosted project on the server without a graph head', async () => {
  const project = await hosted();
  await bin().trashHostedProject(project);
  const deletionId = fake.commands[0]!.trash!.deletionId;
  await bin().restoreProject(project.id, { deletionId, version: 1 });
  expect(fake.commands[1]).toMatchObject({
    intent: 'restore',
    deletionIds: [deletionId],
    expectedVersions: { [deletionId]: 1 },
    head: null,
    trash: null,
  });
  expect(fake.retained.size).toBe(0);
  expect((await local()).id).toBe(project.id);
});

it('forgets the hidden device copy and its sync state after a whole-project purge', async () => {
  const project = await hosted();
  await bin().trashHostedProject(project);
  const deletionId = fake.commands[0]!.trash!.deletionId;
  expect(await checkpoint()).toBeDefined();
  await bin().purgeRemote(project.id, { deletionId, version: 1 }, true);
  expect(fake.commands[1]).toMatchObject({ intent: 'purge', deletionIds: [deletionId] });
  expect(await localProjects(fake.vault).list()).toEqual([]);
  expect(await fake.vault.revisions().checkpoints()).toEqual([]);
});
