import type { Mask, PlanarSurface } from '../../../platform/projects/planar-types';
import type { Layer } from '../drawing-review/types';
import type { Camera } from './camera';
import { maskPath } from './paint-path';

export function visibleMaskLayers(layers: Layer[]) {
  const children = new Map<number, Layer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parent) ?? [];
    siblings.push(layer);
    children.set(layer.parent, siblings);
  }
  const ordered = (parent: number): Layer[] =>
    (children.get(parent) ?? []).flatMap((layer) => {
      if (!layer.visible) return [];
      return layer.kind === 'folder' ? ordered(layer.id) : [layer];
    });
  return ordered(0);
}

type PaintedMask = { layer: Layer; mask: Mask };

export function committedMasks(state: PlanarSurface, layers: Layer[]): PaintedMask[] {
  // commitDrawing caches the drawMask results in these fields, including legacy base masks.
  const masks = new Map(state.layers.map(({ id, mask }) => [id, mask]));
  return layers.flatMap((layer) => {
    const mask = layer.kind === 'master' ? state.master : masks.get(layer.key ?? String(layer.id));
    return mask?.length ? [{ layer, mask }] : [];
  });
}

function hatch(context: CanvasRenderingContext2D, path: Path2D, width: number, height: number) {
  context.save();
  context.clip(path);
  const stripes = new Path2D();
  for (let x = -height; x < width; x += 8) {
    stripes.moveTo(x, 0);
    stripes.lineTo(x + height, height);
  }
  context.stroke(stripes);
  context.restore();
}

export function paintMasks(
  context: CanvasRenderingContext2D,
  camera: Camera,
  masks: PaintedMask[],
) {
  for (const { layer, mask } of masks) {
    const path = maskPath(camera, mask);
    context.save();
    context.globalAlpha = layer.opacity / 100;
    context.fillStyle = context.strokeStyle = layer.color;
    context.lineWidth = 1;
    if (layer.fill === 'solid') context.fill(path);
    if (layer.fill === 'hatch') hatch(context, path, camera.width, camera.height);
    if (layer.outline) context.stroke(path);
    context.restore();
  }
}
