import { inside, rect } from './planar-matrix';
import type { Bounds, Point, PreparationCrop, QuadCrop, Ring } from './planar-types';

export const isQuadCrop = (crop: PreparationCrop): crop is QuadCrop => !Array.isArray(crop);
export const cropRing = (crop: PreparationCrop): Ring =>
  isQuadCrop(crop) ? crop.points : rect(crop);

export function edgeSide([x, y]: Point, [u, v]: Point, [a, b]: Point) {
  return (u - x) * (b - y) - (v - y) * (a - x);
}

export function insideCrop(point: Point, crop: PreparationCrop) {
  if (!isQuadCrop(crop)) return inside(point, crop);
  if (!point.every(Number.isFinite)) return false;
  const ring = crop.points;
  return ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return edgeSide(a, b, point) >= -1e-9 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
}

/**
 * Clip a closed path against a clockwise convex boundary in source pixels.
 * Disconnected parts of an input path can remain joined along a clip edge by
 * oppositely directed segments, which cancel under nonzero winding.
 */
export function clipRingToConvex(ring: Ring, boundary: Ring): Ring {
  let clipped = ring;
  for (let i = 0; i < boundary.length && clipped.length; i++) {
    const a = boundary[i]!;
    const b = boundary[(i + 1) % boundary.length]!;
    const next: Point[] = [];
    let previous = clipped.at(-1)!;
    let from = edgeSide(a, b, previous);
    for (const point of clipped) {
      const to = edgeSide(a, b, point);
      if ((from < 0 && to > 0) || (from > 0 && to < 0)) {
        const t = from / (from - to);
        next.push([
          previous[0] + t * (point[0] - previous[0]),
          previous[1] + t * (point[1] - previous[1]),
        ]);
      }
      if (to >= 0) next.push(point);
      previous = point;
      from = to;
    }
    clipped = next;
  }
  return clipped.length >= 3 ? clipped : [];
}

export function cropIntersection(crop: PreparationCrop, [u, v, a, b]: Bounds): Ring {
  if (isQuadCrop(crop)) return clipRingToConvex(crop.points, rect([u, v, a, b]));
  const [x, y, w, h] = crop;
  const left = Math.max(x, u);
  const top = Math.max(y, v);
  const right = Math.min(x + w, u + a);
  const bottom = Math.min(y + h, v + b);
  return right > left && bottom > top ? rect([left, top, right - left, bottom - top]) : [];
}
