import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  Show,
  untrack,
} from 'solid-js';
import { drawingFrame } from '../../platform/projects/drawing-region';
import { newPlanarSurface } from '../../platform/projects/planar-state';
import { control } from '../editor/drawing-review/constants';
import { drawingCopy } from '../editor/drawing-review/copy';
import { createDrawingReview } from '../editor/drawing-review/createDrawingReview';
import {
  DrawingDraftBar,
  DrawingHistory,
  historyLabel,
} from '../editor/drawing-review/DrawingHistory';
import { DrawingLayers, toggleFolder } from '../editor/drawing-review/DrawingLayers';
import { createDrawingTools } from '../editor/drawing-review/createDrawingTools';
import { SurfaceCanvas } from '../editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../editor/surface-canvas/types';
import { workspaceCopy } from '../editor/drawing-review/workspace-copy';
import { drawingSaveState, editorLayers } from '../editor/drawing-review/workspace-props';
import { LayerPanel } from '../editor/layer-panel/LayerPanel';
import { modeButtons } from '../editor/surface-editor/constants';
import { surfaceEditorCopy } from '../editor/surface-editor/copy';
import { CropActions, CropAdjustments } from '../editor/surface-editor/crop-mode/CropControls';
import { CropLeaveDialog } from '../editor/surface-editor/crop-mode/CropLeaveDialog';
import { createCropDraft } from '../editor/surface-editor/crop-mode/createCropDraft';
import { cropCopy } from '../editor/surface-editor/crop-mode/copy';
import { SurfaceEditor } from '../editor/surface-editor/SurfaceEditor';
import type { Insets, SurfaceEditorMode, SurfaceEditorPanel } from '../editor/surface-editor/types';
import { projectHref, surfaceEditorHref } from '../router/routes';
import { createSurfaceWorkspaceData } from './createSurfaceWorkspaceData';
import { createWorkingBitmap } from './createWorkingBitmap';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';
import { SurfaceRecoveryNotice } from './SurfaceRecoveryNotice';
import { SurfaceImageMode } from './SurfaceImageMode';
import { surfaceCopy } from './surface-copy';
import '../components.css';
import '../editor/drawing-review/styles.css';
import './surface-styles.css';

const allModes = modeButtons.map(({ id }) => id);
const imageOnly = ['image'] as const;

