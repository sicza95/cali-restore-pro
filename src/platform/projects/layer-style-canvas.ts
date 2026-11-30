import { layerPatternGeometry } from './layer-pattern-geometry';
import type { layerPaint } from './layer-style';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Paint = ReturnType<typeof layerPaint>;

function layerPattern(context: Context, color: string, pattern: Paint['pattern']) {
  const { spacing, type, stroke } = pattern;
  const size = Math.ceil(spacing * 4);
  const tile =
    typeof OffscreenCanvas === 'undefined'
      ? document.createElement('canvas')
      : new OffscreenCanvas(size, size);
  if (tile.width !== size) tile.width = size;
  if (tile.height !== size) tile.height = size;
  const ink = tile.getContext('2d') as Context | null;
  if (!ink) return;
  const scale = size / spacing;
  ink.scale(scale, scale);
  ink.strokeStyle = ink.fillStyle = color;
  const shape = layerPatternGeometry(type, spacing, stroke);
  if (shape.path) {
    ink.lineWidth = stroke;
    ink.stroke(new Path2D(shape.path));
  }
  if (shape.dot) {
    ink.beginPath();
    ink.arc(spacing / 2, spacing / 2, shape.dot, 0, Math.PI * 2);
    ink.fill();
  }
  const repeat = context.createPattern(tile, 'repeat');
  repeat?.setTransform(new DOMMatrix().scale(1 / scale));
  return repeat;
}

export function paintLayerStyle(
  context: Context,
  path: Path2D,
  paint: Paint,
  paintLegacyPattern: () => void,
) {
  context.save();
  context.fillStyle = context.strokeStyle = paint.color;
  if (paint.fill) {
    context.globalAlpha = paint.fill;
    context.fill(path);
  }
  if (paint.pattern.opacity) {
    context.globalAlpha = paint.pattern.opacity;
    if (paint.pattern.legacy) paintLegacyPattern();
    else {
      const repeat = layerPattern(context, paint.color, paint.pattern);
      if (repeat) {
        context.fillStyle = repeat;
        context.fill(path);
      }
    }
  }
  if (paint.outline.opacity) {
    context.globalAlpha = paint.outline.opacity;
    context.lineWidth = paint.outline.stroke;
    context.stroke(path);
  }
  context.restore();
}
