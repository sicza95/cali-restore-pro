import { createSignal, onCleanup } from 'solid-js';
import { captureCheckpoint } from '../../platform/projects/assessment-checkpoints';
import { commitDrawing } from '../../platform/projects/drawing-state';
import { defaultScaleLine } from '../../platform/projects/planar-calibration';
import { calibrate, newPlanarSurface } from '../../platform/projects/planar-state';
import { rect } from '../../platform/projects/planar-transform';
import {
  drawingHistory,
  emptyJournal,
  photoHistory,
  recordHistory,
  type SurfaceJournal,
} from '../../platform/projects/surface-journal';
import { drawingCopy } from '../../ui/editor/drawing-review/copy';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { restoreLayers, storedLayers } from '../../ui/editor/drawing-review/drawing-document';
import { historyLabel } from '../../ui/editor/drawing-review/DrawingHistory';
import { SurfaceCanvas } from '../../ui/editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../../ui/editor/surface-canvas/types';
import { modeButtons } from '../../ui/editor/surface-editor/constants';
import { SurfaceEditor } from '../../ui/editor/surface-editor/SurfaceEditor';
import type {
  Insets,
  SurfaceEditorMode,
  SurfaceEditorPanel,
} from '../../ui/editor/surface-editor/types';
import { HistoryPanel } from '../../ui/projects/surface-editor/history/HistoryPanel';
import './styles.css';

const source = { id: 'history-photo', width: 1200, height: 800, embeddedPreview: false };
const original = newPlanarSurface(source);
const measured = calibrate(original, {
  method: 'axes',
  unit: 'cm',
  x: { method: 'line', length: 150, endpoints: defaultScaleLine(original.frame, 'x') },
});
const layers = storedLayers(restoreLayers(measured), source);
const marked = commitDrawing(
  measured,
  layers.map((layer) => ({
    ...layer,
    base: [rect([130, 170, 350, 265])],
  })),
);
const journal = recordHistory(
  recordHistory(emptyJournal(), photoHistory(original, measured, 'appliedScale')),
  drawingHistory(layers, marked.drawing!, layers[0], 'stroke'),
);

export function HistoryEditorExample() {
  const [state, setState] = createSignal(marked);
  const [history, setHistory] = createSignal<SurfaceJournal>(journal);
  const [checkpoints, setCheckpoints] = createSignal([
    { ...captureCheckpoint('Initial survey', original), createdAt: Date.UTC(2026, 10, 26, 10, 30) },
    {
      ...captureCheckpoint('Measured surface', measured),
      createdAt: Date.UTC(2026, 10, 28, 15, 45),
    },
  ]);
  const [image, setImage] = createSignal<HTMLImageElement>();
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();
  const [panel, setPanel] = createSignal<SurfaceEditorPanel>('history');
  const [drawer, setDrawer] = createSignal(false);
  const [mode, setMode] = createSignal<SurfaceEditorMode>('brush');
  const sample = new Image();
  sample.onload = () => setImage(sample);
  sample.src = '/photos/painted-plaster.png';
  onCleanup(() => {
    sample.onload = null;
  });
  const drawing = createDrawingReview({
    state,
    journal: history,
    save: async (next, assessment) => {
      setHistory(next);
      if (assessment) setState(assessment);
      return true;
    },
    busy: () => false,
    region: () => undefined,
  });
  const tools = createDrawingTools(drawing, () => undefined);
  const draw = drawingCopy('en');
  const saveCheckpoints: Parameters<typeof HistoryPanel>[0]['save'] = async (next, restored) => {
    setCheckpoints(next);
    if (restored) {
      setHistory(
        recordHistory(history(), {
          action: 'checkpointChange',
          checkpoint: { before: state(), after: restored },
        }),
      );
      setState(restored);
    }
    return true;
  };
  return (
    <div id="surface-editor-story">
      <SurfaceEditor
        language="en"
        mode={mode()}
        onMode={setMode}
        enabledModes={modeButtons.map(({ id }) => id)}
        panel={panel()}
        onPanel={setPanel}
        layersPanel={undefined}
        historyPanel={
          <HistoryPanel
            language="en"
            model={drawing}
            image={image()}
            state={state()}
            checkpoints={checkpoints()}
            restoreBlocked={false}
            save={saveCheckpoints}
          />
        }
        undo={{
          label: historyLabel(drawing, draw, false),
          disabled: !drawing.canStep(false),
          onUndo: () => void drawing.step(false),
        }}
        redo={{
          label: historyLabel(drawing, draw, true),
          disabled: !drawing.canStep(true),
          onRedo: () => void drawing.step(true),
        }}
        saveState="synced"
        drawerOpen={drawer()}
        onDrawer={setDrawer}
        drawer={{
          backHref: '#surface-editor-story',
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
          />
        }
      />
    </div>
  );
}
