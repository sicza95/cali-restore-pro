import { describe, expect, it } from 'vitest';
import { measuredQuantity } from '../estimates/assessment-quantity';
import { assertCheckpoints, captureCheckpoint, restoreCheckpoint } from './assessment-checkpoints';
import {
  calibrationScale,
  convertCalibrationUnit,
  migrateCalibrationInput,
  resolveCalibration,
} from './planar-calibration';
import { measurePlanar } from './planar-measurement';
import { assertPlanarState, calibrate, newPlanarSurface, preparePhoto } from './planar-state';
import { rect } from './planar-transform';
import {
  emptyJournal,
  journalHead,
  openJournal,
  photoHistory,
  stepAssessment,
} from './surface-journal';
import type { CalibrationInput, LegacyCalibrationInput, PlanarSurface } from './planar-types';

const source = {
  id: 'efb50ed2-5cdf-403b-b426-ffb87db4a9eb',
  width: 200,
  height: 100,
  embeddedPreview: false,
};
const base: PlanarSurface = {
  ...newPlanarSurface(source),
  layers: [{ id: 'layer', kind: 'phase', mask: [rect([0, 0, 100, 50])] }],
};
const frame = base.frame;
const dimensions = { method: 'dimensions', unit: 'm', width: 2, height: 3 } as const;
const lines = {
  method: 'lines',
  unit: 'cm',
  width: 100,
  height: 150,
  horizontal: [
    [20, 25],
    [120, 35],
  ],
  vertical: [
    [60, 10],
    [65, 60],
  ],
} as const;
const mixed = {
  method: 'axes',
  unit: 'cm',
  x: { method: 'line', length: 100, endpoints: lines.horizontal },
  y: { method: 'dimension', length: 300 },
} as const;
const phase = { id: 'phase', scope: 'layer', surface: 'surface' };

function legacySurface(input: LegacyCalibrationInput): PlanarSurface {
  return { ...base, revision: 1, calibration: { input, revision: 1, frameRevision: 0 } };
}

describe('legacy calibration', () => {
  it.each([dimensions, lines])(
    'preserves $method scales, areas and estimate quantities',
    (input) => {
      const saved = legacySurface(input);
      const oldResult = measurePlanar(saved, 7);
      const axes = migrateCalibrationInput(input);
      expect(migrateCalibrationInput(axes)).toBe(axes);
      const migrated = calibrate(base, input);
      expect(migrated.calibration?.input).toEqual(axes);
      expect(saved.calibration?.input).toBe(input);
      expect(calibrationScale(frame, input)).toEqual([0.01, 0.03]);
      expect(calibrationScale(frame, axes)).toEqual([0.01, 0.03]);
      const result = measurePlanar(migrated, 7);
      expect(result).toEqual(oldResult);
      expect(result.assessed.areaM2).toEqual({ status: 'valid', value: 6 });
      const quantity = measuredQuantity('project', 'object', 7, phase, migrated, result);
      expect(quantity).toEqual(measuredQuantity('project', 'object', 7, phase, saved, oldResult));
      expect(quantity).toMatchObject({ validity: 'valid', area: '1.500000000000000000' });
    },
  );

  it('reopens a legacy journal and restores calibration from history and checkpoints', async () => {
    const saved = legacySurface(lines);
    const serialized = JSON.stringify(saved);
    const loaded: PlanarSurface = JSON.parse(serialized);
    assertPlanarState(loaded);
    const journal = {
      ...emptyJournal(),
      head: await journalHead(saved),
      past: [photoHistory(base, saved)],
    };
    const reopened = await openJournal(JSON.stringify(journal), loaded);
    expect(reopened).toEqual(journal);
    const replayed = stepAssessment(loaded, [], reopened.past[0]!, true);
    const checkpoint = captureCheckpoint('Before treatment', saved);
    assertCheckpoints([checkpoint], new Set([source.id]));
    const restored = restoreCheckpoint(loaded, checkpoint);
    for (const state of [replayed, restored])
      expect(measurePlanar(state, 7).assessed.areaM2).toEqual({ status: 'valid', value: 6 });
    expect(JSON.stringify(loaded)).toBe(serialized);
  });
});

