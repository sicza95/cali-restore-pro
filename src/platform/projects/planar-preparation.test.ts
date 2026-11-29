import { describe, expect, it, vi } from 'vitest';
import { assessmentMap } from '../reports/assessment-map';
import { assertCheckpoints, captureCheckpoint, restoreCheckpoint } from './assessment-checkpoints';
import { drawingFrame, drawingProjection } from './drawing-region';
import { currentDetailMapping, detailMapping } from './planar-alignment';
import { calibrationScale } from './planar-calibration';
import { insideCrop } from './planar-crop';
import { checkpointCoverage, checkpointDifference, markFootprint } from './planar-drawing';
import { coveredAreas } from './planar-mask';
import { measurePlanar } from './planar-measurement';
import { migratePreparation, toLegacyPreparation } from './planar-preparation-legacy';
import {
  defaultPreparation,
  migratePhotoPreparations,
  preparationMatrix,
} from './planar-preparation';
import {
  acceptDetail,
  assertPlanarState,
  calibrate,
  newPlanarSurface,
  preparePhoto,
} from './planar-state';
import { assertTransform, extent, project, rect } from './planar-transform';
import type {
  AlignmentInput,
  LegacyCalibrationInput,
  LegacyPreparation,
  PlanarSurface,
  Point,
  Quad,
  QuadCrop,
} from './planar-types';
import {
  emptyJournal,
  journalHead,
  openJournal,
  photoHistory,
  stepAssessment,
} from './surface-journal';

const source = { id: 'main', width: 200, height: 100, embeddedPreview: false };
const detail = { ...source, id: 'detail' };
const old: LegacyPreparation = {
  crop: [20, 10, 160, 80],
  rotation: 0,
  skew: 0,
  flip: false,
  perspective: 0,
  rectify: false,
};
const dimensions: LegacyCalibrationInput = { method: 'dimensions', width: 3, height: 2, unit: 'm' };
const leftHalf = rect([0, 0, 100, 100]);
const full = rect(extent(source));
const damage = { id: 'salt', kind: 'damage' as const, mask: [leftHalf] };
const quad: QuadCrop = {
  kind: 'quad',
  points: [
    [40, 10],
    [160, 10],
    [190, 90],
    [10, 90],
  ],
};
const trapezoid = { ...defaultPreparation(source), crop: quad };

function withLegacy(input: LegacyPreparation): PlanarSurface {
  const state = newPlanarSurface(source);
  return {
    ...state,
    revision: 3,
    frame: { source, revision: 2, input },
    calibration: { revision: 3, frameRevision: 2, input: dimensions },
    details: [{ source: detail, revision: 1, input: { ...old, flip: true, skew: -14 } }],
    layers: [damage],
  };
}

const alignment: AlignmentInput = {
  method: 'manual',
  pairs: [
    { detail: [55, 30], reference: [55, 30] },
    { detail: [90, 60], reference: [90, 60] },
  ],
  offset: [0, 0],
  usable: [0, 0, 100, 100],
};

function expectPoint(actual: Point | undefined, expected: Point) {
  expect(actual?.[0]).toBeCloseTo(expected[0], 9);
  expect(actual?.[1]).toBeCloseTo(expected[1], 9);
}

