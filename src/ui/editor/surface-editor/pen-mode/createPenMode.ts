import { createSignal } from 'solid-js';
import type { DrawingTools } from '../../drawing-review/createDrawingTools';
import type { Mark, Shape, Sketch, Tool } from '../../drawing-review/types';
import type { SketchEditMode } from '../../surface-canvas/createSketchCanvas';

export type PenKind = 'pen' | 'rectangle' | 'ellipse' | 'line';
type Step = { sketch: Sketch; tool: Tool; shape: Shape };

/**
 * Pen/Shape mode on top of the drawing tools. Rectangles and ellipses become editable paths once
 * drawn, and every point, handle or move edit can be undone inside the sketch before the
 * committed history.
 */
export function createPenMode(tools: DrawingTools, findMark?: (id: number) => Mark | undefined) {
  const [kind, setKind] = createSignal<PenKind>('pen');
  const [editMode, setEditMode] = createSignal<SketchEditMode>('points');
  const [past, setPast] = createSignal<Step[]>([]);
  const [future, setFuture] = createSignal<Step[]>([]);
  let pendingMark: Mark | undefined;
  const [leaving, setLeaving] = createSignal<{ next: () => void }>();
  const snapshot = (sketch = tools.sketch()): Step => ({
    sketch,
    tool: tools.tool(),
    shape: tools.shape(),
  });
  const clearHistory = () => {
    setPast([]);
    setFuture([]);
  };

  function activate(next: PenKind) {
    if (next === 'pen') tools.activate('pen');
    else {
      tools.activate('shape');
      tools.setShape(next);
    }
    tools.reset();
  }

  function restore(step: Step) {
    if (tools.tool() !== step.tool) tools.activate(step.tool);
    tools.setShape(step.shape);
    tools.setSketch(step.sketch);
  }

  /** After an apply or discard, the rail's tool draws the next mark. */
  function finished() {
    clearHistory();
    activate(kind());
    setEditMode('points');
  }

  /** Runs `next`, or first asks Apply, Discard or Stay while a path is unapplied. */
  function guard(next: () => void) {
    if (!tools.sketch().points.length) next();
    else setLeaving({ next });
  }

  async function settle(action: 'apply' | 'discard') {
    const pending = leaving();
    if (action === 'apply') {
      await tools.apply();
      if (tools.sketch().points.length) return;
    }
    setLeaving(undefined);
    finished();
    pending?.next();
  }

  return {
    kind,
    leaving,
    guard,
    stay: () => setLeaving(undefined),
    settle,
    editMode,
    setEditMode,
    select(next: PenKind) {
      setKind(next);
      clearHistory();
      activate(next);
      setEditMode('points');
    },
    record(sketch: Sketch) {
      setPast([...past(), snapshot(sketch)]);
      setFuture([]);
    },
    /** A drawn rectangle or ellipse becomes a closed path whose points can be edited. */
    created() {
      if (tools.tool() !== 'shape' || tools.shape() === 'line') return;
      const { points } = tools.previewMark();
      tools.activate('pen');
      tools.setSketch({ points, closed: true, index: 0 });
    },
    edit(mark: Mark) {
      tools.activate('nodes');
      if (tools.resolve()) {
        pendingMark = mark;
        return;
      }
      clearHistory();
      tools.edit(mark);
      setEditMode('points');
    },
    resolving: tools.resolve,
    async resolve(choice: 'commit' | 'discard' | 'cancel') {
      const current = pendingMark;
      const resolved = await tools.resolveDraft(choice);
      if (resolved) {
        pendingMark = undefined;
        const mark = current && (findMark ? findMark(current.id) : current);
        if (mark) {
          clearHistory();
          tools.edit(mark);
          setEditMode('points');
        }
      } else if (choice === 'cancel') pendingMark = undefined;
    },
    canStep: (redo: boolean) => (redo ? future() : past()).length > 0,
    step(redo: boolean) {
      const from = redo ? future() : past();
      const previous = from.at(-1);
      if (!previous) return false;
      const current = snapshot();
      if (redo) {
        setFuture(from.slice(0, -1));
        setPast([...past(), current]);
      } else {
        setPast(from.slice(0, -1));
        setFuture([...future(), current]);
      }
      restore(previous);
      return true;
    },
    deletePoint() {
      if (!tools.sketch().points.length) return;
      setPast([...past(), snapshot()]);
      setFuture([]);
      tools.deletePoint();
    },
    toggleClosed() {
      setPast([...past(), snapshot()]);
      setFuture([]);
      tools.setSketch({ ...tools.sketch(), closed: !tools.sketch().closed });
    },
    async apply() {
      await tools.apply();
      if (!tools.sketch().points.length) finished();
    },
    discard: finished,
    active: () => tools.sketch().points.length > 0,
  };
}

export type PenMode = ReturnType<typeof createPenMode>;
