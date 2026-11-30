import { project } from '../../../platform/projects/planar-matrix';
import type { Point as Pixel, SourceFrame } from '../../../platform/projects/planar-types';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import { asPercent, insideRegion } from '../drawing-review/drawing-document';
import type { Mark, Point, Sketch } from '../drawing-review/types';
import type { Camera } from './camera';
import { nearestNode, nodeRadius, sketchOnScreen } from './paint-sketch';

/** Handles mirrors a point's two controls; Single moves one control on its own. */
export type SketchEditMode = 'points' | 'move' | 'handles' | 'single';
type Control = 'pull' | 'in' | 'out' | 'legacy';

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
  control?: Control;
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
 * dragging a node moves it; in Handles mode a drag from a node pulls out mirrored in and out
 * controls, and in Single mode each control moves on its own; Move drags the whole sketch. With no sketch, a tap on an applied path's node opens that path for editing.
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
    const begin = (kind: Gesture['kind'], control?: Control) => {
      gesture = { kind, control, start: at, last: at, origin: sketch };
      return true;
    };
    const mode = options.editMode();
    if (mode === 'move' && sketch.points.length) return begin('move');
    const handles = mode === 'handles' || mode === 'single';
    const selected = sketch.points[sketch.index];
    const near = (control?: { x: number; y: number }) =>
      !!control && distance(sketchOnScreen(view, source, control), at) <= nodeRadius;
    if (handles && selected) {
      if (near(selected.out)) return begin('handle', 'out');
      if (near(selected.in)) return begin('handle', 'in');
      if (near(selected.handle)) return begin('handle', 'legacy');
    }
    const index = nearestNode(view, source, sketch.points, at);
    if (index !== undefined) {
      tools.setSketch({ ...sketch, index });
      return handles ? begin('handle', 'pull') : begin('node');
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
        ...(p.in && { in: { x: p.in.x + dx, y: p.in.y + dy } }),
        ...(p.out && { out: { x: p.out.x + dx, y: p.out.y + dy } }),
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
    } else if (current.kind === 'handle') moveControl(current.control!, next);
    else tools.updatePoint({ x: next.x, y: next.y });
  }

  /** Moves a control of the selected point; in Handles mode its partner mirrors it. */
  function moveControl(control: Control, to: Point) {
    const tools = options.tools();
    const node = tools.node();
    if (!node) return;
    const at = { x: to.x, y: to.y };
    if (control === 'legacy') {
      tools.updatePoint({ handle: at });
      return;
    }
    const mirror = { x: 2 * node.x - to.x, y: 2 * node.y - to.y };
    const mirrored = options.editMode() === 'handles';
    if (control === 'in')
      tools.updatePoint({ in: at, ...(mirrored && { out: mirror }), handle: undefined });
    else tools.updatePoint({ out: at, ...(mirrored && { in: mirror }), handle: undefined });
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
