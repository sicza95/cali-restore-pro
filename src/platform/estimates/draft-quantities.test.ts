import { expect, it, vi } from 'vitest';
import { calibrate, newPlanarSurface, preparePhoto } from '../projects/planar-state';
import { newObject, newProject, newSurface } from '../projects/projects';
import { rect } from '../projects/planar-transform';
import { migrateProjectWorkPhases } from '../projects/work-phases';
import type { PlanarSurface } from '../projects/planar-types';
import type { LocalVault } from '../vault/vault';
import { deriveDraftQuantityLines } from './draft-quantities';
import { estimateRepository } from './persistence';
import { snapshot, summary } from './snapshots';
import { parseEstimateScope } from './scopes';
import { workPhaseLines } from './work-phase-lines';
import { calculate } from './calculate';
import { treatmentArea } from './treatment-area';
import { coversEstimate } from '../reports/estimate';
import type { EstimateInput, Phase } from './types';

function assessment(id: string): PlanarSurface {
  return {
    ...calibrate(newPlanarSurface({ id, width: 100, height: 100, embeddedPreview: false }), {
      method: 'dimensions',
      unit: 'm',
      width: 1,
      height: 1,
    }),
    layers: [
      { id: 'clean', kind: 'phase', mask: [rect([0, 0, 50, 100])] },
      { id: 'seal', kind: 'phase', mask: [rect([25, 0, 50, 100])] },
      { id: 'crack', kind: 'damage', mask: [rect([0, 0, 100, 100])] },
    ],
  };
}

function fixture() {
  const project = newProject('Chapel', 'Wall', 'Plaster', 'EUR');
  const object = project.objects[0]!;
  const surface = object.surfaces[0]!;
  surface.assessments = [assessment('front'), assessment('side')];
  surface.images = [
    { id: 'front', role: 'mapping' },
    { id: 'side', role: 'mapping' },
  ];
  surface.checkpoints = [
    { id: 'old', version: 1, name: 'Old', createdAt: 0, assessment: assessment('front') },
  ];
  const phase = (id: string, overrides: Partial<Phase> = {}): Phase => ({
    id,
    name: id,
    archived: false,
    surface: surface.id,
    scope: 'clean',
    measurement: 'missing',
    mode: 'time',
    time: '10',
    productivity: {},
    multiplier: '1',
    price: 'hourly',
    rate: { hourly: '45' },
    material: '1',
    units: 'm²',
    ...overrides,
  });
  const draft: EstimateInput = {
    schema: 1,
    project: project.id,
    revision: project.revision,
    currency: 'EUR',
    priceCurrency: 'EUR',
    objects: [{ id: object.id, name: object.name, surfaces: [surface.id] }],
    selected: [object.id],
    phases: [
      phase('exact', { scopeSource: 'side' }),
      phase('ambiguous'),
      phase('wrong-source', { scopeSource: 'missing' }),
      phase('condition', { scope: 'crack' }),
      phase('manual', { scope: '' }),
      phase('historical', { assessment: 'old', scopeSource: 'front' }),
      phase('lost-checkpoint', { assessment: 'removed' }),
    ],
    extras: [],
    adjustments: [],
    tax: { enabled: false, rate: '0' },
    assumptions: '',
  };
  return { project, surface, draft, phase };
}

