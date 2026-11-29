import { expect, it } from 'vitest';
import { binEntryTable, binFenceTable, binPayloadTable, binPinTable } from '../../vault/store';
import { emptyJournal, journalText } from '../surface-journal';
import type { SavedProjectV2 } from '../types';
import { groupBatch, type BatchItem } from './batch';
import { context, documents } from './bin-fixtures';
import {
  account,
  advanceClock,
  bin,
  hasFile,
  now,
  own,
  projects,
  raw,
  seeded,
  shared,
  useLocalBinFixture,
  vault,
} from './local-bin-fixture';
import { decodedEntry, prepareRestore } from './restore-prep';

useLocalBinFixture();
async function trashThroughProject(project: SavedProjectV2) {
  const [object] = project.objects;
  const [north] = object!.surfaces;
  const child = await bin().trash(project, {
    kind: 'surface',
    objectId: object!.id,
    surfaceId: north!.id,
  });
  advanceClock(1_000);
  const whole = await bin().trash(child.project!, { kind: 'project' });
  advanceClock(2_000);
  return { child, whole };
}

it.each([false, true])('restores a local child batch (project selected: %s)', async (explicit) => {
  const original = await seeded();
  const { child, whole } = await trashThroughProject(original);
  const selected: BatchItem = {
    ...child.entry,
    projectId: original.id,
    projectName: original.name,
    name: 'North',
    kind: 'surface',
    route: 'device',
  };
  const parent: BatchItem = {
    ...selected,
    ...whole.entry,
    name: original.name,
    kind: 'project',
  };
  const [group] = groupBatch(
    'restore',
    explicit ? [parent, selected] : [selected],
    [parent, selected],
    new Map([[selected.deletionId, [parent]]]),
  );
  await bin().batch.executor(account, 'restore')(group!);
  expect((await projects())[0]!.objects.map(({ surfaces }) => surfaces.length)).toEqual(
    explicit ? [2, 1] : [1],
  );
  expect(await bin().list()).toHaveLength(explicit ? 0 : 2);
});

it('moves project capsule siblings, draft rows and journals to Bin and merges them on later restores', async () => {
  const project = await seeded();
  const [altar, door] = project.objects;
  const [north, south] = altar!.surfaces;
  const [panel] = door!.surfaces;
  const { estimate, report } = documents(project);
  await vault.estimates().save(project.id, 0, JSON.stringify(estimate));
  await vault.reports().save(project.id, 0, JSON.stringify(report));
  const refs = [north!, south!, panel!].map(({ id: surface, images }) => ({
    project: project.id,
    surface,
    source: images[0]!.id,
  }));
  const text = journalText({ ...emptyJournal(), head: 'saved-assessment' });
  for (const ref of refs)
    await vault.projects().saveJournal({ ref, expected: 0, text }, project.revision);
  const { child, whole } = await trashThroughProject(project);

  const restored = await bin().restore(child.entry.deletionId);
  if ('deferred' in restored) throw new Error('Expected a completed restore');
  const [live] = await projects();
  expect(live!.objects).toEqual([expect.objectContaining({ id: altar!.id, surfaces: [north] })]);
  expect(live!.revision).toBe(child.project!.revision + 1);
  const listed = await bin().list();
  expect(listed.map(({ display }) => display)).toEqual(
    expect.arrayContaining([
      { name: 'South', path: ['Chapel', 'Altar'] },
      { name: 'Door', path: ['Chapel'] },
    ]),
  );
  expect(listed).toHaveLength(2);
  const surface = listed.find(({ entry }) => entry.entity.kind === 'surface')!.entry;
  const object = listed.find(({ entry }) => entry.entity.kind === 'object')!.entry;
  for (const entry of [surface, object]) {
    expect(entry).toMatchObject({
      deletedAt: whole.entry.deletedAt,
      deletedBy: whole.entry.deletedBy,
      recoverUntil: whole.entry.recoverUntil,
      sourceRevision: whole.entry.sourceRevision,
      scope: 'local',
      version: 1,
      state: 'retained',
      operationId: restored.operation.operationId,
      pending: null,
      provisional: false,
    });
  }
  const splitSurface = await decodedEntry(vault.bin(), surface.deletionId);
  expect(splitSurface.manifest.assets).toEqual([own]);
  expect(splitSurface.body.journals).toEqual([
    { surface: south!.id, source: own, revision: 1, text },
  ]);
  expect(splitSurface.body.documents).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'estimate',
        scope: 'subtree',
        rows: {
          phases: [estimate.draft.phases[1]],
          extras: [],
          objects: [{ id: altar!.id, name: altar!.name, surfaces: [south!.id] }],
        },
      }),
      expect.objectContaining({
        kind: 'report',
        scope: 'subtree',
        rows: {
          surfaces: { [south!.id]: report.settings.surfaces[south!.id] },
          excluded: [south!.id],
        },
      }),
    ]),
  );
  const splitObject = await decodedEntry(vault.bin(), object.deletionId);
  expect(splitObject.manifest.assets).toEqual([shared]);
  expect(splitObject.body.journals.map(({ surface }) => surface)).toEqual([panel!.id]);
  expect(await raw(binPinTable, (store) => store.get([account, shared, object.deletionId]))).toBe(
    object.deletionId,
  );
  expect(
    await raw(binPinTable, (store) => store.get([account, shared, whole.entry.deletionId])),
  ).toBeUndefined();

  const drafts = async () => ({
    estimate: JSON.parse((await vault.estimates().changed(project.id, 0))!.text) as typeof estimate,
    report: JSON.parse((await vault.reports().changed(project.id, 0))!.text) as typeof report,
  });
  const current = await drafts();
  expect(current.estimate.draft).toMatchObject({
    assumptions: estimate.draft.assumptions,
    phases: [estimate.draft.phases[0]],
    extras: [estimate.draft.extras[0]],
    selected: [altar!.id],
    objects: [{ id: altar!.id, surfaces: [north!.id] }],
  });
  expect(current.report.settings).toMatchObject({
    notes: report.settings.notes,
    excluded: [north!.id],
  });
  expect(Object.keys(current.report.settings.surfaces)).toEqual([north!.id]);
  expect(await vault.projects().readJournal(refs[0]!)).toMatchObject({ text });
  expect(await vault.projects().readJournal(refs[1]!)).toBeUndefined();
  expect(await vault.projects().readJournal(refs[2]!)).toBeUndefined();

  current.estimate.draft.assumptions = 'Newer notes';
  await vault.estimates().save(project.id, 2, JSON.stringify(current.estimate));
  await bin().restore(surface.deletionId);
  await bin().restore(object.deletionId);
  expect((await projects())[0]!.objects.map(({ surfaces }) => surfaces)).toEqual([
    [north, south],
    [panel],
  ]);
  const merged = await drafts();
  expect(merged.estimate.draft).toMatchObject({
    assumptions: 'Newer notes',
    phases: estimate.draft.phases,
    extras: estimate.draft.extras,
    objects: estimate.draft.objects,
  });
  expect(merged.report.settings.surfaces).toEqual(report.settings.surfaces);
  expect(new Set(merged.report.settings.excluded)).toEqual(new Set(report.settings.excluded));
  for (const ref of refs) expect(await vault.projects().readJournal(ref)).toMatchObject({ text });
  expect(await bin().list()).toEqual([]);
});

