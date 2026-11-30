import { project } from '../../../platform/projects/planar-matrix';
import { markFootprint } from '../../../platform/projects/planar-drawing';
import type {
  Mask,
  Point as Pixel,
  Ring,
  SourceFrame,
} from '../../../platform/projects/planar-types';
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

type Run = { path: Path2D; width: number };

/**
 * The live preview strokes the sampled centre line with round joins, one run per pressure level.
 * Exact polygon unions stay in the model and are computed at the end of the stroke. Filling one
 * disk and strip per sample cost about 35 ms a frame under the 6x CPU throttle (issue 158).
 */
function liveRuns(stroke: BrushStroke, source: SourceFrame, camera: Camera): Run[] {
  const runs: Run[] = [];
  let run: Run | undefined;
  let previous: Pixel | undefined;
  for (const point of stroke.points) {
    const { x, y, radius } = stamp(point, source, stroke.width);
    const center = project(camera.sourceToCss, [x, y]);
    const edge = project(camera.sourceToCss, [x + radius, y]);
    const width = 2 * Math.hypot(edge[0] - center[0], edge[1] - center[1]);
    if (!run || Math.abs(width - run.width) > run.width * 0.1) {
      run = { path: new Path2D(), width };
      runs.push(run);
      run.path.moveTo(...(previous ?? center));
    }
    run.path.lineTo(...center);
    previous = center;
  }
  return runs;
}

type Colors = { ink: string; erase: string; label: string; labelInk: string };
let colors: { theme: string; values: Colors } | undefined;

/** Token colours, read once per theme instead of with a style read on every frame. */
function tokenColors(canvas: HTMLCanvasElement): Colors {
  const theme = `${document.documentElement.dataset.theme}|${document.body.dataset.theme}`;
  if (colors?.theme !== theme) {
    const style = getComputedStyle(canvas);
    const read = (name: string) => style.getPropertyValue(name).trim();
    colors = {
      theme,
      values: {
        ink: read('--cr-mask'),
        erase: read('--cr-mask-guide'),
        label: read('--cr-photo-label'),
        labelInk: read('--cr-photo-label-ink'),
      },
    };
  }
  return colors.values;
}

export function paintTransient(
  context: CanvasRenderingContext2D,
  camera: Camera,
  source: SourceFrame,
  pending: ReturnType<typeof projectDrafts>,
  stroke?: { stroke: BrushStroke; erase: boolean },
  cursor?: { point: Point; width: number; erase: boolean },
) {
  const { ink, erase, label, labelInk } = tokenColors(context.canvas);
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
  if (stroke) {
    context.strokeStyle = stroke.erase ? erase : ink;
    context.globalAlpha = stroke.erase ? 0.35 : 0.6;
    for (const run of liveRuns(stroke.stroke, source, camera)) {
      context.lineWidth = run.width;
      context.stroke(run.path);
    }
    context.globalAlpha = 1;
  }
  if (cursor) {
    const path = maskPath(camera, [disk(stamp(cursor.point, source, cursor.width))]);
    context.strokeStyle = label;
    context.lineWidth = 3;
    context.stroke(path);
    context.strokeStyle = cursor.erase ? erase : labelInk;
    context.lineWidth = 1;
    context.stroke(path);
  }
  context.restore();
}
