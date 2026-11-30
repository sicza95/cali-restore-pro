import { createEffect, createUniqueId, on, untrack } from 'solid-js';
import { surfaceEditorCopy } from './copy';
import { EditorDrawer } from './EditorDrawer';
import { observeEditorInsets } from './insets';
import { PanelHost } from './PanelHost';
import { SurfaceTopBar } from './SurfaceTopBar';
import { ZoomControl } from './ZoomControl';
import type { SurfaceEditorProps } from './types';
import './styles.css';

export function SurfaceEditor(props: SurfaceEditorProps) {
  const copy = () => props.copy ?? surfaceEditorCopy[props.language];
  const id = createUniqueId();
  let menu!: HTMLButtonElement;
  let bar!: HTMLElement;
  let panel!: HTMLElement;
  let contextual!: HTMLDivElement;
  let bottom!: HTMLDivElement;
  let rail!: HTMLDivElement;
  const remeasure = observeEditorInsets(
    () => ({ bar, panel, contextual, bottom, rail }),
    (insets) => untrack(() => props.onInsets(insets)),
  );
  createEffect(on(() => [props.mode, props.panel], remeasure, { defer: true }));

  return (
    <section
      class="surface-editor"
      aria-label={copy().editor}
      data-drawer-open={props.drawerOpen || undefined}
    >
      <div class="surface-editor-canvas" inert={props.drawerOpen}>
        {props.canvas}
      </div>
      <SurfaceTopBar
        editor={props}
        copy={copy()}
        drawerId={`${id}-drawer`}
        panelId={`${id}-panel`}
        barRef={(element) => (bar = element)}
        menuRef={(element) => (menu = element)}
      />
      <div
        class="surface-editor-contextual"
        ref={(element) => (contextual = element)}
        inert={props.drawerOpen}
        hidden={!props.contextualBar}
      >
        {props.contextualBar}
      </div>
      <div class="surface-editor-overlays">
        <PanelHost
          id={`${id}-panel`}
          panel={props.panel}
          copy={copy()}
          layers={props.layersPanel}
          history={props.historyPanel}
          image={props.mode === 'image' ? props.imagePanel : undefined}
          emptyImage={props.emptyImage}
          inert={props.drawerOpen}
          panelRef={(element) => (panel = element)}
        />
        <div
          class="surface-editor-bottom"
          ref={(element) => (bottom = element)}
          inert={props.drawerOpen}
          hidden={!props.bottomPanel}
        >
          {props.bottomPanel}
        </div>
        <div
          class="surface-editor-rail"
          ref={(element) => (rail = element)}
          inert={props.drawerOpen}
          hidden={!props.leftRail}
        >
          {props.leftRail}
        </div>
        <div class="surface-editor-content" inert={props.drawerOpen}>
          {props.children}
        </div>
        <ZoomControl
          zoom={props.zoom}
          copy={copy()}
          language={props.language}
          inert={props.drawerOpen}
        />
        <EditorDrawer
          id={`${id}-drawer`}
          open={props.drawerOpen}
          copy={copy()}
          content={props.drawer}
          onClose={() => props.onDrawer(false)}
          returnFocus={() => menu.focus()}
        />
      </div>
    </section>
  );
}
