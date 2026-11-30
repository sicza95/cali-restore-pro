import { createSignal, onCleanup } from 'solid-js';
import { newPlanarSurface } from '../../platform/projects/planar-state';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { drawingCopy } from '../../ui/editor/drawing-review/copy';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { SurfaceCanvas } from '../../ui/editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../../ui/editor/surface-canvas/types';
import { BrushBar, BrushRail } from '../../ui/editor/surface-editor/brush-mode/BrushControls';
import { createBrushMode } from '../../ui/editor/surface-editor/brush-mode/createBrushMode';
import { modeButtons } from '../../ui/editor/surface-editor/constants';
import { SurfaceEditor } from '../../ui/editor/surface-editor/SurfaceEditor';
import type { Insets } from '../../ui/editor/surface-editor/types';

const source = { id: 'story-photo', width: 1200, height: 800, embeddedPreview: false };
const modes = modeButtons.map(({ id }) => id);

/** Brush/Eraser on a synthetic surface in manual commit mode, so strokes wait in the draft. */
export function BrushEditorExample() {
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
  const [journal, setJournal] = createSignal({ ...emptyJournal(), manual: true });
  const save = async (next: ReturnType<typeof journal>, assessment?: ReturnType<typeof state>) => {
    setJournal(next);
    if (assessment) setState(assessment);
    return true;
  };
  const drawing = createDrawingReview({
    state,
    journal,
    save,
    busy: () => false,
    region: () => undefined,
  });
  const tools = createDrawingTools(drawing, () => undefined);
  const brush = createBrushMode(tools);
  brush.select('brush');

  return (
    <SurfaceEditor
      language="en"
      mode="brush"
      onMode={() => undefined}
      enabledModes={modes}
      panel={undefined}
      onPanel={() => undefined}
      layersPanel={undefined}
      historyPanel={undefined}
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
      saveState={drawing.draft() ? 'draft' : 'saved'}
      drawerOpen={false}
      onDrawer={() => undefined}
      drawer={{
        backHref: '#',
        backLabel: 'Back to object',
        surfaces: [{ id: '1', name: 'Wall' }],
        currentId: '1',
        onSelect: () => undefined,
      }}
      zoom={{
        percent: zoom(),
        onZoomIn: () => requestZoom({ action: 'in' }),
        onZoomOut: () => requestZoom({ action: 'out' }),
        onFit: () => requestZoom({ action: 'fit' }),
      }}
      onInsets={setInsets}
      leftRail={<BrushRail language="en" brush={brush} disabled={false} />}
      contextualBar={
        <BrushBar
          language="en"
          brush={brush}
          tools={tools}
          model={drawing}
          drawCopy={drawingCopy('en')}
          disabled={false}
        />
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
          canDraw
        />
      }
    />
  );
}