it('derives one independently measured line per treatment and resolves exact legacy links', () => {
  const { project, surface, draft } = fixture();
  draft.phases.push({ ...draft.phases[0]!, id: 'second-price', archived: true });
  surface.assessments![1]!.layers.splice(1, 1);
  draft.phases.push({ ...draft.phases[0]!, id: 'implicit', scope: 'seal', scopeSource: undefined });
  const lines = deriveDraftQuantityLines(project, draft);
  const treatments = lines.filter((line) => line.kind === 'treatment');
  const legacy = lines.filter((line) => line.kind === 'legacy');
  expect(treatments).toHaveLength(3);
  expect(new Set(treatments.map(({ id }) => id)).size).toBe(3);
  expect(treatments.map(({ workPhase }) => workPhase)).toEqual(
    expect.arrayContaining(migrateProjectWorkPhases(project).workPhases!.map(({ id }) => id)),
  );
  expect(treatments.every(({ quantity }) => quantity.area === '0.500000000000000000')).toBe(true);
  expect(treatments.map(({ id, phases }) => [JSON.parse(id), phases.map(({ id }) => id)])).toEqual([
    [[surface.id, 'front', 'clean'], []],
    [[surface.id, 'front', 'seal'], ['implicit']],
    [
      [surface.id, 'side', 'clean'],
      ['exact', 'second-price'],
    ],
  ]);
  expect(legacy.map(({ id, reason, review }) => [id, reason, review])).toEqual([
    ['ambiguous', 'unresolved', 'ambiguous'],
    ['wrong-source', 'unresolved', 'missing'],
    ['condition', 'unresolved', 'missing'],
    ['manual', 'manual', undefined],
    ['historical', 'historical', undefined],
    ['lost-checkpoint', 'historical', 'missing'],
  ]);
  expect(legacy[4]!.phase).toBe(draft.phases[5]);
  expect(deriveDraftQuantityLines(migrateProjectWorkPhases(project), draft)).toEqual(lines);
});

it('keeps stable keys and explicit shared phase identity when calibration is lost', () => {
  const { project, surface } = fixture();
  const original = surface.assessments![0]!;
  const updated = preparePhoto(original, original.source, {
    ...original.frame.input,
    crop: [0, 0, 40, 100],
  });
  updated.layers = updated.layers.map((layer) =>
    layer.kind === 'phase' ? { ...layer, purpose: 'treatment', workPhase: 'shared' } : layer,
  );
  surface.assessments![0] = updated;
  project.workPhases = [{ id: 'shared', name: 'Consolidation' }];
  const [first, second] = deriveDraftQuantityLines(project);
  expect(first).toMatchObject({
    id: JSON.stringify([surface.id, 'front', 'clean']),
    workPhase: 'shared',
    name: 'Consolidation',
    quantity: { validity: 'missing', area: null, calibration: null },
  });
  expect(second).toMatchObject({ workPhase: 'shared' });
});

it('projects quantity lines from persisted draft pricing without rewriting issued snapshots', async () => {
  const { project, draft, phase } = fixture();
  const issued = snapshot({ ...draft, phases: [phase('issued', { scope: '' })] }, 1, true);
  const raw = JSON.stringify({ schema: 1, draft, snapshots: [issued] });
  const store = { changed: vi.fn(async () => ({ revision: 1, text: raw })), save: vi.fn() };
  const repository = estimateRepository({ estimates: () => store } as unknown as LocalVault);
  expect(await repository.loadDraftQuantities(project)).toEqual(
    deriveDraftQuantityLines(project, draft),
  );
  expect(JSON.stringify((await repository.load(project.id))!.document.snapshots)).toBe(
    JSON.stringify([issued]),
  );
  expect(store.save).not.toHaveBeenCalled();
});

