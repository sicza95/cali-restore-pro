import type { SourceFrame } from '../../../platform/projects/planar-types';
import { pointLimit } from './constants';
import { clamp } from './geometry';
import type { BrushOptions, Point } from './types';

export type BrushStroke = { points: Point[]; width: number };

export function brushPressure(
  brush: BrushOptions,
  event: Pick<PointerEvent, 'pointerType' | 'pressure'>,
) {
  return brush.pressure && event.pointerType === 'pen'
    ? 0.25 + 0.75 * clamp(event.pressure, 0, 1)
    : undefined;
}

export function appendBrushSample(
  stroke: BrushStroke,
  next: Point,
  source: SourceFrame,
  brush: BrushOptions,
  event: PointerEvent,
  penUp: boolean,
) {
  const { points, width } = stroke;
  const last = points.at(-1)!;
  const weight = penUp || !brush.stabilize ? 1 : 1 - brush.strength * 0.008;
  const sample = {
    x: last.x + (next.x - last.x) * weight,
    y: last.y + (next.y - last.y) * weight,
    pressure: penUp ? last.pressure : brushPressure(brush, event),
  };
  const separation = Math.hypot(
    ((sample.x - last.x) * source.width) / 100,
    ((sample.y - last.y) * source.height) / 100,
  );
  if (separation < Math.max(0.25, (width * source.width) / 2000)) return;
  if (points.length >= pointLimit)
    points.splice(1, points.length - 1, ...points.slice(1).filter((_, i) => i % 2));
  points.push(sample);
}