describe('legacy preparation', () => {
  it.each([
    { rotation: -180, flip: true },
    { rotation: 135, skew: -23, flip: true },
    { rotation: -30, perspective: 25 },
    { rotation: 180, skew: 20, perspective: -35, rectify: true, flip: true },
    { skew: 19, flip: true },
  ])('round-trips and preserves consumers for %j', (fields) => {
    const original = { ...old, ...fields };
    const legacy = withLegacy(original);
    const migrated = migratePhotoPreparations(legacy);
    const persisted = JSON.parse(JSON.stringify(migrated)) as PlanarSurface;
    expect(migratePhotoPreparations(persisted)).toBe(persisted);
    expect(toLegacyPreparation(persisted.frame.input)).toEqual(original);
    expect(persisted.frame.revision).toBe(legacy.frame.revision);
    expect(persisted.details[0]?.revision).toBe(legacy.details[0]?.revision);
    expect(persisted.layers).toEqual(legacy.layers);
    expect(preparePhoto(legacy, source, original)).toBe(legacy);
    const { flip, ...rest } = migratePreparation(original);
    expect(preparePhoto(persisted, source, { flip, ...rest })).toBe(persisted);
    for (const point of [...full, ...rect(old.crop), [35, 22] as const]) {
      expectPoint(
        project(preparationMatrix(source, persisted.frame.input), point),
        project(preparationMatrix(source, original), point),
      );
    }
    expect(measurePlanar(persisted, 4)).toEqual(measurePlanar(legacy, 4));
    expect(assessmentMap(persisted, true)).toEqual(assessmentMap(legacy, true));
    expect(checkpointCoverage(persisted)).toEqual(checkpointCoverage(legacy));
    const aligned = acceptDetail(legacy, detail, alignment);
    const before = { ...legacy, revision: aligned.revision, alignments: aligned.alignments };
    const after = acceptDetail(persisted, detail, alignment);
    expect(after.alignments).toEqual(before.alignments);
    expect(detailMapping(after, after.alignments[0]!, after.details[0]!)).toEqual(
      detailMapping(before, before.alignments[0]!, before.details[0]!),
    );
    expect(drawingFrame(after, detail)).toEqual(drawingFrame(before, detail));
  });

  it('restores old checkpoints and steps through old journals without losing their head', async () => {
    const legacy = withLegacy({ ...old, rotation: 31, perspective: 25, rectify: true });
    const next = preparePhoto(legacy, source, trapezoid);
    expect(next.frame.revision).toBe(legacy.revision + 1);
    expect(next.layers).toBe(legacy.layers);
    expect(measurePlanar(next, 9).assessed.areaM2.status).toBe('invalid');

    const checkpoint = { ...captureCheckpoint('Before', legacy), assessment: legacy };
    expect(() => assertCheckpoints([checkpoint], new Set([source.id, detail.id]))).not.toThrow();
    const restored = restoreCheckpoint(next, checkpoint);
    expect(restored.frame.input).toEqual(migratePreparation(legacy.frame.input));
    expect(measurePlanar(restored, 9)).toEqual(
      measurePlanar({ ...legacy, revision: restored.revision }, 9),
    );
    expect(checkpoint.assessment).toBe(legacy);

    const journal = {
      ...emptyJournal(),
      head: await journalHead(legacy),
      past: [photoHistory(legacy, legacy)],
      future: [
        { action: 'checkpointChange' as const, checkpoint: { before: legacy, after: next } },
      ],
    };
    const opened = await openJournal(JSON.stringify(journal), legacy);
    expect(opened).toEqual(journal);
    expect(stepAssessment(legacy, [], opened.past[0]!, false).frame.input).toEqual(
      restored.frame.input,
    );
    expect(stepAssessment(legacy, [], opened.future[0]!, true).frame.input).toEqual(trapezoid);
    expect(restoreCheckpoint(restored, captureCheckpoint('Quad', next)).frame.input).toEqual(
      trapezoid,
    );
  });
});

