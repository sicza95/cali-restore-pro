import { Show } from 'solid-js';
import type { JSX } from 'solid-js';
import type { SurfaceEditorCopy } from './copy';
import type { SurfaceEditorPanel } from './types';

export function PanelHost(props: {
  id: string;
  panel: SurfaceEditorPanel | undefined;
  copy: SurfaceEditorCopy;
  layers: JSX.Element;
  history: JSX.Element;
  inert: boolean;
  panelRef: (element: HTMLElement) => void;
}) {
  return (
    <aside
      id={props.id}
      ref={props.panelRef}
      class="surface-editor-panel cr-glass"
      aria-label={props.panel && props.copy.panel[props.panel]}
      hidden={!props.panel}
      inert={props.inert}
    >
      <Show when={props.panel === 'layers'}>{props.layers}</Show>
      <Show when={props.panel === 'history'}>{props.history}</Show>
    </aside>
  );
}
