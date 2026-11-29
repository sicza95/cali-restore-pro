import { batch, createMemo, createResource, createSignal, For, Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import { cropRing } from '../../platform/projects/planar-crop';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { Button, IconButton, SurfaceCanvas } from '../../ui';
import type { SurfaceZoomRequest } from '../../ui';
import { drawingCopy } from '../../ui/editor/drawing-review/copy';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { createDrawingTools } from '../../ui/editor/drawing-review/createDrawingTools';
import { fixtureImage, fixtureState } from './fixture';
import './styles.css';

export function SurfaceCanvasExample(props: {
  perspective?: boolean;
  panel?: boolean;
  language?: Language;
}) {
  const language = () => props.language ?? 'en';
  const copy = () => drawingCopy(language());
  const initial = createMemo(() => fixtureState(!!props.perspective, language()));
  const [assessment, setAssessment] = createSignal<ReturnType<typeof fixtureState>>();
  const state = () => assessment() ?? initial();
  const region = createMemo(() => cropRing(state().frame.input.crop));
  const [journal, setJournal] = createSignal({ ...emptyJournal(), manual: true });
  const [image] = createResource(fixtureImage);
  const [zoom, setZoom] = createSignal(100);
  const [zoomRequest, requestZoom] = createSignal<SurfaceZoomRequest>();
  const model = createDrawingReview({
    state,
    region,
    journal,
    busy: () => false,
    save: async (next, changes) => {
      batch(() => {
        if (changes) setAssessment(changes);
        setJournal(next);
      });
      return true;
    },
  });
  const tools = createDrawingTools(model, () => undefined);
  model.select(2);
  tools.activate('brush');
  tools.setBrush((brush) => ({ ...brush, finger: true, pressure: true, stabilize: true }));
  const insets = () => ({ top: 72, left: 0, bottom: 0, right: props.panel ? 264 : 0 });

  return (
    <div class="surface-canvas-example">
      <SurfaceCanvas
        state={state()}
        image={image()}
        model={model}
        tools={tools}
        insets={insets()}
        zoomRequest={zoomRequest()}
        onZoom={setZoom}
        language={language()}
      />
      <div class="surface-canvas-example-toolbar cr-glass" role="group" aria-label={copy().rail}>
        <IconButton
          icon="brush"
          label={copy().brush}
          aria-pressed={tools.tool() === 'brush'}
          onClick={() => tools.activate('brush')}
        />
        <IconButton
          icon="eraser"
          label={copy().eraser}
          aria-pressed={tools.tool() === 'eraser'}
          onClick={() => tools.activate('eraser')}
        />
        <IconButton
          icon="undo"
          label={copy().undo}
          disabled={!model.canStep(false)}
          onClick={() => void model.step(false)}
        />
        <IconButton
          icon="redo"
          label={copy().redo}
          disabled={!model.canStep(true)}
          onClick={() => void model.step(true)}
        />
        <Button
          disabled={!model.draft()?.pending.length || model.blocked()}
          onClick={() => void model.commitDraft()}
        >
          {copy().commit}
        </Button>
        <Button disabled={!model.draft() || model.busy()} onClick={() => void model.discardDraft()}>
          {copy().discard}
        </Button>
      </div>
      <div
        class="surface-canvas-example-zoom cr-glass"
        role="group"
        aria-label={copy().zoomControls}
      >
        <Button aria-label={copy().zoomOut} onClick={() => requestZoom({ action: 'out' })}>
          −
        </Button>
        <span>{Math.round(zoom())}%</span>
        <Button aria-label={copy().zoomIn} onClick={() => requestZoom({ action: 'in' })}>
          +
        </Button>
        <Button onClick={() => requestZoom({ action: 'fit' })}>{copy().fitShort}</Button>
      </div>
      <Show when={props.panel}>
        <aside class="surface-canvas-example-panel cr-glass" aria-label={copy().layers}>
          <h2>{copy().layers}</h2>
          <For each={model.layers().filter(({ kind }) => kind !== 'master')}>
            {(layer) => (
              <Button
                aria-pressed={model.selected() === layer.id}
                onClick={() => model.select(layer.id)}
              >
                {layer.name}
              </Button>
            )}
          </For>
        </aside>
      </Show>
    </div>
  );
}
