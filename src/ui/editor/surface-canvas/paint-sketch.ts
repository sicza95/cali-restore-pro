import { project } from '../../../platform/projects/planar-matrix';
import type { Point as Pixel, SourceFrame } from '../../../platform/projects/planar-types';
import type { Mark, Point, Sketch } from '../drawing-review/types';
import type { Camera } from './camera';
import { tokenColors } from './canvas-colors';

export const nodeRadius = 22;

/** A sketch point (percent of the photo) on screen. */
export const sketchOnScreen = (camera: Camera, source: SourceFrame, point: Point): Pixel =>
  project(camera.sourceToCss, [(point.x * source.width) / 100, (point.y * source.height) / 100]);

/** The sketch node nearest to `at` within reach, or its handle when `handle` is set. */
export function nearestNode(
  camera: Camera,
  source: SourceFrame,
  points: readonly Point[],
  at: Pixel,
): number | undefined {
  let best = nodeRadius;
  let index: number | undefined;
  points.forEach((point, i) => {
    const [x, y] = sketchOnScreen(camera, source, point);
    const gap = Math.hypot(x - at[0], y - at[1]);
    if (gap < best) {
      best = gap;
      index = i;
    }
  });
  return index;
}

function markPath(camera: Camera, source: SourceFrame, mark: Pick<Mark, 'points' | 'closed'>) {
  const path = new Path2D();
  const at = (point: Point) => sketchOnScreen(camera, source, point);
  const [first, ...rest] = mark.points;
  if (!first) return path;
  path.moveTo(...at(first));
  const segment = (from: Point, to: Point) => {
    if (from.out || to.in)
      path.bezierCurveTo(...at(from.out ?? from), ...at(to.in ?? to), ...at(to));
    else if (from.handle) path.quadraticCurveTo(...at(from.handle), ...at(to));
    else path.lineTo(...at(to));
  };
  rest.forEach((point, index) => segment(mark.points[index]!, point));
  if (mark.closed) {
    segment(mark.points.at(-1)!, first);
    path.closePath();
  }
  return path;
}

/**
 * The sketch on the UI canvas: the mark it will apply as a dashed outline (filled when closed, or
 * stroked at its width for a line), its nodes, and the selected node's handle.
 */
export function paintSketch(
  context: CanvasRenderingContext2D,
  camera: Camera,
  source: SourceFrame,
  sketch: Sketch,
  preview: Mark | undefined,
  options: { erase: boolean; handles: boolean },
) {
  const { ink, erase, label, labelInk } = tokenColors(context.canvas);
  const colour = options.erase ? erase : ink;
  if (preview?.points.length) {
    const path = markPath(camera, source, preview);
    if (preview.action === 'stroke') {
      const [a, b] = [
        sketchOnScreen(camera, source, { x: 0, y: 0 }),
        sketchOnScreen(camera, source, { x: preview.width, y: 0 }),
      ];
      context.globalAlpha = 0.6;
      context.strokeStyle = colour;
      context.lineCap = 'round';
      context.lineWidth = Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]));
      context.stroke(path);
      context.globalAlpha = 1;
    } else if (preview.closed) {
      context.globalAlpha = 0.35;
      context.fillStyle = colour;
      context.fill(path);
      context.globalAlpha = 1;
    }
    context.setLineDash([6, 4]);
    context.strokeStyle = label;
    context.lineWidth = 3;
    context.stroke(path);
    context.strokeStyle = colour;
    context.lineWidth = 1.5;
    context.stroke(path);
    context.setLineDash([]);
  }
  const selected = sketch.points[sketch.index];
  if (options.handles && selected) {
    const node = sketchOnScreen(camera, source, selected);
    for (const control of [selected.handle, selected.in, selected.out]) {
      if (!control) continue;
      const end = sketchOnScreen(camera, source, control);
      context.strokeStyle = labelInk;
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(...node);
      context.lineTo(...end);
      context.stroke();
      context.beginPath();
      context.arc(...end, 6, 0, Math.PI * 2);
      context.fillStyle = labelInk;
      context.strokeStyle = label;
      context.lineWidth = 2;
      context.fill();
      context.stroke();
    }
  }
  sketch.points.forEach((point, index) => {
    const [x, y] = sketchOnScreen(camera, source, point);
    const size = index === sketch.index ? 12 : 9;
    context.fillStyle = index === sketch.index ? labelInk : label;
    context.strokeStyle = index === sketch.index ? label : labelInk;
    context.lineWidth = 2;
    context.fillRect(x - size / 2, y - size / 2, size, size);
    context.strokeRect(x - size / 2, y - size / 2, size, size);
  });
}
