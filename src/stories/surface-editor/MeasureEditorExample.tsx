import { createSignal, createUniqueId, onCleanup, untrack } from 'solid-js';
import { defaultScaleLine } from '../../platform/projects/planar-calibration';
import { calibrate, newPlanarSurface } from '../../platform/projects/planar-state';
import type { Units } from '../../platform/projects/types';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { SurfaceCanvas } from '../../ui/editor/surface-canvas/SurfaceCanvas';
import type { SurfaceZoomRequest } from '../../ui/editor/surface-canvas/types';
import { modeButtons } from '../../ui/editor/surface-editor/constants';
import { createMeasureDraft } from '../../ui/editor/surface-editor/measure-mode/createMeasureDraft';
import { measureCopy } from '../../ui/editor/surface-editor/measure-mode/copy';
import {
  MeasureBar,
  MeasureLengthField,
} from '../../ui/editor/surface-editor/measure-mode/MeasureControls';
import { SurfaceEditor } from '../../ui/editor/surface-editor/SurfaceEditor';
import type { Insets } from '../../ui/editor/surface-editor/types';

const source = { id: 'story-photo', width: 1200, height: 800, embeddedPreview: false };
const modes = modeButtons.map(({ id }) => id);
const initial = newPlanarSurface(source);
// Synthetic scale: the horizontal line across the middle half of the photo is 150 cm long.
const measured = calibrate(initial, {
  method: 'axes',
  unit: 'cm',
  x: { method: 'line', length: 150, endpoints: defaultScaleLine(initial.frame, 'x') },
});

export function MeasureEditorExample(props: { selected?: boolean }) {
  const helpId = createUniqueId();
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();
  const [system, setSystem] = createSignal<Units | null>(null);
  const [image, setImage] = createSignal<HTMLImageElement>();
  const sample = new Image();
  sample.onload = () => setImage(sample);
  sample.src = '/photos/painted-plaster.png';
  onCleanup(() => {
    sample.onload = null;
  });

  const [state, setState] = createSignal(measured);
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
  const measure = createMeasureDraft({
    state,
    journal,
    save,
    busy: () => false,
    defaultUnit: () => 'cm',
  });
  if (untrack(() => props.selected)) measure.select('x');

  return (
    <>
      <SurfaceEditor
        language="en"
        mode="measure"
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
        saveState={measure.pending() ? 'draft' : 'saved'}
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
        contextualBar={
          <MeasureBar
            language="en"
            draft={measure}
            system={system()}
            inherited="metric"
            onSystem={setSystem}
            helpId={helpId}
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
            canDraw={false}
            measure={{
              lines: measure.lines(),
              selected: measure.selected(),
              onSelect: measure.select,
              onLine: measure.line,
              field: (axis) => <MeasureLengthField language="en" draft={measure} axis={axis} />,
            }}
            describedBy={helpId}
          />
        }
      />
      <span id={helpId} hidden>
        {measureCopy.en.help}
      </span>
    </>
  );
}