it('purges the project with remaining splits after trashing the restored shell', async () => {
  const project = await seeded();
  const { child } = await trashThroughProject(project);
  await bin().restore(child.entry.deletionId);
  const { entry } = await bin().trash((await projects())[0]!, { kind: 'project' });
  const outcome = await bin().purge([{ deletionId: entry.deletionId, version: 1 }]);
  expect(outcome.counts).toEqual({ selected: 1, cascaded: 2, total: 3 });
  expect(await bin().list()).toEqual([]);
  expect(await hasFile(shared)).toBe(false);
  expect(await hasFile(own)).toBe(false);
});

it('rolls back the graph, documents, fences and all new splits if a split ID conflicts', async () => {
  const project = await seeded();
  const { estimate } = documents(project);
  await vault.estimates().save(project.id, 0, JSON.stringify(estimate));
  const { child } = await trashThroughProject(project);
  const store = vault.bin();
  const operationId = crypto.randomUUID();
  const prep = await prepareRestore(
    store,
    null,
    child.entry.deletionId,
    {},
    () => context({ operationId }),
    now,
    vault,
  );
  const [fresh, conflict] = prep.change.splits;
  await store.retain(conflict!);
  const before = await store.list();
  const pins = await raw(binPinTable, (table) => table.getAllKeys());
  const payloads = await raw(binPayloadTable, (table) => table.getAllKeys());

  await expect(store.finish(prep.change)).rejects.toMatchObject({ name: 'ConstraintError' });
  expect(await projects()).toEqual([]);
  expect(await store.list()).toEqual(before);
  expect(
    await raw(binEntryTable, (table) => table.get([account, fresh!.row.entry.deletionId])),
  ).toBeUndefined();
  expect(await raw(binFenceTable, (table) => table.count())).toBe(0);
  expect(await raw(binPinTable, (table) => table.getAllKeys())).toEqual(pins);
  expect(await raw(binPayloadTable, (table) => table.getAllKeys())).toEqual(payloads);
  expect(await vault.estimates().changed(project.id, 0)).toEqual({
    revision: 1,
    text: JSON.stringify(estimate),
  });
});

it('splits an object capsule using its captured subtree rows', async () => {
  const project = await seeded();
  const [object] = project.objects;
  const [north, south] = object!.surfaces;
  const { estimate, report } = documents(project);
  await vault.estimates().save(project.id, 0, JSON.stringify(estimate));
  await vault.reports().save(project.id, 0, JSON.stringify(report));
  const child = await bin().trash(project, {
    kind: 'surface',
    objectId: object!.id,
    surfaceId: north!.id,
  });
  const parent = await bin().trash(child.project!, { kind: 'object', objectId: object!.id });
  await bin().restore(child.entry.deletionId);
  const [split] = await bin().list();
  expect(split).toMatchObject({
    entry: {
      entity: { kind: 'surface', surfaceId: south!.id },
      recoverUntil: parent.entry.recoverUntil,
    },
    display: { name: 'South', path: ['Chapel', 'Altar'] },
  });
  const { body } = await decodedEntry(vault.bin(), split!.entry.deletionId);
  expect(body.documents).toEqual([
    {
      kind: 'estimate',
      revision: 1,
      scope: 'subtree',
      rows: {
        phases: [estimate.draft.phases[1]],
        extras: [],
        objects: [{ id: object!.id, name: object!.name, surfaces: [south!.id] }],
      },
    },
    {
      kind: 'report',
      revision: 1,
      scope: 'subtree',
      rows: {
        surfaces: { [south!.id]: report.settings.surfaces[south!.id] },
        excluded: [south!.id],
      },
    },
  ]);
  const restored = (await projects())[0]!;
  expect(restored.objects.find(({ id }) => id === object!.id)?.surfaces).toEqual([north]);
});