it('rolls up overlapping treatments across surfaces by phase id and bills each phase once', () => {
  const { project, surface, draft, phase } = fixture();
  const object = newObject('Annex');
  const side = newSurface('Annex wall');
  object.surfaces = [side];
  project.objects.push(object);
  const frontState = assessment('front');
  const sideState = assessment('side');
  frontState.layers[0]!.purpose = 'treatment';
  frontState.layers[1]!.purpose = 'treatment';
  sideState.layers[0]!.purpose = 'treatment';
  frontState.layers[0]!.workPhase = 'shared';
  frontState.layers[1]!.workPhase = 'separate';
  sideState.layers[0]!.workPhase = 'shared';
  sideState.layers.splice(1, 1);
  surface.assessments = [frontState];
  side.assessments = [sideState];
  project.workPhases = [
    { id: 'shared', name: 'Cleaning' },
    { id: 'separate', name: 'Cleaning' },
  ];
  const price = {
    mode: 'productivity',
    productivity: { 'm²': '1' },
    price: 'area',
    rate: { 'm²': '10' },
    material: '0',
  } as const;
  const lines = workPhaseLines(
    project,
    [
      phase('first-price', { ...price, scopeSource: 'front' }),
      phase('second-price', { ...price, scope: 'seal' }),
    ],
    'm²',
  );
  expect(lines.map(({ name, treatment }) => [name, treatment?.workPhase])).toEqual([
    ['Cleaning', 'shared'],
    ['Cleaning', 'separate'],
  ]);
  expect(
    lines[0]!.treatment!.contributions.map((row) => [row.surface, row.source, row.layer]),
  ).toEqual([
    [surface.id, 'front', 'clean'],
    [side.id, 'side', 'clean'],
  ]);
  expect(lines.map(({ treatment }) => treatmentArea(treatment!.contributions))).toEqual([
    '1.000000000000000000',
    '0.500000000000000000',
  ]);
  const input = {
    ...draft,
    phases: lines,
    objects: [...draft.objects, { id: object.id, name: object.name, surfaces: [side.id] }],
    selected: [...draft.selected, object.id],
  };
  expect(calculate(input)).toMatchObject({
    phases: [{ work: '10.00' }, { work: '5.00' }],
    objects: [{ subtotal: '5.00' }, { subtotal: '0.00' }],
    sharedWork: '10.00',
    total: '15.00',
  });
  const issued = snapshot(input, 1, true);
  const projection = summary(issued, input.revision);
  expect(parseEstimateScope('estimate-summary', JSON.stringify(projection), project.id)).toEqual([
    JSON.stringify(projection),
  ]);
  expect(coversEstimate(issued, [{ id: surface.id, version: 'current' }])).toBe(false);
  expect(
    coversEstimate(issued, [
      { id: surface.id, version: 'current' },
      { id: side.id, version: 'old', compare: 'current' },
    ]),
  ).toBe(true);
  const selected = snapshot({ ...input, selected: [object.id] }, 1, true);
  expect(selected.result).toMatchObject({ phases: [{ work: '5.00' }], total: '5.00' });
  expect(selected.input.phases[0]!.treatment!.contributions).toHaveLength(1);
});

it('keeps retired pricing for undo and preserves old versions and legacy rows', () => {
  const { project, surface, draft, phase } = fixture();
  const older = phase('older', { scopeSource: 'side', rate: { hourly: '80' } });
  const issued = snapshot({ ...draft, phases: [draft.phases[4]!] }, 1, true);
  const before = JSON.stringify(issued);
  const lines = workPhaseLines(project, [...draft.phases, older], 'm²');
  expect(lines.find(({ id }) => id === 'exact')).toMatchObject({ rate: { hourly: '45' } });
  expect(lines.find(({ id }) => id === 'older')).toMatchObject({
    archived: true,
    scopeReview: 'superseded',
    rate: { hourly: '80' },
  });
  expect(lines.find(({ id }) => id === 'ambiguous')?.scopeReview).toBe('ambiguous');
  expect(lines.find(({ id }) => id === 'wrong-source')?.scopeReview).toBe('missing');
  expect(lines.find(({ id }) => id === 'lost-checkpoint')?.scopeReview).toBe('missing');
  expect(lines.find(({ id }) => id === 'manual')?.treatment).toBeUndefined();
  expect(lines.find(({ id }) => id === 'historical')).toMatchObject({
    assessment: 'old',
    scope: 'clean',
  });

  const state = surface.assessments![1]!;
  const [clean] = state.layers.splice(0, 1);
  const retired = workPhaseLines(project, lines, 'm²');
  expect(retired.find(({ id }) => id === 'exact')).toMatchObject({
    archived: true,
    treatment: { contributions: [] },
    rate: { hourly: '45' },
  });
  state.layers.unshift(clean!);
  const restored = workPhaseLines(project, retired, 'm²');
  expect(restored.find(({ id }) => id === 'exact')).toMatchObject({
    archived: false,
    rate: { hourly: '45' },
    treatment: { contributions: [{ source: 'side' }] },
  });
  expect(workPhaseLines(project, restored, 'm²')).toEqual(restored);
  expect(JSON.stringify(issued)).toBe(before);
});
