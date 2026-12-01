import { createEffect, createMemo, createSignal, createUniqueId, Show, untrack } from 'solid-js';
import type { Units } from '../../platform/projects/types';
import { drawingCopy } from '../editor/drawing-review/copy';
import { createDrawingReview } from '../editor/drawing-review/createDrawingReview';
import { historyLabel } from '../editor/drawing-review/DrawingHistory';
import { createDrawingTools } from '../editor/drawing-review/createDrawingTools';
import { drawingSaveState } from '../editor/drawing-review/save-state';
import { SurfaceCanvas } from '../editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../editor/surface-canvas/types';
import { modeButtons } from '../editor/surface-editor/constants';
import { surfaceEditorCopy } from '../editor/surface-editor/copy';
import { createBrushMode } from '../editor/surface-editor/brush-mode/createBrushMode';
import { CropAdjustments } from '../editor/surface-editor/crop-mode/CropControls';
import { cropCopy } from '../editor/surface-editor/crop-mode/copy';
import { createMeasureDraft } from '../editor/surface-editor/measure-mode/createMeasureDraft';
import { measureCopy } from '../editor/surface-editor/measure-mode/copy';
import {
  MeasureLengthField,
  systemUnits,
} from '../editor/surface-editor/measure-mode/MeasureControls';
import { penCopy } from '../editor/surface-editor/pen-mode/copy';
import { createPenMode } from '../editor/surface-editor/pen-mode/createPenMode';
import { SurfaceEditor } from '../editor/surface-editor/SurfaceEditor';
import type { Insets, SurfaceEditorMode, SurfaceEditorPanel } from '../editor/surface-editor/types';
import { projectHref, surfaceEditorHref } from '../router/routes';
import { createSurfaceWorkspaceData } from './createSurfaceWorkspaceData';
import { createWorkingBitmap } from './createWorkingBitmap';
import { createCropMode } from './surface-editor/createCropMode';
import { createEditorImage } from './surface-editor/createEditorImage';
import { createEditorKeys } from './surface-editor/createEditorKeys';
import { createEditorUnits } from './surface-editor/createEditorUnits';
import { createEditorSurface } from './surface-editor/createEditorSurface';
import { EditorDraftDialogs } from './surface-editor/EditorDraftDialogs';
import { ModeBar, ModeRail } from './surface-editor/ModeControls';
import { SurfaceHistoryPanel, SurfaceLayersPanel } from './surface-editor/SurfaceEditorPanels';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';
import { SurfaceRecoveryNotice } from './SurfaceRecoveryNotice';
import { SurfaceImageMode } from './SurfaceImageMode';
import { surfaceCopy } from './surface-copy';
import '../components.css';
import '../editor/drawing-review/styles.css';
import './surface-styles.css';

const allModes = modeButtons.map(({ id }) => id);

