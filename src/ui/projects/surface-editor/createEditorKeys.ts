import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import type { BrushTool } from '../../editor/surface-editor/brush-mode/createBrushMode';
import type { MeasureDraft } from '../../editor/surface-editor/measure-mode/createMeasureDraft';
import type { PenMode } from '../../editor/surface-editor/pen-mode/createPenMode';
import type { SurfaceEditorMode } from '../../editor/surface-editor/types';

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  !!target.closest('input, select, textarea, summary, dialog, [contenteditable]');

type Options = {
  mode: () => SurfaceEditorMode;
  blocked: () => boolean;
  crop: { key: (event: KeyboardEvent) => boolean };
  measure: MeasureDraft;
  model: DrawingReview;
  canStep: (redo: boolean) => boolean;
  canBrush: () => boolean;
  pan: (active: boolean) => void;
  brush: (tool: BrushTool) => void;
  pen: PenMode;
  /** Steps the pen's sketch; false when it has nothing to step. */
  sketchStep: (redo: boolean) => boolean;
  openPen: () => void;
};

/**
 * The editor's keyboard: B, E and P pick Brush, Eraser and Pen; Enter applies and Escape discards
 * a brush draft or a path; Delete removes the selected scale line or path point; and Ctrl/Cmd+Z and
 * Shift+Ctrl/Cmd+Z (or Ctrl+Y) undo and redo, stepping through a draft before committed history.
 */
export function createEditorKeys(options: Options) {
  const { mode, measure, model } = options;

  function measureKey(event: KeyboardEvent) {
    if (mode() !== 'measure') return false;
    if ((event.key === 'Delete' || event.key === 'Backspace') && measure.selected()) {
      void measure.remove();
      return true;
    }
    if (event.key === 'Escape' && (measure.pending() || measure.selected())) {
      measure.discard();
      return true;
    }
    return false;
  }

  function brushKey(event: KeyboardEvent) {
    const key = event.key.toLowerCase();
    if ((key === 'b' || key === 'e') && options.canBrush()) {
      options.brush(key === 'b' ? 'brush' : 'eraser');
      return true;
    }
    if (mode() !== 'brush' || !model.draft()?.pending.length || model.busy()) return false;
    if (event.key === 'Enter') void model.commitDraft();
    else if (event.key === 'Escape') void model.discardDraft();
    else return false;
    return true;
  }

  function penKey(event: KeyboardEvent) {
    if (event.key.toLowerCase() === 'p' && options.canBrush()) {
      options.openPen();
      return true;
    }
    const { pen } = options;
    if (mode() !== 'pen' || !pen.active() || model.busy()) return false;
    if (event.key === 'Enter') void pen.apply();
    else if (event.key === 'Escape') pen.discard();
    else if (event.key === 'Delete' || event.key === 'Backspace') pen.deletePoint();
    else return false;
    return true;
  }

  function history(event: KeyboardEvent) {
    if (event.altKey || (!event.ctrlKey && !event.metaKey)) return false;
    const key = event.key.toUpperCase();
    if (key !== 'Z' && key !== 'Y') return false;
    const redo = key === 'Y' || event.shiftKey;
    if (!options.sketchStep(redo) && options.canStep(redo)) void model.step(redo);
    return true;
  }

  return (event: KeyboardEvent) => {
    if (event.defaultPrevented || options.blocked()) return;
    if (options.crop.key(event)) return;
    if (typing(event.target)) return;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
    const key = event.key.toLowerCase();
    if (plain && (key === 'h' || key === 'v') && (mode() === 'brush' || mode() === 'pen')) {
      options.pan(key === 'h');
      event.preventDefault();
      return;
    }
    const target = event.target;
    const canvas = target instanceof HTMLCanvasElement;
    if (plain && (event.key === 'Delete' || event.key === 'Backspace') && !canvas) return;
    if (
      plain &&
      event.key === 'Enter' &&
      target instanceof HTMLElement &&
      target.closest('button, a')
    )
      return;
    if ((plain && (measureKey(event) || brushKey(event) || penKey(event))) || history(event))
      event.preventDefault();
  };
}
