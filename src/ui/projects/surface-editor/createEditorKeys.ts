import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import type { BrushTool } from '../../editor/surface-editor/brush-mode/createBrushMode';
import type { MeasureDraft } from '../../editor/surface-editor/measure-mode/createMeasureDraft';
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
  brush: (tool: BrushTool) => void;
};

/**
 * The editor's keyboard: B and E pick Brush and Eraser, Enter applies and Escape discards a brush
 * draft, Delete removes the selected scale line, and Ctrl/⌘+Z and Shift+Ctrl/⌘+Z (or Ctrl+Y)
 * undo and redo, stepping through a draft before the committed history.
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

  function history(event: KeyboardEvent) {
    if (event.altKey || (!event.ctrlKey && !event.metaKey)) return false;
    const key = event.key.toUpperCase();
    if (key !== 'Z' && key !== 'Y') return false;
    const redo = key === 'Y' || event.shiftKey;
    if (options.canStep(redo)) void model.step(redo);
    return true;
  }

  return (event: KeyboardEvent) => {
    if (event.defaultPrevented || options.blocked()) return;
    if (options.crop.key(event)) return;
    if (typing(event.target)) return;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
    if ((plain && (measureKey(event) || brushKey(event))) || history(event)) event.preventDefault();
  };
}