describe('preparation v2', () => {
  it('composes flip, counter-clockwise turn, rotation, X/Y skew and X/Y perspective in order', () => {
    const input = {
      ...defaultPreparation(source),
      flip: true,
      quarterTurns: 1 as const,
      rotation: 30,
      skewX: 45,
      skewY: -45,
      perspectiveX: 1,
      perspectiveY: -1,
    };
    // Center, flip, then turn: (20, -10) -> (-20, -10) -> (-10, 20).
    // Rotate by 30 degrees, shear X by Y, then subtract the sheared X from Y.
    const affine = (x: number, y: number) => {
      const u = (Math.sqrt(3) / 2) * y + x / 2;
      const v = -y / 2 + (Math.sqrt(3) / 2) * x;
      return [u + v, -u] as const;
    };
    const [x, y] = affine(20, -10);
    const corners = full.map(([x, y]) => affine(x - 100, y - 50));
    const w =
      1 +
      x / (4 * Math.max(...corners.map(([x]) => Math.abs(x)))) -
      y / (4 * Math.max(...corners.map(([, y]) => Math.abs(y))));
    expectPoint(project(preparationMatrix(source, input), [120, 40]), [100 + x / w, 50 + y / w]);
  });

  it('rectifies corners using mean edge lengths and retains flip and quarter turns', () => {
    const height = Math.hypot(30, 80);
    const corners = rect([0, 0, 150, height]);
    const matrix = preparationMatrix(source, trapezoid);
    quad.points.forEach((p, i) => expectPoint(project(matrix, p), corners[i]!));
    const left = preparationMatrix(source, { ...trapezoid, flip: true });
    expectPoint(project(left, quad.points[1]), [0, 0]);
    const turned = preparationMatrix(source, { ...trapezoid, flip: true, quarterTurns: 1 });
    expectPoint(project(turned, quad.points[0]), [0, 0]);
    expectPoint(project(turned, quad.points[3]), [height, 0]);
    expectPoint(project(turned, quad.points[2]), [height, 150]);
  });

  it.each(
    (
      [
        [
          [40, 10],
          [190, 90],
          [160, 10],
          [10, 90],
        ],
        [
          [40, 10],
          [160, 10],
          [80, 40],
          [10, 90],
        ],
        [
          [0, 5],
          [200, 5],
          [200, 5 + 1e-10],
          [0, 5 + 1e-10],
        ],
        [
          [0, 5],
          [200, 5],
          [200, 5],
          [0, 80],
        ],
        [
          [-1, 5],
          [200, 5],
          [200, 80],
          [0, 80],
        ],
      ] satisfies Quad[]
    ).map((points): [Quad] => [points]),
  )('rejects invalid quad %j', (points) => {
    expect(() => preparationMatrix(source, { ...trapezoid, crop: { ...quad, points } })).toThrow(
      'quad',
    );
  });

  it.each([
    { skewX: 61 },
    { skewY: -61 },
    { perspectiveX: 1.1 },
    { perspectiveY: NaN },
    { quarterTurns: 4 },
    { rotation: -46 },
  ])('rejects invalid v2 parameters %j', (fields) => {
    expect(() =>
      assertPlanarState({
        ...newPlanarSurface(source),
        frame: { source, revision: 0, input: { ...trapezoid, ...fields } as typeof trapezoid },
      }),
    ).toThrow('Invalid preparation');
  });

  it('clips measurement, checkpoint coverage, reports, and drawing in their proper spaces', () => {
    const state = calibrate(preparePhoto(newPlanarSurface(source), source, trapezoid), dimensions);
    const assessed = { ...state, layers: [damage] };
    const measured = measurePlanar(assessed, 1);
    expect(measured.assessed.pixels2).toBeCloseTo(150 * Math.hypot(30, 80), 7);
    expect(measured.assessed.areaM2.value).toBeCloseTo(6, 9);
    expect(measured.damage.areaM2.value).toBeCloseTo(3, 9);
    expect(measured.damage.percent.value).toBeCloseTo(50, 9);
    const coverage = checkpointCoverage(assessed);
    expect(coverage).toEqual([
      [
        [
          [10, 90],
          [40, 10],
          [100, 10],
          [100, 90],
          [10, 90],
        ],
      ],
    ]);
    expect(checkpointDifference(coverage, [])).toEqual({ added: coverage, removed: [] });
    expect(assessmentMap(assessed, true)).toMatchObject({
      extentM: { width: expect.closeTo(3), height: expect.closeTo(2) },
      assessed: 'M0.0000 220.0000L0.0000 0.0000L330.0000 0.0000L330.0000 220.0000Z',
      paints: [{ path: 'M0.0000 220.0000L0.0000 0.0000L165.0000 0.0000L165.0000 220.0000Z' }],
    });
    const region = drawingFrame(assessed, source).region!;
    expect(region).toEqual(quad.points);
    const mark = markFootprint({
      id: 1,
      action: 'shape',
      points: leftHalf.map((at) => ({ at })),
      closed: true,
      operation: 'add',
      width: 1,
      region,
    });
    expect(coveredAreas([mark], ([filled]) => [!!filled])[0]).toBeCloseTo(6000, 9);
    expect(calibrationScale(assessed.frame, dimensions)[0]).toBeCloseTo(0.02, 9);
    expect(() =>
      calibrate(assessed, {
        ...dimensions,
        method: 'lines',
        horizontal: [
          [20, 20],
          [100, 20],
        ],
        vertical: [
          [100, 20],
          [100, 80],
        ],
      }),
    ).toThrow('inside the crop');
  });

  it('uses both quad crops for landmarks, point mapping and the usable drawing region', () => {
    const main = preparePhoto(newPlanarSurface(source), source, trapezoid);
    const state = preparePhoto(main, detail, trapezoid);
    const aligned = acceptDetail(state, detail, alignment);
    expect(() => assertPlanarState(aligned)).not.toThrow();
    expectPoint(currentDetailMapping(aligned, aligned.details[0]!, [55, 30]), [55, 30]);
    expect(currentDetailMapping(aligned, aligned.details[0]!, [20, 20])).toBeUndefined();
    const frame = drawingFrame(aligned, detail);
    expect(drawingProjection(frame, source)).toBeDefined();
    expect(frame.region?.every((point) => insideCrop(point, quad) && point[0] <= 100 + 1e-9)).toBe(
      true,
    );
    expect(coveredAreas([[frame.region!]], ([filled]) => [!!filled])[0]).toBeCloseTo(6000, 7);
    const [{ reference }, second] = alignment.pairs;
    expect(() =>
      acceptDetail(state, detail, {
        ...alignment,
        pairs: [{ detail: [20, 20], reference }, second!],
      }),
    ).toThrow('inside their crops');
    expect(() =>
      acceptDetail(state, detail, {
        ...alignment,
        pairs: [{ detail: reference, reference: [20, 20] }, second!],
      }),
    ).toThrow('inside their crops');
  });

  it('clips source masks before projecting past a horizon outside the quad, including in workers', async () => {
    const points = [
      [95, 10],
      [105, 10],
      [190, 50],
      [10, 50],
    ] as const;
    const prepared = preparePhoto(newPlanarSurface(source), source, {
      ...trapezoid,
      crop: { ...quad, points },
    });
    const matrix = preparationMatrix(source, prepared.frame.input);
    expect(() => assertTransform(matrix, full)).toThrow('horizon');
    const aligned = acceptDetail(prepared, detail, {
      method: 'manual',
      pairs: [
        { detail: [0, 0], reference: points[0] },
        { detail: [95, 0], reference: points[1] },
      ],
      offset: [0, 0],
      usable: [0, 0, 95, Math.hypot(85, 40)],
    });
    const frame = drawingFrame(aligned, detail);
    const projection = drawingProjection(frame, source)!;
    expect(frame.clipProjection).toBe(true);
    expect(() => assertTransform(projection, full)).toThrow('horizon');
    expectPoint(project(projection, points[0]), [0, 0]);
    const state = { ...calibrate(prepared, dimensions), layers: [damage] };
    const measured = measurePlanar(state, 7);
    expect(measured.damage.percent.value).toBeCloseTo(50, 8);
    const worker = { onmessage: vi.fn<(event: { data: unknown }) => void>(), postMessage: vi.fn() };
    vi.stubGlobal('self', worker);
    await import('./planar.worker');
    worker.onmessage({ data: { state: structuredClone(state), revision: 7 } });
    expect(worker.postMessage).toHaveBeenLastCalledWith(measured);
    await import('./checkpoint.worker');
    worker.onmessage({ data: { primary: structuredClone(state), other: prepared } });
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        coverage: checkpointCoverage(state),
        primary: measurePlanar(state, 0),
        difference: { added: checkpointCoverage(state), removed: [] },
      }),
    );
  });
});