describe('per-axis calibration', () => {
  it('mixes a reference line with a whole-frame size and retains drawn endpoints', () => {
    const state = calibrate(base, mixed);
    expect(state.calibration?.input).toEqual(mixed);
    expect(resolveCalibration(frame, mixed)).toEqual({ scale: [0.01, 0.03] });
    expect(measurePlanar(state, 7).assessed.areaM2).toEqual({ status: 'valid', value: 6 });
  });

  it('takes the line span along the selected axis after transforming its endpoints', () => {
    const rotated = { ...frame, input: { ...frame.input, quarterTurns: 1 as const } };
    expect(resolveCalibration(rotated, mixed)?.scale[0]).toBeCloseTo(0.1, 12);
  });

  it.each([
    ['x', mixed.x, 'y', 0.01],
    ['y', mixed.y, 'x', 0.03],
  ] as const)('derives the missing scale from the %s axis', (axis, entry, derivedAxis, scale) => {
    const input = { method: 'axes', unit: 'cm', [axis]: entry } as const;
    expect(resolveCalibration(frame, input)).toEqual({ scale: [scale, scale], derivedAxis });
    const state = calibrate(base, input);
    const result = measurePlanar(state, 7);
    expect(result.derivedCalibrationAxis).toBe(derivedAxis);
    expect(result.assessed.areaM2).toEqual({
      status: 'valid',
      value: expect.closeTo(20_000 * scale ** 2, 12),
    });
    const quantity = measuredQuantity('project', 'object', 7, phase, state, result);
    expect(quantity.validity).toBe('valid');
    expect(Number(quantity.area)).toBeCloseTo(5_000 * scale ** 2, 12);
  });

  it('leaves areas unavailable when neither axis has a length', () => {
    const input = { method: 'axes', unit: 'm' } as const;
    expect(resolveCalibration(frame, input)).toBeUndefined();
    const cleared = calibrate(calibrate(base, mixed), input);
    expect(cleared.calibration).toBeUndefined();
    const saved = { ...cleared, calibration: { input, revision: 1, frameRevision: 0 } };
    for (const state of [cleared, saved]) {
      const result = measurePlanar(state, 7);
      expect(result.assessed.areaM2).toEqual({ status: 'unavailable', value: null });
      expect(measuredQuantity('project', 'object', 7, phase, state, result).area).toBeNull();
    }
  });

  it('converts both lengths across measurement systems without changing geometry or area', () => {
    const converted = convertCalibrationUnit(mixed, 'in');
    expect(converted.unit).toBe('in');
    expect(converted.x).toMatchObject({ method: 'line', endpoints: mixed.x.endpoints });
    expect(converted.x?.length).toBeCloseTo(100 / 2.54, 12);
    expect(converted.y?.length).toBeCloseTo(300 / 2.54, 12);
    expect(convertCalibrationUnit(converted, 'in')).toBe(converted);
    const roundTrip = convertCalibrationUnit(converted, 'cm');
    expect(roundTrip.x?.length).toBeCloseTo(100, 12);
    expect(roundTrip.y?.length).toBeCloseTo(300, 12);
    expect(measurePlanar(calibrate(base, converted), 7).assessed.areaM2.value).toBeCloseTo(6, 12);
    const single = convertCalibrationUnit({ method: 'axes', unit: 'cm', x: mixed.x }, 'm');
    expect(single).toEqual({ method: 'axes', unit: 'm', x: { ...mixed.x, length: 1 } });
    expect(mixed.x.length).toBe(100);
  });

  it.each([0, -1, NaN, Infinity])('rejects an invalid axis length (%s)', (length) => {
    expect(() => calibrate(base, { ...mixed, y: { ...mixed.y, length } })).toThrow('positive');
  });

  it('rejects invalid units, endpoints, spans and numeric range', () => {
    expect(() => calibrate(base, { ...mixed, unit: 'bad' } as unknown as CalibrationInput)).toThrow(
      'unit',
    );
    expect(() =>
      calibrate(base, {
        ...mixed,
        x: {
          ...mixed.x,
          endpoints: [
            [NaN, 5],
            [50, 5],
          ],
        },
      }),
    ).toThrow('endpoints');
    expect(() =>
      calibrate(base, {
        ...mixed,
        x: {
          ...mixed.x,
          endpoints: [
            [5, 5],
            [5, 50],
          ],
        },
      }),
    ).toThrow('no span');
    expect(() =>
      calibrate(base, { ...mixed, y: { ...mixed.y, length: Number.MIN_VALUE } }),
    ).toThrow('numeric range');
    expect(() =>
      convertCalibrationUnit(
        { method: 'axes', unit: 'm', y: { ...mixed.y, length: Number.MAX_VALUE } },
        'mm',
      ),
    ).toThrow('numeric range');
  });

  it('rejects lines outside the current crop and keeps saved calibration stale after a crop change', () => {
    const input = { ...frame.input, crop: [0, 0, 100, 100] } as const;
    const cropped = preparePhoto(base, source, input);
    expect(() => calibrate(cropped, mixed)).toThrow('inside the crop');
    const stale = preparePhoto(calibrate(base, mixed), source, input);
    expect(measurePlanar(stale, 7).assessed.areaM2).toEqual({ status: 'invalid', value: null });
  });
});
