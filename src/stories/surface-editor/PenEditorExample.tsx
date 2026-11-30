import { createSignal, onCleanup } from 'solid-js';
import { newPlanarSurface } from '../../platform/projects/planar-state';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { SurfaceCanvas } from '../../ui/editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../../ui/editor/surface-canvas/types';
import { createPenMode } from '../../ui/editor/surface-editor/pen-mode/createPenMode';
import { PenBar, PenRail } from '../../ui/editor/surface-editor/pen-mode/PenControls';
import { modeButtons } from '../../ui/editor/surface-editor/constants';
import { SurfaceEditor } from '../../ui/editor/surface-editor/SurfaceEditor';
import type { Insets } from '../../ui/editor/surface-editor/types';

const source = { id: 'story-photo', width: 1200, height: 800, embeddedPreview: false };
const modes = modeButtons.map(({ id }) => id);

/** Pen/Shape on a synthetic surface, starting with a drawn triangle open for editing. */
export function PenEditorExample() {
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
  const drawing = createDrawingReview({
    state,
    journal,
    save,
    busy: () => false,
    region: () => undefined,
  });
  const tools = createDrawingTools(drawing, () => undefined);
  const pen = createPenMode(tools);
  pen.select('pen');
  tools.setSketch({
    points: [
      { x: 30, y: 30 },
      { x: 60, y: 28 },
      { x: 46, y: 64, handle: { x: 40, y: 50 } },
    ],
    closed: true,
    index: 2,
  });
  pen.setEditMode('handles');

  return (
    <SurfaceEditor
      language="en"
      mode="pen"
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
      saveState={pen.active() ? 'draft' : 'saved'}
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
      leftRail={<PenRail language="en" pen={pen} disabled={false} />}
      contextualBar={
        <PenBar language="en" pen={pen} tools={tools} disabled={false} helpId="pen-story-help" />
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
          sketch={{
            editMode: pen.editMode(),
            record: pen.record,
            created: pen.created,
            editMark: pen.edit,
            step: (redo) => pen.canStep(redo) && pen.step(redo),
          }}
        />
      }
    />
  );
}
