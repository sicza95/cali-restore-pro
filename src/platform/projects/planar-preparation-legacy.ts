import { isQuadCrop } from './planar-crop';
import {
  assertBounds,
  assertTransform,
  extent,
  inverse,
  multiply,
  rect,
  shift,
} from './planar-matrix';
import type {
  LegacyPreparation,
  Matrix,
  Preparation,
  SavedPreparation,
  SourceFrame,
} from './planar-types';

export function legacyPreparationMatrix(source: SourceFrame, input: LegacyPreparation): Matrix {
  assertBounds(input.crop, source);
  assertLegacyParameters(input);
  const rad = Math.PI / 180;
  const angle = input.rotation * rad;
  const skew = Math.tan(input.skew * rad);
  const tilt = input.perspective * rad;
  const flip = input.flip ? -1 : 1;
  const [x, y, w, h] = input.crop;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rotate: Matrix = [
    Math.cos(angle),
    -Math.sin(angle),
    0,
    Math.sin(angle),
    Math.cos(angle),
    0,
    0,
    0,
    1,
  ];
  const shear: Matrix = [flip, skew, 0, 0, 1, 0, 0, 0, 1];
  // A horizontal camera tilt centered on the target crop, or its inverse for rectification.
  const camera: Matrix = [Math.cos(tilt), 0, 0, 0, 1, 0, Math.sin(tilt) / (2 * source.width), 0, 1];
  const matrix = multiply(
    shift(cx, cy),
    multiply(
      rotate,
      multiply(input.rectify ? inverse(camera) : camera, multiply(shear, shift(-cx, -cy))),
    ),
  );
  assertTransform(matrix, rect(extent(source)));
  return matrix;
}

function assertLegacyParameters(input: LegacyPreparation) {
  if (
    !Array.isArray(input.crop) ||
    input.crop.length !== 4 ||
    !Number.isFinite(input.rotation) ||
    Math.abs(input.rotation) > 180 ||
    !Number.isFinite(input.skew) ||
    Math.abs(input.skew) > 45 ||
    !Number.isFinite(input.perspective) ||
    Math.abs(input.perspective) > 45 ||
    typeof input.flip !== 'boolean' ||
    typeof input.rectify !== 'boolean'
  )
    throw new Error('Invalid preparation');
}

export const isLegacyPreparation = (input: SavedPreparation): input is LegacyPreparation =>
  !('quarterTurns' in input);

export function migratePreparation(input: SavedPreparation): Preparation {
  if (!isLegacyPreparation(input)) return input;
  assertLegacyParameters(input);
  const { crop, rotation, flip, skew, perspective, rectify } = input;
  const angle = Math.abs(rotation);
  const turns = Math.sign(rotation) * (angle > 135 ? 2 : angle > 45 ? 1 : 0);
  const legacy =
    rotation || perspective || rectify ? { rotation, perspective, rectify } : undefined;
  return {
    crop,
    rotation: turns * 90 - rotation || 0,
    quarterTurns: (((-turns % 4) + 4) % 4) as Preparation['quarterTurns'],
    flip,
    skewX: skew,
    skewY: 0,
    perspectiveX: perspective / 45,
    perspectiveY: 0,
    ...(legacy && { legacy }),
  };
}

/** The old controls can edit only preparations expressible by the old camera model. */
export function toLegacyPreparation(input: SavedPreparation): LegacyPreparation | undefined {
  if (isLegacyPreparation(input)) return input;
  if (isQuadCrop(input.crop)) return;
  const { crop, flip, skewX: skew } = input;
  if (input.legacy) {
    const { rotation, perspective, rectify } = input.legacy;
    return { crop, flip, skew, rotation, perspective, rectify };
  }
  const angle = -90 * input.quarterTurns - input.rotation;
  const rotation = (angle < -180 ? angle + 360 : angle) || 0;
  if (
    input.skewY ||
    input.perspectiveX ||
    input.perspectiveY ||
    Math.abs(skew) > 45 ||
    (rotation && skew)
  )
    return;
  return { crop, rotation, flip, skew, perspective: 0, rectify: false };
}
