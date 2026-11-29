import { expect, it, vi } from 'vitest';
import { captureCheckpoint, restoreCheckpoint } from './assessment-checkpoints';
import { assertDrawing, commitDrawing } from './drawing-state';
import { checkpointCoverage } from './planar-drawing';
import type { DrawingLayer } from './planar-drawing';
import { assertPlanarState, newPlanarSurface } from './planar-state';
import { folderSubtotals, measurePlanar } from './planar-measurement';
import { rect } from './planar-transform';
import { localProjects, newProject, readProject, validateProject } from './projects';
import {
  drawingHistory,
  emptyJournal,
  journalHead,
  journalText,
  openJournal,
  stepAssessment,
} from './surface-journal';
import { migrateProjectWorkPhases } from './work-phases';
import type { LocalVault } from '../vault/vault';

const source = {
  id: '00000000-0000-4000-8000-000000000004',
  width: 100,
  height: 100,
  embeddedPreview: false,
};
const row = (id: number, kind: DrawingLayer['kind'], parent = 0): DrawingLayer => ({
  id,
  kind,
  parent,
  name: String(id),
  visible: true,
  locked: false,
  expanded: true,
  opacity: 50,
  color: '#ffa321',
  fill: 'hatch',
  outline: true,
  marks: [],
});

function fixture() {
  const project = newProject('Chapel', 'Wall', 'Plaster', 'EUR');
  const surface = project.objects[0]!.surfaces[0]!;
  const drawing = [
    { ...row(1, 'master'), base: [rect([0, 0, 90, 100])] },
    { ...row(2, 'folder'), key: 'folder' },
    row(3, 'folder', 2),
    { ...row(4, 'damage', 3), key: 'crack', base: [rect([0, 0, 40, 100])] },
    { ...row(5, 'damage', 2), base: [rect([20, 0, 20, 100])] },
    { ...row(6, 'phase', 3), key: 'clean', name: 'Cleaning', base: [rect([25, 0, 50, 100])] },
    { ...row(7, 'phase', 2), name: 'Cleaning', base: [rect([50, 0, 50, 100])] },
  ];
  const base = newPlanarSurface(source);
  base.frame.input.crop = [10, 0, 90, 100];
  const assessment = commitDrawing(base, drawing);
  const checkpoint = captureCheckpoint('Original', assessment);
  surface.images = [{ id: source.id, role: 'mapping' }];
  surface.assessments = [assessment];
  surface.checkpoints = [checkpoint];
  return { project, surface, drawing, assessment, checkpoint };
}

it('migrates legacy masks, drawings and checkpoints at the project read boundary', () => {
  const { project, surface, assessment, checkpoint } = fixture();
  const original = JSON.stringify(project);
  expect(validateProject(project, project.id)).toBe(project);
  const next = readProject(project, project.id);
  const saved = next.objects[0]!.surfaces[0]!;
  const state = saved.assessments![0]!;
  const [one, two] = next.workPhases!;
  expect(one!.id).not.toBe(two!.id);
  expect(one!.name).toBe(two!.name);
  expect(saved.id).toBe(surface.id);
  expect(state.layers[0]).toEqual({ ...assessment.layers[0], purpose: 'condition' });
  expect(state.drawing![5]).toEqual({
    ...assessment.drawing![5],
    purpose: 'treatment',
    workPhase: one!.id,
  });
  expect(state.layers[2]).toEqual({
    ...assessment.layers[2],
    purpose: 'treatment',
    workPhase: one!.id,
  });
  expect(saved.checkpoints![0]).toEqual({ ...checkpoint, assessment: state });
  expect(restoreCheckpoint(state, saved.checkpoints![0]!).layers).toEqual(state.layers);
  expect(readProject(next, next.id)).toBe(next);
  expect(JSON.stringify(project)).toBe(original);
});

it('keeps old geometry roles and computes nested, clipped folder unions per purpose', () => {
  const { project, assessment } = fixture();
  const state = readProject(project, project.id).objects[0]!.surfaces[0]!.assessments![0]!;
  const subtotal = (id: string, condition: number, treatment: number) => ({
    id,
    condition: expect.objectContaining({ pixels2: condition }),
    treatment: expect.objectContaining({ pixels2: treatment }),
  });
  expect(folderSubtotals(state)).toEqual([
    subtotal('folder', 3000, 6500),
    subtotal('3', 3000, 5000),
  ]);
  expect(measurePlanar(state, 1)).toEqual(measurePlanar(assessment, 1));
  expect(measurePlanar(state, 1).damage.pixels2).toBe(3000);
  expect(checkpointCoverage(state)).toEqual(checkpointCoverage(assessment));
});

it('uses an explicit shared work phase and validates layer roles and versioned presets', () => {
  const { project, surface, assessment, drawing } = fixture();
  const phase = { id: 'cleaning', name: 'Cleaning', preset: { id: 'standard', version: 2 } };
  project.workPhases = [phase];
  surface.checkpoints = [];
  const explicit = (layer: DrawingLayer) => ({
    ...layer,
    purpose: 'treatment' as const,
    workPhase: phase.id,
  });
  surface.assessments = [
    commitDrawing(assessment, [
      ...drawing.slice(0, 5),
      explicit(drawing[5]!),
      explicit(drawing[6]!),
    ]),
  ];
  expect(readProject(project, project.id).workPhases).toEqual([phase]);
  expect(() => validateProject({ ...project, workPhases: [phase, phase] }, project.id)).toThrow(
    'Invalid project work phase',
  );
  expect(() => assertDrawing([explicit(drawing[0]!)])).toThrow('Invalid drawing layer');
  const layer = assessment.layers[0]!;
  expect(() =>
    assertPlanarState({ ...assessment, layers: [{ ...layer, purpose: 'treatment' }] }),
  ).toThrow('Invalid mask layer role');
});

it('reopens legacy undo entries and saves migrated assessments and journal heads atomically', async () => {
  const { project, surface, assessment, drawing } = fixture();
  const entry = drawingHistory(drawing.slice(0, -1), drawing, undefined, 'layerChange');
  const journal = { ...emptyJournal(), head: await journalHead(assessment), past: [entry] };
  const normalized = migrateProjectWorkPhases(project).objects[0]!.surfaces[0]!.assessments![0]!;
  const opened = await openJournal(journalText(journal), normalized, surface.id);
  expect(opened.past[0]).toMatchObject({
    drawing: {
      after: { rows: [{ purpose: 'treatment', workPhase: normalized.layers[3]!.workPhase }] },
    },
  });
  expect(stepAssessment(normalized, normalized.drawing!, opened.past[0]!, false).layers).toEqual(
    normalized.layers.slice(0, -1),
  );
  expect(await openJournal(journalText(opened), normalized, surface.id)).toEqual(opened);

  const save = vi.fn<ReturnType<LocalVault['projects']>['save']>(async () => 1);
  const vault = { projects: () => ({ save }) } as unknown as LocalVault;
  const write = {
    ref: { project: project.id, surface: surface.id, source: source.id },
    expected: 1,
    text: journalText(journal),
  };
  await localProjects(vault).save(project, undefined, write);
  const [, , text, , written] = save.mock.calls[0]!;
  const saved = readProject(JSON.parse(text), project.id);
  const state = saved.objects[0]!.surfaces[0]!.assessments![0]!;
  expect(saved.workPhases).toHaveLength(2);
  expect(written).toMatchObject({ ...write, text: expect.any(String) });
  expect(await openJournal((written as typeof write).text, state, surface.id)).toEqual(opened);
});
