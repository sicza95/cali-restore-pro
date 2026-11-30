import { createEffect, createMemo, createSignal, createUniqueId, Show, untrack } from 'solid-js';
import { drawingFrame } from '../../platform/projects/drawing-region';
import type { Units } from '../../platform/projects/types';
import { drawingCopy } from '../editor/drawing-review/copy';
import { createDrawingReview } from '../editor/drawing-review/createDrawingReview';
import { historyLabel } from '../editor/drawing-review/DrawingHistory';
import { createDrawingTools } from '../editor/drawing-review/createDrawingTools';
import { drawingSaveState } from '../editor/drawing-review/workspace-props';
import { SurfaceCanvas } from '../editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../editor/surface-canvas/types';
import { modeButtons } from '../editor/surface-editor/constants';
import { surfaceEditorCopy } from '../editor/surface-editor/copy';
import { CropActions, CropAdjustments } from '../editor/surface-editor/crop-mode/CropControls';
import { CropLeaveDialog } from '../editor/surface-editor/crop-mode/CropLeaveDialog';
import { cropCopy } from '../editor/surface-editor/crop-mode/copy';
import { createMeasureDraft } from '../editor/surface-editor/measure-mode/createMeasureDraft';
import { measureCopy } from '../editor/surface-editor/measure-mode/copy';
import {
  MeasureBar,
  MeasureLengthField,
  systemUnits,
} from '../editor/surface-editor/measure-mode/MeasureControls';
import { SurfaceEditor } from '../editor/surface-editor/SurfaceEditor';
import type { Insets, SurfaceEditorMode, SurfaceEditorPanel } from '../editor/surface-editor/types';
import { projectHref, surfaceEditorHref } from '../router/routes';
import { createSurfaceWorkspaceData } from './createSurfaceWorkspaceData';
import { createWorkingBitmap } from './createWorkingBitmap';
import { createCropMode } from './surface-editor/createCropMode';
import { createEditorSurface } from './surface-editor/createEditorSurface';
import { SurfaceHistoryPanel, SurfaceLayersPanel } from './surface-editor/SurfaceEditorPanels';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';
import { SurfaceRecoveryNotice } from './SurfaceRecoveryNotice';
import { SurfaceImageMode } from './SurfaceImageMode';
import { surfaceCopy } from './surface-copy';
import '../components.css';
import '../editor/drawing-review/styles.css';
import './surface-styles.css';

const allModes = modeButtons.map(({ id }) => id);
const imageOnly = ['image'] as const;
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('input, select, textarea, [contenteditable]');