export function SurfaceEditorPage(props: SurfaceWorkspaceProps & { synced: boolean }) {
  const data = createSurfaceWorkspaceData(props);
  const { reference, assessment, recovery } = data;
  const c = () => surfaceEditorCopy[props.language];
  const draw = createMemo(() => drawingCopy(props.language));
  const back = () => projectHref(props.project.id, props.surface.id);
  const [selectedMode, setMode] = createSignal<SurfaceEditorMode>(
    untrack(reference) ? 'brush' : 'image',
  );
  const mode = () => (reference() ? selectedMode() : 'image');
  const [panel, setPanel] = createSignal<SurfaceEditorPanel>();
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();
  const [online, setOnline] = createSignal(navigator.onLine);
  const updateOnline = () => setOnline(navigator.onLine);
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  onCleanup(() => {
    window.removeEventListener('online', updateOnline);
    window.removeEventListener('offline', updateOnline);
  });

  // A newly attached mapping image may not have a saved assessment until its first edit.
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const [initial] = createResource(
    () => !assessment() && reference()?.id,
    async (id) => {
      const image = await props.vault
        .files()
        .workingImage({ project: props.project.id, id }, { signal: controller.signal })
        .catch(() => undefined);
      if (image) {
        const { pixels, embeddedPreview } = image.manifest;
        return newPlanarSurface({ id, ...pixels, embeddedPreview });
      }
    },
  );
  const state = createMemo(() => {
    const saved = assessment();
    if (saved) return saved;
    const fallback = initial();
    if (fallback?.source.id === reference()?.id) return fallback;
  });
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
  const crop = createCropDraft({
    state,
    journal: recovery.journal,
    save: recovery.save,
    busy: () => props.busy || model.busy(),
  });
  const [adjustments, setAdjustments] = createSignal(true);
  const [focusedHandle, focusHandle] = createSignal<number>();
  const [leaving, setLeaving] = createSignal<{ next: () => void }>();
  const [reopened, setReopened] = createSignal<string>();
  createEffect(() => {
    const id = reference()?.id;
    const journal = recovery.journal();
    if (!id || !journal || id === reopened()) return;
    setReopened(id);
    if (journal.cropDraft && !journal.conflict) setMode('crop');
  });
  const cropInput = () => (mode() === 'crop' ? crop.input() : undefined);
  const cropSource = () => (mode() === 'crop' && cropInput() ? state()?.source : undefined);
  function leaveCrop(next: () => void) {
    if (mode() !== 'crop' || (!crop.dirty() && !crop.pending())) {
      next();
      return;
    }
    setDrawerOpen(false);
    setLeaving({ next });
  }
  async function finishCrop(action: 'apply' | 'discard', done?: () => void) {
    if (!(await crop[action]())) return;
    setLeaving(undefined);
    if (done) done();
    else if (action === 'apply') setMode('measure');
  }
  function selectMode(next: SurfaceEditorMode) {
    if (mode() === next) return;
    if (mode() === 'crop' && next === 'measure') {
      void finishCrop('apply');
      return;
    }
    leaveCrop(() => {
      if (next === 'image') setPanel(undefined);
      if (next === 'crop') setAdjustments(true);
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
    if (recovery.failed() || crop.failed()) return 'error';
    if (crop.saving() || (props.busy && crop.dirty())) return 'saving';
    if (crop.dirty()) return crop.pending() ? 'draft' : 'saved';
    const local = reference() || props.busy ? drawingSaveState(model, recovery.journal()) : 'saved';
    if (local !== 'saved') return local;
    if (!online()) return 'offline';
    return props.synced ? 'synced' : 'saved';
  };
  function leaveForRoute(href: string) {
    const navigate = untrack(() => props.onNavigate);
    leaveCrop(() => navigate(href));
  }
  const selectSurface = (id: string) => {
    setDrawerOpen(false);
    if (id !== props.surface.id) leaveForRoute(surfaceEditorHref(props.project.id, id));
  };
  const undoDisabled = () => crop.dirty() || model.busy() || !model.canStep(false);
  const redoDisabled = () => crop.dirty() || model.busy() || !model.canStep(true);
  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented || drawerOpen() || leaving()) return;
    if (mode() === 'crop' && event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      void finishCrop('discard');
      return;
    }
    if (
      mode() === 'crop' &&
      event.key === 'Enter' &&
      !event.repeat &&
      event.target instanceof HTMLElement &&
      !event.target.closest('button, a, select, summary, textarea, [contenteditable]')
    ) {
      if (event.target instanceof HTMLInputElement) event.target.blur();
      event.preventDefault();
      void finishCrop('apply');
      return;
    }
    if (
      event.defaultPrevented ||
      drawerOpen() ||
      event.altKey ||
      (!event.ctrlKey && !event.metaKey) ||
      (event.target instanceof HTMLElement &&
        event.target.closest('input, select, textarea, dialog, [contenteditable]'))
    )
      return;
    const key = event.key.toUpperCase();
    if (key !== 'Z' && key !== 'Y') return;
    event.preventDefault();
    const redo = key === 'Y' || event.shiftKey;
    if (!(redo ? redoDisabled() : undoDisabled())) void model.step(redo);
  }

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
          <LayerPanel
            copy={workspaceCopy(props.language)}
            empty={!state()}
            layers={state() ? editorLayers(model, draw()) : []}
            active={String(model.selected())}
            onSelect={(id) => {
              if (!model.busy()) model.select(Number(id));
            }}
            onToggleVisible={(id) => {
              const layer = model.layers().find((row) => row.id === Number(id));
              if (layer && !model.busy()) void model.update(layer.id, { visible: !layer.visible });
            }}
            tree
            rowControlId={(kind) => control(`layer.${kind}`)}
            onToggleExpand={(id) => {
              if (!model.busy()) toggleFolder(model, Number(id));
            }}
            lead={
              <fieldset disabled={model.busy()} class="drawing-layer-controls">
                <DrawingDraftBar
                  model={model}
                  copy={draw()}
                  onCommit={() => void model.commitDraft()}
                  onDiscard={() => void model.discardDraft()}
                />
              </fieldset>
            }
            detail={
              <fieldset disabled={model.busy()} class="drawing-layer-controls">
                <DrawingLayers model={model} copy={draw()} vault={props.vault} />
              </fieldset>
            }
          />
        }
        historyPanel={
          <fieldset disabled={model.busy() || !state()} class="drawing-layer-controls">
            <DrawingHistory model={model} copy={draw()} />
          </fieldset>
        }
        imagePanel={() => (
          <SurfaceImageMode {...props} data={data} onCrop={() => setMode('crop')} />
        )}
        contextualBar={
          <Show when={cropSource()}>
            {(source) => (
              <CropActions
                language={props.language}
                input={cropInput()!}
                source={source()}
                edit={crop.edit}
                busy={crop.busy()}
                panelOpen={adjustments()}
                togglePanel={() => setAdjustments(true)}
                apply={() => void finishCrop('apply')}
                discard={() => void finishCrop('discard')}
              />
            )}
          </Show>
        }
        bottomPanel={
          <Show when={adjustments() && cropSource()}>
            {(source) => (
              <CropAdjustments
                language={props.language}
                input={cropInput()!}
                source={source()}
                edit={crop.edit}
                hide={() => setAdjustments(false)}
                focusHandle={focusHandle}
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
              cropInput()
                ? {
                    input: cropInput()!,
                    edit: crop.edit,
                    focused: focusedHandle(),
                  }
                : undefined
            }
            language={props.language}
          />
        }
        onInsets={setInsets}
      >
        <Show when={reference() && mode() !== 'image'}>
          <Show
            when={recovery.failed() || recovery.journal()?.conflict}
            fallback={
              // Brush mode draws on the canvas, so no message may cover it.
              <Show when={initial.loading || !state() || (mode() !== 'brush' && mode() !== 'crop')}>
                <p role="status">
                  {initial.loading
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
        <Show when={crop.failed() && mode() === 'crop' && !leaving()}>
          <p role="alert">{cropCopy[props.language].saveFailed}</p>
        </Show>
      </SurfaceEditor>
      <CropLeaveDialog
        language={props.language}
        open={!!leaving()}
        busy={crop.busy()}
        failed={crop.failed()}
        apply={() => void finishCrop('apply', leaving()?.next)}
        discard={() => void finishCrop('discard', leaving()?.next)}
        stay={() => setLeaving(undefined)}
      />
    </div>
  );
}
