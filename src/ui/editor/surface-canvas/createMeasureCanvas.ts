import { createSignal } from 'solid-js';
import type { CalibrationAxis, Point } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';
import {
  dragLine,
  hitLine,
  insideCropOnScreen,
  keepInCrop,
  lineInSource,
  lineLength,
  lineOnScreen,
  minimumLineLength,
  snapLine,
} from './measure-geometry';
import type { LinePart, MeasureLine, ScreenLine } from './measure-geometry';

type Options = {
  camera: () => Camera | undefined;
  lines: () => readonly MeasureLine[];
  onSelect: (axis?: CalibrationAxis) => void;
  onLine: (line: MeasureLine, created: boolean) => void;
};

type Gesture = {
  camera: Camera;
  start: Point;
  axis?: CalibrationAxis;
  /** Set when an existing line is dragged by an endpoint or its body. */
  edit?: { part: LinePart; line: ScreenLine };
  candidate?: ScreenLine;
};

/**
 * Measure mode on the UI canvas: a drag on empty image draws a line that snaps horizontal or
 * vertical, and dragging a line's endpoint or body changes or moves it. Lines stay in the crop.
 */
export function createMeasureCanvas(options: Options) {
  const [preview, setPreview] = createSignal<{ axis: CalibrationAxis; line: ScreenLine }>();
  let active: Gesture | undefined;

  function grab(position: Point) {
    const view = options.camera();
    active = undefined;
    if (!view) return false;
    for (const line of options.lines()) {
      const screen = lineOnScreen(view, line);
      const part = hitLine(screen, position);
      if (!part) continue;
      active = { camera: view, start: position, axis: line.axis, edit: { part, line: screen } };
      options.onSelect(line.axis);
      return true;
    }
    if (!insideCropOnScreen(view, position)) return false;
    active = { camera: view, start: position };
    return true;
  }

  function move(position: Point) {
    const gesture = active;
    if (!gesture) return;
    const { camera: view, start, edit } = gesture;
    if (!edit) {
      const snapped = snapLine(start, position);
      gesture.axis = snapped.axis;
      gesture.candidate = [start, keepInCrop(view, snapped.line[1], start)];
    } else {
      const delta: Point = [position[0] - start[0], position[1] - start[1]];
      const moved = dragLine(edit.line, gesture.axis!, edit.part, delta);
      if (edit.part === 'body') {
        if (!moved.every((point) => insideCropOnScreen(view, point))) return;
        gesture.candidate = moved;
      } else {
        const index = edit.part === 'start' ? 0 : 1;
        const fixed = moved[1 - index]!;
        const point = keepInCrop(view, moved[index]!, fixed);
        gesture.candidate = index ? [fixed, point] : [point, fixed];
      }
    }
    setPreview({ axis: gesture.axis!, line: gesture.candidate });
  }

  function finish() {
    const gesture = active;
    active = undefined;
    setPreview(undefined);
    if (!gesture) return;
    const { candidate, axis, edit } = gesture;
    if (!candidate || !axis || lineLength(candidate) < minimumLineLength) {
      // A tap on empty image clears the selection.
      if (!edit) options.onSelect(undefined);
      return;
    }
    options.onLine(lineInSource(gesture.camera, axis, candidate), !edit);
  }

  function cancel() {
    active = undefined;
    setPreview(undefined);
  }

  const steps: Record<string, Point> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  /** Arrow keys move the selected line; with Alt they move its end, changing the length. */
  function key(event: KeyboardEvent, axis: CalibrationAxis | undefined) {
    const step = steps[event.key];
    const view = options.camera();
    const line = options.lines().find((row) => row.axis === axis);
    if (!step || !view || !line || active) return false;
    const size = event.shiftKey ? 10 : 1;
    const delta: Point = [step[0] * size, step[1] * size];
    const screen = lineOnScreen(view, line);
    const moved = dragLine(screen, line.axis, event.altKey ? 'end' : 'body', delta);
    event.preventDefault();
    if (!moved.every((point) => insideCropOnScreen(view, point))) return true;
    if (lineLength(moved) >= minimumLineLength)
      options.onLine(lineInSource(view, line.axis, moved), false);
    return true;
  }

  return { grab, move, finish, cancel, key, preview };
}
