import { batch } from 'solid-js';
import { project } from '../../../platform/projects/planar-matrix';
import type { Point as Pixel, SourceFrame } from '../../../platform/projects/planar-types';
import { deferVaultBackgroundWork } from '../../../platform/vault/background-work';
import { appendBrushSample, brushPressure } from '../drawing-review/brush-samples';
import type { BrushStroke } from '../drawing-review/brush-samples';
import {
  wheelAction,
  wheelDelta,
  wheelFactor,
  zoomKey,
  zoomStep,
} from '../drawing-review/canvas-zoom';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import { asPercent, insideRegion } from '../drawing-review/drawing-document';
import { drawingGestureHistory } from '../drawing-review/drawing-gesture-history';
import { distance } from '../drawing-review/drawing-viewport';
import type { Point } from '../drawing-review/types';
import { boundsCenter, panBy, zoomAt } from './camera';
import type { Camera } from './camera';
import type { SurfaceZoomRequest } from './types';

type Gesture =
  | { kind: 'ink'; id: number; stroke: BrushStroke }
  | { kind: 'pan'; id: number; last: Point }
  | { kind: 'crop'; id: number }
  | { kind: 'measure'; id: number }
  | { kind: 'sketch'; id: number };

type PointerOptions = {
  canvas: HTMLCanvasElement;
  surface: HTMLDivElement;
  model: () => DrawingReview;
  tools: () => DrawingTools;
  camera: () => Camera | undefined;
  source: () => SourceFrame | undefined;
  drawingMode: () => boolean;
  canDraw: () => boolean;
  ready: () => boolean;
  show: (camera: Camera) => void;
  moveCamera: (camera: Camera) => void;
  finishCamera: () => void;
  fit: () => void;
  preview: (stroke?: BrushStroke) => void;
  cursor: (point?: Point) => void;
  crop?: () =>
    | Pick<
        ReturnType<typeof import('./createCropCanvas').createCropCanvas>,
        'grab' | 'move' | 'cancel' | 'finish' | 'navigate' | 'wheel'
      >
    | undefined;
  measure?: () =>
    | Pick<
        ReturnType<typeof import('./createMeasureCanvas').createMeasureCanvas>,
        'grab' | 'move' | 'cancel' | 'finish'
      >
    | undefined;
  sketch?: () =>
    | Pick<
        ReturnType<typeof import('./createSketchCanvas').createSketchCanvas>,
        'grab' | 'move' | 'cancel' | 'finish'
      >
    | undefined;
  /** Steps a draft the canvas does not own, such as a sketch; true when it handled the step. */
  step?: (redo: boolean) => boolean;
};

const pixel = ({ x, y }: Point): Pixel => [x, y];