export function SurfaceEditorPage(props: SurfaceWorkspaceProps & { synced: boolean }) {
  const data = createSurfaceWorkspaceData(props);
  const { reference, recovery } = data;
  const { state, loading, online } = createEditorSurface(props, data);
  const view = createEditorImage(props, () => reference()?.id, state);
  const c = () => surfaceEditorCopy[props.language];
  const draw = createMemo(() => drawingCopy(props.language));
  const back = () => projectHref(props.project.id, props.surface.id);
  const helpId = createUniqueId(),
    penHelpId = createUniqueId();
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
    region: () => (view.original() ? undefined : view.drawing()?.region),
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
  const { inherited, system, set } = createEditorUnits(props, data);
  const measure = createMeasureDraft({
    state,
    journal: recovery.journal,
    save: recovery.save,
    busy: editorBusy,
    defaultUnit: () => ((system() ?? inherited()) === 'imperial' ? 'in' : 'cm'),
  });
  async function setSystem(next: Units | null) {
    const saved = await set(next);
    const units = systemUnits[next ?? inherited()];
    if (saved && !units.includes(measure.unit()))
      await measure.setUnit(units.includes('cm') ? 'cm' : 'in');
  }

  /** Leaving with an unapplied crop or path asks Apply, Discard or Stay first. */
  function leave(next: () => void) {
    if (mode() !== 'pen') crop.leave(next);
    else {
      setDrawerOpen(false);
      pen.guard(next);
    }
  }
  function selectMode(next: SurfaceEditorMode, ready?: () => void) {
    if (mode() === next) return ready?.();
    if (mode() === 'crop' && next === 'measure') {
      void crop.finish('apply');
      return;
    }
    leave(() => {
      if (next === 'image') setPanel(undefined);
      if (next === 'crop' || next === 'measure') view.select();
      if (next === 'crop') crop.setAdjustments(true);
      measure.discard();
      setMode(next);
      ready?.();
    });
  }
  const tools = createDrawingTools(model, () => undefined);
  const brush = createBrushMode(tools);
  const pen = createPenMode(tools, (id) => model.layer().marks.find((mark) => mark.id === id));
  const drawReason = () => {
    if (model.busy()) return draw().saving;
    if (view.original()) return draw().showMasks;
    if (!view.drawing()?.region) return draw().alignmentRequired;
    if (model.drawBlocked()) return draw().blocked;
    return '';
  };
  // Brush/Eraser and Pen/Shape drive the drawing tools; other modes keep the canvas navigable only.
  createEffect(() => {
    if (mode() === 'brush' && !tools.brushing()) brush.select('brush');
    if (mode() === 'pen' && !tools.sketching()) pen.select(pen.kind());
  });
  /** Undo and redo step through a path's point edits before the committed history. */
  const sketchStep = (redo: boolean) => mode() === 'pen' && pen.canStep(redo);
  const stepLabel = (redo: boolean) =>
    sketchStep(redo)
      ? `${redo ? draw().redo : draw().undo} · ${penCopy[props.language].edit}`
      : historyLabel(model, draw(), redo);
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
    leave(() => navigate(href));
  }
  const selectSurface = (id: string) => {
    setDrawerOpen(false);
    if (id !== props.surface.id) leaveForRoute(surfaceEditorHref(props.project.id, id));
  };
  const blocked = () => crop.draft.dirty() || measure.saving() || model.busy();
  const undoDisabled = () => blocked() || !model.canStep(false);
  const redoDisabled = () => blocked() || !model.canStep(true);

  const shortcut = createEditorKeys({
    mode,
    blocked: () => drawerOpen() || !!crop.leaving() || !!pen.leaving() || pen.resolving(),
    crop,
    measure,
    model,
    canStep: (redo) => !(redo ? redoDisabled() : undoDisabled()),
    pen,
    sketchStep: (redo) => sketchStep(redo) && pen.step(redo),
    openPen: () => selectMode('pen'),
    canBrush: () => !!reference() && !!state(),
    pan: view.setPanning,
    brush: (tool) => selectMode('brush', () => brush.select(tool)),
  });
  const measuring = () => mode() === 'measure' && !!state();

  return (
    <div onKeyDown={shortcut}>
      <SurfaceEditor
        language={props.language}
        mode={mode()}
        onMode={selectMode}
        enabledModes={reference() ? allModes : ['image']}
        undo={{
          label: stepLabel(false),
          disabled: !sketchStep(false) && undoDisabled(),
          onUndo: () => (sketchStep(false) ? pen.step(false) : void model.step(false)),
        }}
        redo={{
          label: stepLabel(true),
          disabled: !sketchStep(true) && redoDisabled(),
          onRedo: () => (sketchStep(true) ? pen.step(true) : void model.step(true)),
        }}
        panel={panel()}
        onPanel={setPanel}
        layersPanel={
          <SurfaceLayersPanel
            model={model}
            copy={draw()}
            state={state()}
            language={props.language}
            workPhases={props.project.workPhases}
            unit={measure.unit()}
            vault={props.vault}
          />
        }
        historyPanel={
          <SurfaceHistoryPanel
            workspace={props}
            data={data}
            model={model}
            state={state()}
            image={image()}
            pending={blocked() || measure.pending() || pen.active()}
            imperial={(system() ?? inherited()) === 'imperial'}
          />
        }
        imagePanel={() => (
          <SurfaceImageMode
            {...props}
            data={data}
            selected={view.detail()?.id}
            onView={view.select}
            onCrop={() => {
              view.select();
              setMode('crop');
            }}
          />
        )}
        leftRail={
          <ModeRail
            language={props.language}
            mode={mode()}
            ready={!!state()}
            tools={tools}
            model={model}
            brush={brush}
            pen={pen}
          />
        }
        contextualBar={
          <ModeBar
            language={props.language}
            mode={mode()}
            ready={!!state()}
            tools={tools}
            model={model}
            brush={brush}
            pen={pen}
            drawCopy={draw()}
            drawReason={drawReason()}
            crop={crop}
            measure={measure}
            system={system()}
            inherited={inherited()}
            onSystem={(next) => void setSystem(next)}
            measureHelp={helpId}
            penHelp={penHelpId}
          />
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
        zoom={view.zoomControl(zoom(), requestZoom, mode())}
        canvas={
          <SurfaceCanvas
            state={state()}
            image={view.detail() ? view.bitmap() : image()}
            photo={view.frame()}
            detailDrawing={view.detail() ? view.drawing() : undefined}
            original={view.original()}
            viewTurns={view.turns()}
            model={model}
            tools={tools}
            insets={insets()}
            zoomRequest={zoomRequest()}
            onZoom={setZoom}
            canDraw={mode() === 'brush' && !view.panning()}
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
            sketch={
              mode() === 'pen' && state() && !model.drawBlocked() && !view.panning()
                ? {
                    editMode: pen.editMode(),
                    record: pen.record,
                    created: pen.created,
                    editMark: pen.edit,
                    step: (redo) => sketchStep(redo) && pen.step(redo),
                  }
                : undefined
            }
            describedBy={measuring() ? helpId : mode() === 'pen' ? penHelpId : undefined}
            language={props.language}
          />
        }
        onInsets={setInsets}
      >
        <Show when={reference() && mode() !== 'image'}>
          <Show
            when={recovery.failed() || recovery.journal()?.conflict}
            fallback={
              // Every mode works on the canvas, so only loading or a missing preview covers it.
              <Show when={loading() || !state()}>
                <p role="status">
                  {loading()
                    ? surfaceCopy[props.language].loading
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
      </SurfaceEditor>
      {/* Outside the editor's content slot, which takes pointer events whenever it has children. */}
      <span id={helpId} hidden>
        {measureCopy[props.language].help}
      </span>
      <span id={penHelpId} hidden>
        {penCopy[props.language].help}
      </span>
      <EditorDraftDialogs
        language={props.language}
        crop={crop}
        pen={pen}
        model={model}
        copy={draw()}
      />
    </div>
  );
}
