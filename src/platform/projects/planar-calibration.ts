import { cropRing, insideCrop } from './planar-crop';
import { preparationMatrix } from './planar-preparation';
import { inverse, polygonBounds, project } from './planar-transform';
import type {
  CalibrationAxis,
  CalibrationAxisInput,
  CalibrationInput,
  LegacyCalibrationInput,
  LengthUnit,
  PhotoPreparation,
  Point,
  StoredCalibrationInput,
} from './planar-types';

export const metres: Record<LengthUnit, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048,
};

const positive = (value: number) => Number.isFinite(value) && value > 0;
const validPoint = (point: Point) =>
  Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);

export function migrateCalibrationInput(input: StoredCalibrationInput): CalibrationInput {
  switch (input.method) {
    case 'axes':
      return input;
    case 'dimensions':
      return {
        method: 'axes',
        unit: input.unit,
        x: { method: 'dimension', length: input.width },
        y: { method: 'dimension', length: input.height },
      };
    case 'lines':
      return {
        method: 'axes',
        unit: input.unit,
        x: { method: 'line', length: input.width, endpoints: input.horizontal },
        y: { method: 'line', length: input.height, endpoints: input.vertical },
      };
    default:
      throw new Error('Unknown calibration method');
  }
}

function assertAxis(input: CalibrationAxisInput | undefined) {
  if (input === undefined) return;
  if (!input || !positive(input.length)) throw new Error('Calibration length must be positive');
  if (input.method === 'dimension') return;
  if (input.method !== 'line') throw new Error('Unknown calibration axis method');
  if (
    !Array.isArray(input.endpoints) ||
    input.endpoints.length !== 2 ||
    !validPoint(input.endpoints[0]) ||
    !validPoint(input.endpoints[1])
  )
    throw new Error('Invalid calibration endpoints');
}

export function assertCalibrationInput(input: StoredCalibrationInput): CalibrationInput {
  if (!input || !Object.hasOwn(metres, input.unit)) throw new Error('Unknown calibration unit');
  if (input.method !== 'axes' && ![input.width, input.height].every(positive))
    throw new Error('Both calibration lengths are required');
  const axes = migrateCalibrationInput(input);
  assertAxis(axes.x);
  assertAxis(axes.y);
  return axes;
}

export function convertCalibrationUnit(input: StoredCalibrationInput, unit: LengthUnit) {
  const axes = assertCalibrationInput(input);
  if (!Object.hasOwn(metres, unit)) throw new Error('Unknown calibration unit');
  if (axes.unit === unit) return axes;
  const factor = metres[axes.unit] / metres[unit];
  const convert = (axis: CalibrationAxisInput): CalibrationAxisInput => {
    const length = axis.length * factor;
    if (!positive(length)) throw new Error('Calibration exceeds numeric range');
    return { ...axis, length };
  };
  return {
    ...axes,
    unit,
    ...(axes.x && { x: convert(axes.x) }),
    ...(axes.y && { y: convert(axes.y) }),
  };
}

type CalibrationScale = readonly [number, number];

/** The crop's extent in prepared pixels, along x and y. */
export function preparedSpan(frame: PhotoPreparation) {
  const matrix = preparationMatrix(frame.source, frame.input);
  const [, , width, height] = polygonBounds(
    cropRing(frame.input.crop).map((p) => project(matrix, p)),
  );
  return { matrix, width, height };
}

/**
 * A scale line across the middle half of the prepared crop, in source pixels: horizontal for
 * `x` and vertical for `y`. It is where a line added without a pointer starts.
 */
export function defaultScaleLine(frame: PhotoPreparation, axis: CalibrationAxis): [Point, Point] {
  const matrix = preparationMatrix(frame.source, frame.input);
  const [x, y, width, height] = polygonBounds(
    cropRing(frame.input.crop).map((p) => project(matrix, p)),
  );
  const back = inverse(matrix);
  const ends: [Point, Point] =
    axis === 'x'
      ? [
          [x + width / 4, y + height / 2],
          [x + (width * 3) / 4, y + height / 2],
        ]
      : [
          [x + width / 2, y + height / 4],
          [x + width / 2, y + (height * 3) / 4],
        ];
  return [project(back, ends[0]), project(back, ends[1])];
}
type ResolvedCalibration = { scale: CalibrationScale; derivedAxis?: CalibrationAxis };

export function resolveCalibration(
  frame: PhotoPreparation,
  input: StoredCalibrationInput,
): ResolvedCalibration | undefined {
  const { unit, x, y } = assertCalibrationInput(input);
  if (!x && !y) return;
  const { matrix, width, height } = preparedSpan(frame);
  const crop = frame.input.crop;
  if (!positive(width) || !positive(height)) throw new Error('Calibration axis has no span');

  const axisScale = (axis: CalibrationAxisInput, index: 0 | 1, frameSpan: number) => {
    let span = frameSpan;
    if (axis.method === 'line') {
      const [start, end] = axis.endpoints;
      if (!insideCrop(start, crop) || !insideCrop(end, crop))
        throw new Error('Calibration endpoints must lie inside the crop');
      // Snap in the prepared frame by taking the component along the selected axis.
      span = Math.abs(project(matrix, end)[index] - project(matrix, start)[index]);
    }
    if (span <= 1e-9 * frameSpan) throw new Error('Calibration axis has no span');
    const value = (axis.length * metres[unit]) / span;
    if (!positive(value)) throw new Error('Calibration exceeds numeric range');
    return value;
  };
  const sx = x && axisScale(x, 0, width);
  const sy = y && axisScale(y, 1, height);
  // The missing physical extent follows the prepared aspect ratio at the same metres per pixel.
  const scale: CalibrationScale = [sx ?? sy!, sy ?? sx!];
  if (!positive(scale[0] * scale[1])) throw new Error('Calibration exceeds numeric range');
  const derivedAxis = x && y ? undefined : x ? 'y' : 'x';
  return { scale, derivedAxis };
}

export function calibrationScale(
  frame: PhotoPreparation,
  input: LegacyCalibrationInput,
): CalibrationScale;
export function calibrationScale(
  frame: PhotoPreparation,
  input: StoredCalibrationInput,
): CalibrationScale | undefined;
export function calibrationScale(frame: PhotoPreparation, input: StoredCalibrationInput) {
  return resolveCalibration(frame, input)?.scale;
}
