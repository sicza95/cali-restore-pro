import type { CalibrationAxis } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';
import { tokenColors } from './canvas-colors';
import { lineOnScreen } from './measure-geometry';
import type { MeasureLine, ScreenLine } from './measure-geometry';

export type PaintedLine = { axis: CalibrationAxis; line: ScreenLine; selected: boolean };

/** Scale lines with end ticks and endpoint handles, light on dark so they read on any photo. */
export function paintMeasure(context: CanvasRenderingContext2D, lines: PaintedLine[]) {
  const { label, labelInk } = tokenColors(context.canvas);
  context.lineCap = 'round';
  for (const { axis, line, selected } of lines) {
    const [[ax, ay], [bx, by]] = line;
    const path = new Path2D();
    path.moveTo(ax, ay);
    path.lineTo(bx, by);
    // Ticks across the line at both ends.
    for (const [x, y] of line) {
      if (axis === 'x') {
        path.moveTo(x, y - 9);
        path.lineTo(x, y + 9);
      } else {
        path.moveTo(x - 9, y);
        path.lineTo(x + 9, y);
      }
    }
    context.strokeStyle = label;
    context.lineWidth = selected ? 6 : 4;
    context.stroke(path);
    context.strokeStyle = labelInk;
    context.lineWidth = selected ? 3 : 1.5;
    context.stroke(path);
    if (!selected) continue;
    for (const [x, y] of line) {
      context.beginPath();
      context.arc(x, y, 7, 0, Math.PI * 2);
      context.fillStyle = labelInk;
      context.strokeStyle = label;
      context.lineWidth = 2;
      context.fill();
      context.stroke();
    }
  }
}

/** The lines to paint: the line being drawn or dragged replaces the line of its direction. */
export function measureLines(
  camera: Camera,
  lines: readonly MeasureLine[],
  selected: CalibrationAxis | undefined,
  preview?: { axis: CalibrationAxis; line: ScreenLine },
): PaintedLine[] {
  const painted = lines
    .filter(({ axis }) => axis !== preview?.axis)
    .map(({ axis, ...line }) => ({
      axis,
      line: lineOnScreen(camera, { axis, ...line }),
      selected: axis === selected,
    }));
  if (preview) painted.push({ ...preview, selected: true });
  return painted;
}
