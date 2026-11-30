import { project } from '../../../platform/projects/planar-matrix';
import type { Point as Pixel, SourceFrame } from '../../../platform/projects/planar-types';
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
import { center, distance } from '../drawing-review/drawing-viewport';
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
  model: () => DrawingReview;
  tools: () => DrawingTools;
  camera: () => Camera | undefined;
  source: () => SourceFrame | undefined;
  drawingMode: () => boolean;
  canDraw: () => boolean;
  ready: () => boolean;
  show: (camera: Camera) => void;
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
  const { canvas, camera, model, tools, show, preview, cursor } = options;
  const crop = () => options.crop?.();
  const measure = () => options.measure?.();
  const sketch = () => options.sketch?.();
  const navigate = (view: Camera) => {
    const editor = crop();
    if (editor) editor.navigate(view);
    else show(view);
  };
  const history = drawingGestureHistory((redo) => {
    if (crop() || options.step?.(redo)) return;
    void model().step(redo);
  });
  const touches = new Map<number, Point>();
  let gesture: Gesture | undefined;
  let navigating = false;

  // Reading the canvas rect on every move forces a layout after each DOM update (issue 158), so the
  // origin is cached until the canvas resizes or the page scrolls.
  let origin: { left: number; top: number } | undefined;
  const moved = () => (origin = undefined);
  const resized = new ResizeObserver(moved);
  resized.observe(canvas);
  window.addEventListener('resize', moved);
  window.addEventListener('scroll', moved, { capture: true, passive: true });

  function local(event: { clientX: number; clientY: number }): Point {
    origin ??= canvas.getBoundingClientRect();
    return { x: event.clientX - origin.left, y: event.clientY - origin.top };
  }

  function point(event: PointerEvent) {
    const view = camera();
    const source = options.source();
    if (!view || !source) return;
    try {
      const next = asPercent(project(view.cssToSource, pixel(local(event))), source);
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
    history.reset();
    crop()?.cancel();
    measure()?.cancel();
    sketch()?.cancel();
    clear();
    for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function capture(event: PointerEvent) {
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
  }

  function down(event: PointerEvent) {
    if (!options.ready() || event.button !== 0 || !camera()) return;
    const { pointerId: id, pointerType } = event;
    const touch = pointerType === 'touch';
    const position = local(event);
    if (touch) {
      if (gesture && !touches.has(gesture.id)) return;
      touches.set(id, position);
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
      const next = point(event);
      if (next) {
        const sample = { ...next, pressure: brushPressure(brush, event) };
        const stroke = { points: [sample], width: brush.width };
        gesture = { kind: 'ink', id, stroke };
        cursor(sample);
        preview(stroke);
      }
    }
    if (gesture && !touch) capture(event);
  }

  function pinch(view: Camera, event: PointerEvent, position: Point) {
    const before = Array.from(touches.values()).slice(0, 2);
    touches.set(event.pointerId, position);
    if (!navigating) return false;
    const after = Array.from(touches.values()).slice(0, 2);
    const factor =
      before.length === 2
        ? distance(after[0]!, after[1]!) / Math.max(1, distance(before[0]!, before[1]!))
        : 1;
    navigate(zoomAt(view, pixel(center(before)), factor, pixel(center(after))));
    return true;
  }

  function ink(stroke: BrushStroke, event: PointerEvent, penUp = false) {
    const next = point(event);
    const source = options.source();
    if (next && source) appendBrushSample(stroke, next, source, tools().brush(), event, penUp);
  }

  function move(event: PointerEvent) {
    const view = camera();
    if (!view || !options.ready()) return;
    const id = event.pointerId;
    const position = local(event);
    if (touches.has(id)) {
      history.move(id, position);
      if (pinch(view, event, position)) return;
    }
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
      navigate(panBy(view, [position.x - gesture.last.x, position.y - gesture.last.y]));
      gesture.last = position;
      return;
    }
    if (!options.canDraw() || (gesture && gesture.id !== id) || navigating) return;
    if (event.pointerType !== 'touch' || gesture?.kind === 'ink') {
      const next = point(event);
      cursor(next && { ...next, pressure: brushPressure(tools().brush(), event) });
    }
    if (gesture?.kind !== 'ink') return;
    const { stroke } = gesture;
    const coalesced = event.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event]) ink(stroke, sample);
    preview({ ...stroke, points: stroke.points.slice() });
  }

  function up(event: PointerEvent) {
    if (touches.delete(event.pointerId)) {
      history.move(event.pointerId, local(event));
      history.finish(touches.size, event.timeStamp, false);
    }
    if (!touches.size) {
      if (navigating) crop()?.finish();
      navigating = false;
    }
    const completed = gesture;
    if (completed?.id !== event.pointerId) return;
    if (completed.kind === 'crop' || completed.kind === 'pan') crop()?.finish();
    if (completed.kind === 'measure') measure()?.finish();
    if (completed.kind === 'sketch') sketch()?.finish();
    if (completed.kind === 'ink' && options.canDraw()) {
      const { stroke } = completed;
      ink(stroke, event, true);
      void tools().stroke(stroke.points, stroke.width);
    }
    clear();
    if (event.pointerType === 'mouse' && options.canDraw()) cursor(point(event));
  }

  function interrupted(event: PointerEvent) {
    if (touches.has(event.pointerId) || gesture?.id === event.pointerId) cancel();
  }

  function wheel(event: WheelEvent) {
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

  canvas.addEventListener('wheel', wheel, { passive: false });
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
      canvas.removeEventListener('wheel', wheel);
      resized.disconnect();
      window.removeEventListener('resize', moved);
      window.removeEventListener('scroll', moved, { capture: true });
      cancel();
    },
  };
}
