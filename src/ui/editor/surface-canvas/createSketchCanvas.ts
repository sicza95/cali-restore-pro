import { project } from '../../../platform/projects/planar-matrix';
import type { Point as Pixel, SourceFrame } from '../../../platform/projects/planar-types';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import { asPercent, insideRegion } from '../drawing-review/drawing-document';
import type { Mark, Point, Sketch } from '../drawing-review/types';
import type { Camera } from './camera';
import { nearestNode, nodeRadius, sketchOnScreen } from './paint-sketch';

export type SketchEditMode = 'points' | 'move' | 'handles';

type Options = {
  camera: () => Camera | undefined;
  source: () => SourceFrame | undefined;
  tools: () => DrawingTools;
  model: () => DrawingReview;
  editMode: () => SketchEditMode;
  /** Called before each edit with the sketch it changes, for undo inside the draft. */
  record: (sketch: Sketch) => void;
  /** A rectangle or ellipse was drawn; it becomes an editable path. */
  created: () => void;
  /** An applied mark was picked for editing. */
  editMark: (mark: Mark) => void;
};

type Gesture = {
  kind: 'add' | 'create' | 'node' | 'handle' | 'move';
  start: Pixel;
  last: Pixel;
  origin: Sketch;
};

const editable = (mark: Mark) =>
  mark.action === 'path' ||
  mark.action === 'shape' ||
  (mark.action === 'stroke' && mark.points.length === 2);
const distance = (a: Pixel, b: Pixel) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Pen/Shape on the UI canvas. A drag draws a rectangle, ellipse or line; a tap adds a pen point;
 * dragging a node moves it, and in Handles mode pulls out its curve handle; Move drags the whole
 * sketch. With no sketch, a tap on an applied path's node opens that path for editing.
 */
export function createSketchCanvas(options: Options) {
  let gesture: Gesture | undefined;

  function point(screen: Pixel): Point | undefined {
    const view = options.camera();
    const source = options.source();
    if (!view || !source) return;
    try {
      const next = asPercent(project(view.cssToSource, screen), source);
      if (insideRegion(next, source, view.frame.crop) && options.model().contains(next))
        return next;
    } catch {
      // The inverse can have a horizon off the prepared image.
    }
  }

  function hitMark(view: Camera, source: SourceFrame, at: Pixel) {
    return options
      .model()
      .layer()
      .marks.filter(editable)
      .find((mark) => nearestNode(view, source, mark.points, at) !== undefined);
  }

  function grab(at: Pixel) {
    const view = options.camera();
    const source = options.source();
    const tools = options.tools();
    gesture = undefined;
    if (!view || !source || !tools.sketching()) return false;
    const sketch = tools.sketch();
    const begin = (kind: Gesture['kind']) => {
      gesture = { kind, start: at, last: at, origin: sketch };
      return true;
    };
    if (options.editMode() === 'move' && sketch.points.length) return begin('move');
    const selected = sketch.points[sketch.index];
    if (
      options.editMode() === 'handles' &&
      selected?.handle &&
      distance(sketchOnScreen(view, source, selected.handle), at) <= nodeRadius
    )
      return begin('handle');
    const index = nearestNode(view, source, sketch.points, at);
    if (index !== undefined) {
      tools.setSketch({ ...sketch, index });
      return begin(options.editMode() === 'handles' ? 'handle' : 'node');
    }
    if (!sketch.points.length) {
      const mark = hitMark(view, source, at);
      if (mark) {
        options.editMark(mark);
        return true;
      }
    }
    const next = point(at);
    if (!next || tools.tool() === 'nodes') return false;
    if (tools.tool() !== 'shape') return begin('add');
    begin('create');
    tools.setSketch({ points: [next, next], closed: false, index: 1 });
    return true;
  }

  function move(at: Pixel) {
    const current = gesture;
    if (!current || current.kind === 'add') return;
    const tools = options.tools();
    if (current.kind === 'move') {
      const from = point(current.start);
      const to = point(at);
      if (!from || !to) return;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const shift = (p: Point): Point => ({
        ...p,
        x: p.x + dx,
        y: p.y + dy,
        ...(p.handle && { handle: { x: p.handle.x + dx, y: p.handle.y + dy } }),
      });
      tools.setSketch({ ...current.origin, points: current.origin.points.map(shift) });
      current.last = at;
      return;
    }
    const next = point(at);
    if (!next || distance(current.start, at) <= 3) return;
    current.last = at;
    if (current.kind === 'create') {
      const sketch = tools.sketch();
      tools.setSketch({ ...sketch, points: [sketch.points[0]!, next], index: 1 });
    } else if (current.kind === 'handle') tools.updatePoint({ handle: { x: next.x, y: next.y } });
    else tools.updatePoint({ x: next.x, y: next.y });
  }

  function finish() {
    const current = gesture;
    gesture = undefined;
    if (!current) return;
    const tools = options.tools();
    if (current.kind === 'add') {
      const next = point(current.start);
      if (!next) return;
      options.record(current.origin);
      tools.place(next);
      return;
    }
    if (distance(current.start, current.last) <= 3) {
      // A tap on a node only selects it; a tap with Shape draws nothing.
      if (current.kind === 'create') tools.setSketch(current.origin);
      return;
    }
    options.record(current.origin);
    if (current.kind === 'create') options.created();
  }

  function cancel() {
    if (gesture) options.tools().setSketch(gesture.origin);
    gesture = undefined;
  }

  return { grab, move, finish, cancel };
}