export function SurfaceEditorPage(props: SurfaceWorkspaceProps & { synced: boolean }) {
  const data = createSurfaceWorkspaceData(props);
  const { reference, recovery } = data;
  const { state, loading, online } = createEditorSurface(props, data);
  const c = () => surfaceEditorCopy[props.language];
  const draw = createMemo(() => drawingCopy(props.language));
  const back = () => projectHref(props.project.id, props.surface.id);
  const helpId = createUniqueId();
  const [selectedMode, setMode] = createSignal<SurfaceEditorMode>(
    untrack(reference) ? 'brush' : 'image',
  );
  const mode = () => (reference() ? selectedMode() : 'image');
  const [panel, setPanel] = createSignal<SurfaceEditorPanel>();
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();

  const model = createDrawingReview({
    state,
    region: () => {
      const surface = state();
      if (surface) return drawingFrame(surface, surface.source).region;
    },
    journal: recovery.journal,
    save: recovery.save,
    busy: () => props.busy,
  });
  const editorBusy = () => props.busy || model.busy();
  const crop = createCropMode({
    state,
    journal: recovery.journal,
    save: recovery.save,
    busy: editorBusy,
    reference: () => reference()?.id,
    mode,
    setMode,
    closeDrawer: () => setDrawerOpen(false),
  });
  const inherited = (): Units => props.object.units ?? props.project.settings.units;
  const system = () => props.surface.units;
  const measure = createMeasureDraft({
    state,
    journal: recovery.journal,
    save: recovery.save,
    busy: editorBusy,
    defaultUnit: () => ((system() ?? inherited()) === 'imperial' ? 'in' : 'cm'),
  });
  async function setSystem(next: Units | null) {
    const saved = await props.onRun(() => data.saveSurface({ units: next }));
    const units = systemUnits[next ?? inherited()];
    if (saved && !units.includes(measure.unit()))
      await measure.setUnit(units.includes('cm') ? 'cm' : 'in');
  }

  function selectMode(next: SurfaceEditorMode) {
    if (mode() === next) return;
    if (mode() === 'crop' && next === 'measure') {
      void crop.finish('apply');
      return;
    }
    crop.leave(() => {
      if (next === 'image') setPanel(undefined);
      if (next === 'crop') crop.setAdjustments(true);
      measure.discard();
      setMode(next);
    });
  }
  const tools = createDrawingTools(model, () => undefined);
  // Brush/Eraser mode drives the brush tools; other modes keep the canvas navigable only.
  createEffect(() => {
    if (mode() === 'brush' && !tools.brushing()) tools.activate('brush');
  });
  const image = createWorkingBitmap(
    untrack(() => props.vault),
    untrack(() => props.project.id),
    () => reference()?.id,
  );
  const saveState = () => {
    const draft = crop.draft;
    if (recovery.failed() || draft.failed() || measure.error() === 'save') return 'error';
    if (draft.saving() || measure.saving() || (props.busy && draft.dirty())) return 'saving';
    if (draft.dirty()) return draft.pending() ? 'draft' : 'saved';
    if (measure.pending()) return 'draft';
    const local = reference() || props.busy ? drawingSaveState(model, recovery.journal()) : 'saved';
    if (local !== 'saved') return local;
    if (!online()) return 'offline';
    return props.synced ? 'synced' : 'saved';
  };
  function leaveForRoute(href: string) {
    const navigate = untrack(() => props.onNavigate);
    crop.leave(() => navigate(href));
  }
  const selectSurface = (id: string) => {
    setDrawerOpen(false);
    if (id !== props.surface.id) leaveForRoute(surfaceEditorHref(props.project.id, id));
  };
  const blocked = () => crop.draft.dirty() || measure.saving() || model.busy();
  const undoDisabled = () => blocked() || !model.canStep(false);
  const redoDisabled = () => blocked() || !model.canStep(true);

  /** Delete removes the selected scale line and Escape drops a line that has no length yet. */
  function measureKey(event: KeyboardEvent) {
    if (mode() !== 'measure' || typing(event.target)) return false;
    if ((event.key === 'Delete' || event.key === 'Backspace') && measure.selected()) {
      event.preventDefault();
      void measure.remove();
      return true;
    }
    if (event.key === 'Escape' && (measure.pending() || measure.selected())) {
      event.preventDefault();
      measure.discard();
      return true;
    }
    return false;
  }
  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || drawerOpen() || crop.leaving()) return;
    if (crop.key(event) || measureKey(event)) return;
    if (event.altKey || (!event.ctrlKey && !event.metaKey)) return;
    if (event.target instanceof HTMLElement && event.target.closest('dialog')) return;
    if (typing(event.target)) return;
    const key = event.key.toUpperCase();
    if (key !== 'Z' && key !== 'Y') return;
    event.preventDefault();
    const redo = key === 'Y' || event.shiftKey;
    if (!(redo ? redoDisabled() : undoDisabled())) void model.step(redo);
  }
  const measuring = () => mode() === 'measure' && !!state();

  return (
    <div onKeyDown={shortcut}>
      <SurfaceEditor
        language={props.language}
        mode={mode()}
        onMode={selectMode}
        enabledModes={reference() ? allModes : imageOnly}
        undo={{
          label: historyLabel(model, draw(), false),
          disabled: undoDisabled(),
          onUndo: () => void model.step(false),
        }}
        redo={{
          label: historyLabel(model, draw(), true),
          disabled: redoDisabled(),
          onRedo: () => void model.step(true),
        }}
        panel={panel()}
        onPanel={setPanel}
        layersPanel={
          <SurfaceLayersPanel
            model={model}
            copy={draw()}
            ready={!!state()}
            language={props.language}
            vault={props.vault}
          />
        }
        historyPanel={<SurfaceHistoryPanel model={model} copy={draw()} ready={!!state()} />}
        imagePanel={() => (
          <SurfaceImageMode {...props} data={data} onCrop={() => setMode('crop')} />
        )}
        contextualBar={
          <Show
            when={crop.source()}
            fallback={
              <Show when={measuring()}>
                <MeasureBar
                  language={props.language}
                  draft={measure}
                  system={system()}
                  inherited={inherited()}
                  onSystem={(next) => void setSystem(next)}
                  helpId={helpId}
                />
              </Show>
            }
          >
            {(source) => (
              <CropActions
                language={props.language}
                input={crop.input()!}
                source={source()}
                edit={crop.draft.edit}
                busy={crop.draft.busy()}
                panelOpen={crop.adjustments()}
                togglePanel={() => crop.setAdjustments(true)}
                apply={() => void crop.finish('apply')}
                discard={() => void crop.finish('discard')}
              />
            )}
          </Show>
        }
        bottomPanel={
          <Show when={crop.adjustments() && crop.source()}>
            {(source) => (
              <CropAdjustments
                language={props.language}
                input={crop.input()!}
                source={source()}
                edit={crop.draft.edit}
                hide={() => crop.setAdjustments(false)}
                focusHandle={crop.focusHandle}
              />
            )}
          </Show>
        }
        emptyImage={!props.surface.images.length}
        saveState={saveState()}
        drawerOpen={drawerOpen()}
        onDrawer={setDrawerOpen}
        drawer={{
          backHref: back(),
          backLabel: c().back,
          onBack: () => leaveForRoute(back()),
          surfaces: props.object.surfaces.filter(({ archived }) => !archived),
          currentId: props.surface.id,
          onSelect: selectSurface,
        }}
        zoom={{
          percent: zoom(),
          onZoomIn: () => requestZoom({ action: 'in' }),
          onZoomOut: () => requestZoom({ action: 'out' }),
          onFit: () => requestZoom({ action: 'fit' }),
        }}
        canvas={
          <SurfaceCanvas
            state={state()}
            image={image()}
            model={model}
            tools={tools}
            insets={insets()}
            zoomRequest={zoomRequest()}
            onZoom={setZoom}
            canDraw={mode() === 'brush'}
            crop={
              crop.input()
                ? { input: crop.input()!, edit: crop.draft.edit, focused: crop.focusedHandle() }
                : undefined
            }
            measure={
              measuring()
                ? {
                    lines: measure.lines(),
                    selected: measure.selected(),
                    onSelect: measure.select,
                    onLine: measure.line,
                    field: (axis) => (
                      <MeasureLengthField language={props.language} draft={measure} axis={axis} />
                    ),
                  }
                : undefined
            }
            describedBy={measuring() ? helpId : undefined}
            language={props.language}
          />
        }
        onInsets={setInsets}
      >
        <Show when={reference() && mode() !== 'image'}>
          <Show
            when={recovery.failed() || recovery.journal()?.conflict}
            fallback={
              // Brush, Crop and Measure work on the canvas, so no message may cover it.
              <Show when={loading() || !state() || mode() === 'pen'}>
                <p role="status">
                  {loading()
                    ? surfaceCopy[props.language].loading
                    : state()
                      ? c().modeUnavailable
                      : surfaceCopy[props.language].previewUnavailable}
                </p>
              </Show>
            }
          >
            <SurfaceRecoveryNotice
              failed={recovery.failed()}
              copy={draw()}
              busy={props.busy}
              onRetry={recovery.refetch}
              onDiscard={recovery.discardConflict}
            />
          </Show>
        </Show>
        <Show when={crop.draft.failed() && mode() === 'crop' && !crop.leaving()}>
          <p role="alert">{cropCopy[props.language].saveFailed}</p>
        </Show>
        <Show when={measuring() && measure.error()}>
          {(error) => (
            <p role="alert">
              {error() === 'save'
                ? measureCopy[props.language].saveFailed
                : measureCopy[props.language].invalid}
            </p>
          )}
        </Show>
        <span id={helpId} hidden>
          {measureCopy[props.language].help}
        </span>
      </SurfaceEditor>
      <CropLeaveDialog
        language={props.language}
        open={!!crop.leaving()}
        busy={crop.draft.busy()}
        failed={crop.draft.failed()}
        apply={() => void crop.finish('apply', crop.leaving()?.next)}
        discard={() => void crop.finish('discard', crop.leaving()?.next)}
        stay={crop.stay}
      />
    </div>
  );
}
