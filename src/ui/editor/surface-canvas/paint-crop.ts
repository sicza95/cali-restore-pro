import { addRing } from './paint-path';
import { tokenColors } from './canvas-colors';
import { cropHandles } from './crop-geometry';
import type { Ring } from '../../../platform/projects/planar-types';

export function paintCrop(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  ring: Ring,
  focused?: number,
) {
  const { shade: backdrop, label, labelInk } = tokenColors(context.canvas);
  const outline = new Path2D();
  addRing(outline, ring);
  const shade = new Path2D(outline);
  shade.rect(0, 0, width, height);
  context.fillStyle = backdrop;
  context.fill(shade, 'evenodd');
  context.strokeStyle = label;
  context.lineWidth = 3;
  context.stroke(outline);
  context.strokeStyle = labelInk;
  context.lineWidth = 1;
  context.stroke(outline);

  cropHandles(ring).forEach(([x, y], index) => {
    context.beginPath();
    context.arc(x, y, index === focused ? 8 : index < 4 ? 5 : 4, 0, Math.PI * 2);
    context.strokeStyle = label;
    context.lineWidth = 2;
    context.fillStyle = labelInk;
    context.stroke();
    context.fill();
  });
}
