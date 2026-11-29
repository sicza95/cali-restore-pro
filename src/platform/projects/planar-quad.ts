import { edgeSide } from './planar-crop';
import {
  assertTransform,
  inside,
  inverse,
  multiply,
  polygonBounds,
  rect,
  shift,
} from './planar-matrix';
import type { Bounds, Matrix, Point, Quad, Ring } from './planar-types';

const length = ([x, y]: Point, [u, v]: Point) => Math.hypot(x - u, y - v);
const tolerance = 1e-9;

function normalizedQuad(ring: Ring) {
  const [x, y, width, height] = polygonBounds(ring);
  const size = Math.max(width, height);
  if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid quad crop');
  const normalized = ring.map(([u, v]): Point => [(u - x) / size, (v - y) / size]);
  const turns = normalized.map((a, i) =>
    edgeSide(a, normalized[(i + 1) % 4]!, normalized[(i + 2) % 4]!),
  );
  if (!turns.every((turn) => turn > tolerance))
    throw new Error('Invalid or near-singular quad crop');
  return { points: normalized as unknown as Quad, x, y, size };
}

export function assertQuad(points: Quad, bounds: Bounds) {
  if (
    !Array.isArray(points) ||
    points.length !== 4 ||
    !Array.from(points).every(
      (point) => Array.isArray(point) && point.length === 2 && inside([point[0], point[1]], bounds),
    )
  )
    throw new Error('Invalid quad crop');
  normalizedQuad(points);
}

/** Rectify a clockwise quad to the mean lengths of opposing edges, with origin (0, 0). */
export function rectifyQuad(quad: Quad): Matrix {
  const {
    points: [a, b, c, d],
    x,
    y,
    size,
  } = normalizedQuad(quad);
  const width = (length(quad[0], quad[1]) + length(quad[3], quad[2])) / 2;
  const height = (length(quad[0], quad[3]) + length(quad[1], quad[2])) / 2;
  // Solve the square-to-quad homography in normalized coordinates, then invert.
  const dx = a[0] - b[0] + c[0] - d[0];
  const dy = a[1] - b[1] + c[1] - d[1];
  const ux = b[0] - c[0];
  const uy = b[1] - c[1];
  const vx = d[0] - c[0];
  const vy = d[1] - c[1];
  const determinant = ux * vy - vx * uy;
  const g = (dx * vy - vx * dy) / determinant;
  const h = (ux * dy - dx * uy) / determinant;
  const fromSquare: Matrix = [
    b[0] * (1 + g) - a[0],
    d[0] * (1 + h) - a[0],
    a[0],
    b[1] * (1 + g) - a[1],
    d[1] * (1 + h) - a[1],
    a[1],
    g,
    h,
    1,
  ];
  assertTransform(fromSquare, rect([0, 0, 1, 1]));
  const normalize = multiply([1 / size, 0, 0, 0, 1 / size, 0, 0, 0, 1], shift(-x, -y));
  const output: Matrix = [width, 0, 0, 0, height, 0, 0, 0, 1];
  const matrix = multiply(output, multiply(inverse(fromSquare), normalize));
  assertTransform(matrix, quad);
  return matrix;
}