export function createSurfacePointer(options: PointerOptions) {
  const { canvas, surface, camera, model, tools, show, preview, cursor, moveCamera, finishCamera } =
    options;
  const crop = () => options.crop?.();
  const measure = () => options.measure?.();
  const sketch = () => options.sketch?.();
  const navigate = (view: Camera, move = false) => {
    const editor = crop();
    if (editor) editor.navigate(view);
    else if (move) moveCamera(view);
    else show(view);
  };
  const history = drawingGestureHistory((redo) => {
    if (crop() || options.step?.(redo)) return;
    void model().step(redo);
  });
  const touches = new Map<number, Point>();
  let gesture: Gesture | undefined;
  let navigating = false;
  let resumeBackground: (() => void) | undefined;

  function updateBackground() {
    if (gesture || touches.size) resumeBackground ??= deferVaultBackgroundWork();
    else {
      resumeBackground?.();
      resumeBackground = undefined;
    }
  }

  // Reading the canvas rect on every move forces a layout after each DOM update (issue 158), so the
  // origin is cached until the canvas resizes or the page scrolls.
  let origin: { left: number; top: number } | undefined;
  const moved = () => (origin = undefined);
  const resized = new ResizeObserver(moved);
  resized.observe(surface);
  window.addEventListener('resize', moved);
  window.addEventListener('scroll', moved, { capture: true, passive: true });

  function local(event: { clientX: number; clientY: number }): Point {
    origin ??= surface.getBoundingClientRect();
    return { x: event.clientX - origin.left, y: event.clientY - origin.top };
  }

  function point(position: Point) {
    const view = camera();
    const source = options.source();
    if (!view || !source) return;
    try {
      const next = asPercent(project(view.cssToSource, pixel(position)), source);
      if (insideRegion(next, source, view.frame.crop) && model().contains(next)) return next;
    } catch {
      // The inverse can have a horizon off the prepared image.
    }
  }

  function clear() {
    gesture = undefined;
    preview();
    cursor();
  }

  function cancel() {
    const captured = [...touches.keys()];
    if (gesture) captured.push(gesture.id);
    touches.clear();
    navigating = false;
    finishCamera();
    history.reset();
    crop()?.cancel();
    measure()?.cancel();
    sketch()?.cancel();
    clear();
    updateBackground();
    for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function capture(event: PointerEvent) {
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
  }

  function down(event: PointerEvent) {
    if (event.target !== canvas && event.target !== surface) return;
    if (!options.ready() || event.button !== 0 || !camera()) return;
    const { pointerId: id, pointerType } = event;
    const touch = pointerType === 'touch';
    const position = local(event);
    if (touch) {
      if (gesture && !touches.has(gesture.id)) return;
      touches.set(id, position);
      updateBackground();
      history.start(id, position, touches.size, event.timeStamp);
      capture(event);
      if (touches.size > 1) {
        if (gesture?.kind === 'crop') crop()?.cancel();
        if (gesture?.kind === 'measure') measure()?.cancel();
        if (gesture?.kind === 'sketch') sketch()?.cancel();
        clear();
        navigating = true;
      }
      if (navigating) return;
    } else if (gesture || touches.size) {
      return;
    }

    const brush = tools().brush();
    if (crop()?.grab(pixel(position))) {
      gesture = { kind: 'crop', id };
    } else if (measure()?.grab(pixel(position))) {
      cursor();
      gesture = { kind: 'measure', id };
    } else if ((!touch || brush.finger) && sketch()?.grab(pixel(position))) {
      cursor();
      gesture = { kind: 'sketch', id };
    } else if (
      measure() ||
      sketch() ||
      crop() ||
      tools().tool() === 'hand' ||
      (touch && (!brush.finger || !options.canDraw()))
    ) {
      cursor();
      gesture = { kind: 'pan', id, last: position };
    } else if (options.canDraw()) {
      const next = point(position);
      if (next) {
        const sample = { ...next, pressure: brushPressure(brush, event) };
        const stroke = { points: [sample], width: brush.width };
        gesture = { kind: 'ink', id, stroke };
        cursor(sample);
        preview(stroke);
      }
    }
    if (gesture && !touch) capture(event);
    updateBackground();
  }

  function moveTouch(view: Camera, id: number, position: Point, before: Point) {
    touches.set(id, position);
    history.move(id, position);
    if (!navigating) return false;
    const ids = touches.keys();
    const first = ids.next().value;
    const second = ids.next().value;
    if (second === undefined) {
      navigate(panBy(view, [position.x - before.x, position.y - before.y]), true);
    } else if (id === first || id === second) {
      const other = touches.get(id === first ? second : first!)!;
      const factor = distance(position, other) / Math.max(1, distance(before, other));
      navigate(
        zoomAt(view, [(before.x + other.x) / 2, (before.y + other.y) / 2], factor, [
          (position.x + other.x) / 2,
          (position.y + other.y) / 2,
        ]),
        true,
      );
    }
    return true;
  }

  function ink(stroke: BrushStroke, event: PointerEvent, next: Point | undefined, penUp = false) {
    const source = options.source();
    if (next && source) appendBrushSample(stroke, next, source, tools().brush(), event, penUp);
  }

  function move(event: PointerEvent) {
    const view = camera();
    if (!view || !options.ready()) return;
    const id = event.pointerId;
    const position = local(event);
    const before = touches.get(id);
    if (before && moveTouch(view, id, position, before)) return;
    if (gesture?.id === id && gesture.kind === 'crop') {
      crop()?.move(pixel(position));
      return;
    }
    if (gesture?.id === id && gesture.kind === 'measure') {
      measure()?.move(pixel(position));
      return;
    }
    if (gesture?.id === id && gesture.kind === 'sketch') {
      sketch()?.move(pixel(position));
      return;
    }
    if (gesture?.id === id && gesture.kind === 'pan') {
      navigate(panBy(view, [position.x - gesture.last.x, position.y - gesture.last.y]), true);
      gesture.last = position;
      return;
    }
    if (!options.canDraw() || (gesture && gesture.id !== id) || navigating) return;
    const current = gesture?.kind === 'ink' ? gesture.stroke : undefined;
    if (event.pointerType === 'touch' && !current) return;
    const next = point(position);
    batch(() => {
      cursor(next && { ...next, pressure: brushPressure(tools().brush(), event) });
      if (!current) return;
      const coalesced = event.getCoalescedEvents?.();
      const last = current.points.at(-1);
      if (coalesced?.length) {
        for (const sample of coalesced) ink(current, sample, point(local(sample)));
      } else {
        ink(current, event, next);
      }
      if (current.points.at(-1) !== last) preview({ ...current, points: current.points.slice() });
    });
  }

  function up(event: PointerEvent) {
    if (touches.delete(event.pointerId)) {
      history.move(event.pointerId, local(event));
      history.finish(touches.size, event.timeStamp, false);
    }
    if (!touches.size) {
      if (navigating) {
        crop()?.finish();
        finishCamera();
      }
      navigating = false;
    }
    const completed = gesture;
    if (completed?.id !== event.pointerId) {
      updateBackground();
      return;
    }
    if (completed.kind === 'crop' || completed.kind === 'pan') crop()?.finish();
    if (completed.kind === 'pan') finishCamera();
    if (completed.kind === 'measure') measure()?.finish();
    if (completed.kind === 'sketch') sketch()?.finish();
    if (completed.kind === 'ink' && options.canDraw()) {
      const { stroke } = completed;
      ink(stroke, event, point(local(event)), true);
      void tools().stroke(stroke.points, stroke.width);
    }
    clear();
    updateBackground();
    if (event.pointerType === 'mouse' && options.canDraw()) cursor(point(local(event)));
  }

  function interrupted(event: PointerEvent) {
    if (touches.has(event.pointerId) || gesture?.id === event.pointerId) cancel();
  }

  function wheel(event: WheelEvent) {
    if (event.target !== canvas && event.target !== surface) return;
    const view = camera();
    if (!view || !options.ready() || event.defaultPrevented) return;
    const action = wheelAction(event, view.zoom);
    if (action === 'page') return;
    event.preventDefault();
    if (gesture || touches.size) return;
    cursor();
    const delta = wheelDelta(event, view.height);
    const next =
      action === 'zoom'
        ? zoomAt(view, pixel(local(event)), wheelFactor(delta.y))
        : panBy(view, [-delta.x, -delta.y]);
    const editor = crop();
    if (editor) editor.wheel(next);
    else show(next);
  }

  function zoom(change: SurfaceZoomRequest['action']) {
    const view = camera();
    if (!view) return;
    cancel();
    if (change === 'fit') options.fit();
    else {
      navigate(zoomAt(view, boundsCenter(view.visible), change === 'in' ? zoomStep : 1 / zoomStep));
      crop()?.finish();
    }
  }

  function key(event: KeyboardEvent) {
    if (event.target !== canvas || !options.ready() || event.defaultPrevented) return;
    const change = zoomKey(event);
    if (change) {
      event.preventDefault();
      zoom(change === 'fit' ? 'fit' : change > 1 ? 'in' : 'out');
    } else if (
      (event.ctrlKey || event.metaKey) &&
      !crop() &&
      !event.altKey &&
      event.key.toLowerCase() === 'z'
    ) {
      event.preventDefault();
      cancel();
      if (!options.step?.(event.shiftKey)) void model().step(event.shiftKey);
    } else if (event.key === 'Enter' && options.drawingMode() && model().draft()?.pending.length) {
      event.preventDefault();
      cancel();
      void model().commitDraft();
    } else if (
      event.key === 'Escape' &&
      !crop() &&
      (gesture || touches.size || (options.drawingMode() && model().draft()))
    ) {
      event.preventDefault();
      event.stopPropagation();
      const hadGesture = !!gesture || touches.size > 0;
      cancel();
      if (!hadGesture) void model().discardDraft();
    }
  }

  surface.addEventListener('wheel', wheel, { passive: false });
  return {
    cancel,
    down,
    move,
    up,
    interrupted,
    leave: () => {
      if (gesture?.kind !== 'ink') cursor();
    },
    key,
    zoom,
    dispose: () => {
      surface.removeEventListener('wheel', wheel);
      resized.disconnect();
      window.removeEventListener('resize', moved);
      window.removeEventListener('scroll', moved, { capture: true });
      cancel();
    },
  };
}
