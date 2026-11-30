import { project } from '../../../platform/projects/planar-matrix';
import type { CalibrationAxis, Point, Ring } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';

/** A scale line in source pixels. `x` lines are horizontal and `y` lines vertical in the prepared frame. */
export type MeasureLine = { axis: CalibrationAxis; endpoints: readonly [Point, Point] };
export type ScreenLine = readonly [Point, Point];
export type LinePart = 'start' | 'end' | 'body';

export const endpointRadius = 22;
const bodyDistance = 14;
/** A drag shorter than this on empty canvas is a tap, not a line. */
export const minimumLineLength = 12;

const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const lineOnScreen = (camera: Camera, line: MeasureLine): ScreenLine => [
  project(camera.sourceToCss, line.endpoints[0]),
  project(camera.sourceToCss, line.endpoints[1]),
];

export function lineInSource(camera: Camera, axis: CalibrationAxis, css: ScreenLine): MeasureLine {
  return {
    axis,
    endpoints: [project(camera.cssToSource, css[0]), project(camera.cssToSource, css[1])],
  };
}

/**
 * The camera keeps the prepared frame's axes on screen, so snapping on screen snaps in the
 * prepared frame. Without an axis, the dominant direction of the drag decides.
 */
export function snapLine(start: Point, end: Point, axis?: CalibrationAxis) {
  const along = axis ?? (Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1]) ? 'x' : 'y');
  const snapped: Point = along === 'x' ? [end[0], start[1]] : [start[0], end[1]];
  return { axis: along, line: [start, snapped] as ScreenLine };
}

export function hitLine([start, end]: ScreenLine, at: Point): LinePart | undefined {
  if (distance(end, at) <= endpointRadius) return 'end';
  if (distance(start, at) <= endpointRadius) return 'start';
  const length = distance(start, end);
  if (!length) return;
  const t =
    ((at[0] - start[0]) * (end[0] - start[0]) + (at[1] - start[1]) * (end[1] - start[1])) /
    length ** 2;
  if (t < 0 || t > 1) return;
  const nearest: Point = [start[0] + t * (end[0] - start[0]), start[1] + t * (end[1] - start[1])];
  return distance(nearest, at) <= bodyDistance ? 'body' : undefined;
}

/** Endpoints move along the line's axis; the body moves freely. */
export function dragLine(
  [start, end]: ScreenLine,
  axis: CalibrationAxis,
  part: LinePart,
  delta: Point,
): ScreenLine {
  if (part === 'body') return [add(start, delta), add(end, delta)];
  const along: Point = axis === 'x' ? [delta[0], 0] : [0, delta[1]];
  return part === 'start' ? [add(start, along), end] : [start, add(end, along)];
}

function insideConvex(ring: Ring, [x, y]: Point) {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[(i + 1) % ring.length]!;
    const side = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (side && sign && side !== sign) return false;
    sign ||= side;
  }
  return true;
}

export function insideCropOnScreen(camera: Camera, point: Point) {
  return insideConvex(
    camera.frame.crop.map((p) => project(camera.sourceToCss, p)),
    point,
  );
}

/**
 * Pulls a screen point back into the crop along the line from `anchor`, which must be inside, so
 * that both endpoints of a scale line lie in the crop as the calibration requires and the line
 * keeps its direction.
 */
export function keepInCrop(camera: Camera, point: Point, anchor: Point): Point {
  const ring = camera.frame.crop.map((p) => project(camera.sourceToCss, p));
  if (insideConvex(ring, point)) return point;
  const at = (t: number): Point => [
    anchor[0] + (point[0] - anchor[0]) * t,
    anchor[1] + (point[1] - anchor[1]) * t,
  ];
  let inside = 0;
  let outside = 1;
  for (let i = 0; i < 24; i++) {
    const middle = (inside + outside) / 2;
    if (insideConvex(ring, at(middle))) inside = middle;
    else outside = middle;
  }
  return at(inside);
}

export const lineLength = ([start, end]: ScreenLine) => distance(start, end);
