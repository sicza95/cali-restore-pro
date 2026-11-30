import { cropRing, isQuadCrop } from './planar-crop';
import {
  isLegacyPreparation,
  legacyPreparationMatrix,
  migratePreparation,
  toLegacyPreparation,
} from './planar-preparation-legacy';
import { assertQuad, rectifyQuad } from './planar-quad';
import {
  assertBounds,
  assertTransform,
  extent,
  multiply,
  polygonBounds,
  project,
  rect,
  shift,
} from './planar-matrix';
import type {
  Matrix,
  PhotoPreparation,
  Point,
  Preparation,
  Quad,
  SavedPreparation,
  SourceFrame,
} from './planar-types';

export function defaultPreparation(source: SourceFrame): Preparation {
  return {
    crop: extent(source),
    rotation: 0,
    quarterTurns: 0,
    flip: false,
    skewX: 0,
    skewY: 0,
    perspectiveX: 0,
    perspectiveY: 0,
  };
}

export function samePreparation(a: SavedPreparation, b: SavedPreparation) {
  const values = (input: SavedPreparation) => {
    const { crop, rotation, quarterTurns, flip, skewX, skewY, perspectiveX, perspectiveY, legacy } =
      migratePreparation(input);
    return [
      isQuadCrop(crop) ? ['quad', crop.points] : crop,
      rotation,
      quarterTurns,
      flip,
      skewX,
      skewY,
      perspectiveX,
      perspectiveY,
      legacy && [legacy.rotation, legacy.perspective, legacy.rectify],
    ];
  };
  return JSON.stringify(values(a)) === JSON.stringify(values(b));
}

export function migratePhotoPreparations<
  T extends { frame: PhotoPreparation; details: PhotoPreparation[] },
>(state: T): T {
  const migrate = (frame: PhotoPreparation): PhotoPreparation => {
    const input = migratePreparation(frame.input);
    return input === frame.input ? frame : { ...frame, input };
  };
  const frame = migrate(state.frame);
  const details = state.details.map(migrate);
  return frame === state.frame && details.every((item, i) => item === state.details[i])
    ? state
    : { ...state, frame, details };
}

export function preparationMatrix(
  source: SourceFrame,
  input: SavedPreparation,
  rectify = true,
): Matrix {
  if (isLegacyPreparation(input)) return legacyPreparationMatrix(source, input);
  const { crop, rotation, quarterTurns, flip, skewX, skewY, perspectiveX, perspectiveY, legacy } =
    input;
  const within = (value: number, limit: number) =>
    Number.isFinite(value) && Math.abs(value) <= limit;
  if (
    !within(rotation, 45) ||
    ![0, 1, 2, 3].includes(quarterTurns) ||
    !within(skewX, 60) ||
    !within(skewY, 60) ||
    !within(perspectiveX, 1) ||
    !within(perspectiveY, 1) ||
    typeof flip !== 'boolean'
  )
    throw new Error('Invalid preparation');

  if (legacy !== undefined) {
    const original = toLegacyPreparation(input);
    if (!legacy || !original) throw new Error('Invalid legacy preparation');
    const expected = migratePreparation(original);
    if (
      rotation !== expected.rotation ||
      quarterTurns !== expected.quarterTurns ||
      skewY !== expected.skewY ||
      perspectiveX !== expected.perspectiveX ||
      perspectiveY !== expected.perspectiveY
    )
      throw new Error('Invalid legacy preparation');
    return legacyPreparationMatrix(source, original);
  }

  const quad = isQuadCrop(crop);
  if (quad) {
    if (crop?.kind !== 'quad') throw new Error('Invalid quad crop');
    assertQuad(crop.points, extent(source));
  } else assertBounds(crop, source);
  const ring = cropRing(crop);
  const [x, y, w, h] = quad ? polygonBounds(ring) : crop;
  const centre: Point = [x + w / 2, y + h / 2];
  const matrix = beforeCrop(source, input, centre);
  if (!quad || !rectify) {
    assertTransform(matrix, rect(extent(source)));
    return matrix;
  }

  // Crop corners are labeled in source order. Relabel after the discrete
  // transforms so rectification retains the requested flip and quarter turn.
  const corners = crop.points.map((_, i) => {
    const turned = (i + quarterTurns) % 4;
    return project(matrix, crop.points[flip ? turned ^ 1 : turned]!);
  }) as unknown as Quad;
  const rectified = multiply(rectifyQuad(corners), matrix);
  assertTransform(rectified, ring);
  return rectified;
}

function beforeCrop(source: SourceFrame, input: Preparation, centre: Point): Matrix {
  const [cx, cy] = centre;
  const rad = Math.PI / 180;
  const sine = Math.sin(input.rotation * rad);
  const cosine = Math.cos(input.rotation * rad);
  const turnCos = [1, 0, -1, 0][input.quarterTurns]!;
  const turnSin = [0, 1, 0, -1][input.quarterTurns]!;
  const flip: Matrix = [input.flip ? -1 : 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const turn: Matrix = [turnCos, turnSin, 0, -turnSin, turnCos, 0, 0, 0, 1];
  const rotate: Matrix = [cosine, sine, 0, -sine, cosine, 0, 0, 0, 1];
  const skewX: Matrix = [1, Math.tan(input.skewX * rad), 0, 0, 1, 0, 0, 0, 1];
  const skewY: Matrix = [1, 0, 0, Math.tan(input.skewY * rad), 1, 0, 0, 0, 1];
  const affine = [flip, turn, rotate, skewX, skewY].reduce(
    (matrix, stage) => multiply(stage, matrix),
    shift(-cx, -cy),
  );
  const corners = rect(extent(source)).map((point) => project(affine, point));
  const maxX = Math.max(...corners.map(([x]) => Math.abs(x)));
  const maxY = Math.max(...corners.map(([, y]) => Math.abs(y)));
  // At full strength each axis can change the homogeneous divisor by 1/4.
  const perspective: Matrix = [
    1,
    0,
    0,
    0,
    1,
    0,
    input.perspectiveX / (4 * maxX),
    input.perspectiveY / (4 * maxY),
    1,
  ];
  return multiply(shift(cx, cy), multiply(perspective, affine));
}
