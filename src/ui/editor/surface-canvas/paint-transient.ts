import { markFootprint } from '../../../platform/projects/planar-drawing';
import type { Mask, Ring, SourceFrame } from '../../../platform/projects/planar-types';
import { storedMark } from '../drawing-review/drawing-document';
import type { BrushStroke } from '../drawing-review/brush-samples';
import type { Draft, Layer, Point } from '../drawing-review/types';
import type { Camera } from './camera';
import { cropPath, maskPath } from './paint-path';

type DraftFootprint = { mask: Mask; erase: boolean };

export function projectDrafts(camera: Camera, pending: DraftFootprint[]) {
  return pending.map(({ mask, erase }) => ({ path: maskPath(camera, mask), erase }));
}

export function pendingFootprints(
  source: SourceFrame,
  layers: Layer[],
  drafts: Record<number, Draft>,
): DraftFootprint[] {
  return layers.flatMap((layer) =>
    (drafts[layer.id]?.pending ?? []).flatMap((mark) => {
      try {
        return [
          { mask: markFootprint(storedMark(mark, source)), erase: mark.operation === 'subtract' },
        ];
      } catch {
        // A mark that exceeds the geometry budget has no footprint to show.
        return [];
      }
    }),
  );
}

const circle = Array.from({ length: 16 }, (_, i) => {
  const angle = (i * Math.PI) / 8;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

function stamp(point: Point, source: SourceFrame, width: number) {
  return {
    x: (point.x * source.width) / 100,
    y: (point.y * source.height) / 100,
    radius: (width * source.width * (point.pressure ?? 1)) / 200,
  };
}

function disk({ x, y, radius }: ReturnType<typeof stamp>): Ring {
  return circle.map(([cos, sin]) => [x + cos * radius, y + sin * radius]);
}

function liveMask(stroke: BrushStroke, source: SourceFrame): Mask {
  // The live preview joins sampled disks with strips in source space. Exact
  // polygon unions stay in the model and are computed at the end of the stroke.
  const samples = stroke.points.map((point) => stamp(point, source, stroke.width));
  const rings = samples.map(disk);
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (!length) continue;
    const nx = (a.y - b.y) / length;
    const ny = (b.x - a.x) / length;
    rings.push([
      [a.x - nx * a.radius, a.y - ny * a.radius],
      [b.x - nx * b.radius, b.y - ny * b.radius],
      [b.x + nx * b.radius, b.y + ny * b.radius],
      [a.x + nx * a.radius, a.y + ny * a.radius],
    ]);
  }
  return rings;
}

export function paintTransient(
  context: CanvasRenderingContext2D,
  camera: Camera,
  source: SourceFrame,
  pending: ReturnType<typeof projectDrafts>,
  live?: { stroke: BrushStroke; erase: boolean },
  cursor?: { point: Point; width: number; erase: boolean },
) {
  const style = getComputedStyle(context.canvas);
  const ink = style.getPropertyValue('--cr-mask').trim();
  const erase = style.getPropertyValue('--cr-mask-guide').trim();
  context.save();
  context.clip(cropPath(camera));
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = 1.5;
  context.setLineDash([4, 3]);
  for (const draft of pending) {
    context.strokeStyle = draft.erase ? erase : ink;
    context.stroke(draft.path);
  }
  context.setLineDash([]);
  if (live) {
    context.fillStyle = live.erase ? erase : ink;
    context.globalAlpha = live.erase ? 0.35 : 0.6;
    context.fill(maskPath(camera, liveMask(live.stroke, source)));
    context.globalAlpha = 1;
  }
  if (cursor) {
    const path = maskPath(camera, [disk(stamp(cursor.point, source, cursor.width))]);
    context.strokeStyle = style.getPropertyValue('--cr-photo-label').trim();
    context.lineWidth = 3;
    context.stroke(path);
    context.strokeStyle = cursor.erase
      ? erase
      : style.getPropertyValue('--cr-photo-label-ink').trim();
    context.lineWidth = 1;
    context.stroke(path);
  }
  context.restore();
}
