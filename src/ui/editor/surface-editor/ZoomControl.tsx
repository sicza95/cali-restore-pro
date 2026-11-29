import type { Language } from '../../../platform/i18n/language';
import { Icon } from '../../icon/Icon';
import { control } from '../drawing-review/constants';
import type { SurfaceEditorCopy } from './copy';
import type { SurfaceEditorZoom } from './types';

export function ZoomControl(props: {
  zoom: SurfaceEditorZoom;
  copy: SurfaceEditorCopy;
  language: Language;
  inert: boolean;
}) {
  const percent = () =>
    new Intl.NumberFormat(props.language, { style: 'percent' }).format(props.zoom.percent / 100);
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
