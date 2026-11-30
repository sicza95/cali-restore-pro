import { createSignal, onCleanup, Show } from 'solid-js';
import { newPlanarSurface } from '../../platform/projects/planar-state';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { SurfaceCanvas } from '../../ui/editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../../ui/editor/surface-canvas/types';
import { modeButtons } from '../../ui/editor/surface-editor/constants';
import {
  CropActions,
  CropAdjustments,
} from '../../ui/editor/surface-editor/crop-mode/CropControls';
import { createCropDraft } from '../../ui/editor/surface-editor/crop-mode/createCropDraft';
import { SurfaceEditor } from '../../ui/editor/surface-editor/SurfaceEditor';
import type {
  Insets,
  SurfaceEditorMode,
  SurfaceEditorPanel,
} from '../../ui/editor/surface-editor/types';

const source = { id: 'story-photo', width: 1200, height: 800, embeddedPreview: false };
const modes = modeButtons.map(({ id }) => id);

export function CropEditorExample() {
  const [mode, setMode] = createSignal<SurfaceEditorMode>('crop');
  const [panel, setPanel] = createSignal<SurfaceEditorPanel>();
  const [drawer, setDrawer] = createSignal(false);
  const [adjustments, setAdjustments] = createSignal(true);
  const [focused, setFocused] = createSignal<number>();
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();
  const [image, setImage] = createSignal<HTMLImageElement>();
  const sample = new Image();
  sample.onload = () => setImage(sample);
  sample.src = '/photos/painted-plaster.png';
  onCleanup(() => {
    sample.onload = null;
  });

  const [state, setState] = createSignal(newPlanarSurface(source));
  const [journal, setJournal] = createSignal(emptyJournal());
  const save = async (next: ReturnType<typeof journal>, assessment?: ReturnType<typeof state>) => {
    setJournal(next);
    if (assessment) setState(assessment);
    return true;
  };
  const crop = createCropDraft({ state, journal, save, busy: () => false });
  const drawing = createDrawingReview({
    state,
    journal,
    save,
    busy: () => false,
    region: () => undefined,
  });
  const tools = createDrawingTools(drawing, () => undefined);
  const active = () => mode() === 'crop';
  const controls = {
    language: 'en' as const,
    get input() {
      return crop.input()!;
    },
    source,
    edit: crop.edit,
  };
  const apply = async () => {
    if (await crop.apply()) setMode('measure');
  };

  return (
    <SurfaceEditor
      language="en"
      mode={mode()}
      onMode={(next) => {
        if (active() && next === 'measure') void apply();
        else setMode(next);
      }}
      enabledModes={modes}
      panel={panel()}
      onPanel={setPanel}
      layersPanel={undefined}
      historyPanel={<p>{journal().past.length ? 'Applied frame' : 'No history'}</p>}
      undo={{
        label: 'Undo',
        disabled: !drawing.canStep(false),
        onUndo: () => void drawing.step(false),
      }}
      redo={{
        label: 'Redo',
        disabled: !drawing.canStep(true),
        onRedo: () => void drawing.step(true),
      }}
      saveState={crop.dirty() ? 'draft' : 'saved'}
      drawerOpen={drawer()}
      onDrawer={setDrawer}
      drawer={{
        backHref: '#',
        backLabel: 'Back to object',
        surfaces: [{ id: '1', name: 'Wall' }],
        currentId: '1',
        onSelect: () => setDrawer(false),
      }}
      zoom={{
        percent: zoom(),
        onZoomIn: () => requestZoom({ action: 'in' }),
        onZoomOut: () => requestZoom({ action: 'out' }),
        onFit: () => requestZoom({ action: 'fit' }),
      }}
      onInsets={setInsets}
      contextualBar={
        <Show when={active()}>
          <CropActions
            {...controls}
            busy={crop.busy()}
            panelOpen={adjustments()}
            togglePanel={() => setAdjustments(true)}
            apply={() => void apply()}
            discard={() => void crop.discard()}
          />
        </Show>
      }
      bottomPanel={
        <Show when={active() && adjustments()}>
          <CropAdjustments
            {...controls}
            hide={() => setAdjustments(false)}
            focusHandle={setFocused}
          />
        </Show>
      }
      canvas={
        <SurfaceCanvas
          state={state()}
          image={image()}
          model={drawing}
          tools={tools}
          insets={insets()}
          zoomRequest={zoomRequest()}
          onZoom={setZoom}
          canDraw={false}
          crop={
            active() ? { input: crop.input()!, edit: crop.edit, focused: focused() } : undefined
          }
        />
      }
    />
  );
}
