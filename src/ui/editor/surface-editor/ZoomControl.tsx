import { createEffect, createMemo, createSignal, on, onCleanup, untrack } from 'solid-js';
import type { Language } from '../../../platform/i18n/language';
import { Icon } from '../../icon/Icon';
import { control } from '../drawing-review/constants';
import type { SurfaceEditorCopy } from './copy';
import type { SurfaceEditorZoom } from './types';

const readoutInterval = 200;

export function ZoomControl(props: {
  zoom: SurfaceEditorZoom;
  copy: SurfaceEditorCopy;
  language: Language;
  inert: boolean;
}) {
  // One formatter per language: building one per zoom step was the hottest call in a pinch (issue 158).
  const format = createMemo(() => new Intl.NumberFormat(props.language, { style: 'percent' }));
  // A pinch changes the zoom every frame. Each text change costs a layout and a paint, so the
  // readout follows at most every 200 ms, showing the first and the last value of a burst.
  const [shown, show] = createSignal(untrack(() => props.zoom.percent));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    timer = undefined;
    if (shown() !== props.zoom.percent) {
      show(props.zoom.percent);
      timer = setTimeout(settle, readoutInterval);
    }
  };
  createEffect(
    on(
      () => props.zoom.percent,
      () => {
        if (!timer) settle();
      },
      { defer: true },
    ),
  );
  onCleanup(() => clearTimeout(timer));
  const percent = () => format().format(shown() / 100);
  return (
    <div
      class="surface-editor-zoom cr-glass"
      role="group"
      aria-label={props.copy.zoom}
      inert={props.inert}
    >
      <button
        type="button"
        data-control-id={control('view.zoomOut')}
        aria-label={props.copy.zoomOut}
        title={props.copy.zoomOut}
        onClick={() => props.zoom.onZoomOut()}
      >
        <Icon name="minus" />
      </button>
      <button
        type="button"
        data-control-id={control('view.fit')}
        aria-label={`${props.copy.fit} · ${percent()}`}
        title={props.copy.fit}
        onClick={() => props.zoom.onFit()}
      >
        {percent()}
      </button>
      <button
        type="button"
        data-control-id={control('view.zoomIn')}
        aria-label={props.copy.zoomIn}
        title={props.copy.zoomIn}
        onClick={() => props.zoom.onZoomIn()}
      >
        <Icon name="plus" />
      </button>
    </div>
  );
}
