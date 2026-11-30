import { createEffect, createSignal } from 'solid-js';
import type { PlanarSurface } from '../../../platform/projects/planar-types';
import type { SurfaceJournal } from '../../../platform/projects/surface-journal';
import { createCropDraft } from '../../editor/surface-editor/crop-mode/createCropDraft';
import type { SurfaceEditorMode } from '../../editor/surface-editor/types';

type Options = {
  state: () => PlanarSurface | undefined;
  journal: () => SurfaceJournal | undefined;
  save: (journal: SurfaceJournal, state?: PlanarSurface) => Promise<boolean>;
  busy: () => boolean;
  reference: () => string | undefined;
  mode: () => SurfaceEditorMode;
  setMode: (mode: SurfaceEditorMode) => void;
  closeDrawer: () => void;
};

/** Crop/Rectify: the autosaved draft, its panels, and the Apply, Discard or Stay prompt on leave. */
export function createCropMode(options: Options) {
  const { mode, setMode } = options;
  const crop = createCropDraft(options);
  const [adjustments, setAdjustments] = createSignal(true);
  const [focusedHandle, focusHandle] = createSignal<number>();
  const [leaving, setLeaving] = createSignal<{ next: () => void }>();
  const [reopened, setReopened] = createSignal<string>();
  // A crop draft saved before a reload reopens Crop/Rectify on its surface.
  createEffect(() => {
    const id = options.reference();
    const journal = options.journal();
    if (!id || !journal || id === reopened()) return;
    setReopened(id);
    if (journal.cropDraft && !journal.conflict) setMode('crop');
  });
  const input = () => (mode() === 'crop' ? crop.input() : undefined);
  const source = () => (mode() === 'crop' && input() ? options.state()?.source : undefined);

  function leave(next: () => void) {
    if (mode() !== 'crop' || (!crop.dirty() && !crop.pending())) {
      next();
      return;
    }
    options.closeDrawer();
    setLeaving({ next });
  }

  async function finish(action: 'apply' | 'discard', done?: () => void) {
    if (!(await crop[action]())) return;
    setLeaving(undefined);
    if (done) done();
    else if (action === 'apply') setMode('measure');
  }

  /** Enter applies and Escape discards while Crop/Rectify is open. */
  function key(event: KeyboardEvent) {
    if (mode() !== 'crop' || event.repeat) return false;
    if (event.key === 'Escape') {
      event.preventDefault();
      void finish('discard');
      return true;
    }
    if (
      event.key === 'Enter' &&
      event.target instanceof HTMLElement &&
      !event.target.closest('button, a, select, summary, textarea, [contenteditable]')
    ) {
      if (event.target instanceof HTMLInputElement) event.target.blur();
      event.preventDefault();
      void finish('apply');
      return true;
    }
    return false;
  }

  return {
    draft: crop,
    input,
    source,
    adjustments,
    setAdjustments,
    focusedHandle,
    focusHandle,
    leaving,
    stay: () => setLeaving(undefined),
    leave,
    finish,
    key,
  };
}
