import { For, untrack } from 'solid-js';
import { SaveStatus } from '../../controls/save-status/SaveStatus';
import { Icon } from '../../icon/Icon';
import { control } from '../drawing-review/constants';
import { workspaceCopy } from '../drawing-review/workspace-copy';
import { modeButtons, panelButtons, surfaceEditorControl } from './constants';
import type { SurfaceEditorCopy } from './copy';
import type { SurfaceEditorProps } from './types';

export function SurfaceTopBar(props: {
  editor: SurfaceEditorProps;
  copy: SurfaceEditorCopy;
  drawerId: string;
  panelId: string;
  barRef: (element: HTMLElement) => void;
  menuRef: (element: HTMLButtonElement) => void;
}) {
  const editor = untrack(() => props.editor);
  return (
    <header class="surface-editor-bar cr-glass" ref={props.barRef}>
      <button
        ref={props.menuRef}
        type="button"
        data-control-id={surfaceEditorControl('drawer.menu')}
        aria-label={props.copy.menu}
        aria-controls={props.drawerId}
        aria-expanded={editor.drawerOpen}
        title={props.copy.menu}
        onClick={() => editor.onDrawer(!editor.drawerOpen)}
      >
        <Icon name="menu" />
      </button>
      <div class="surface-editor-bar-actions" inert={editor.drawerOpen}>
        <button
          type="button"
          data-control-id={control('history.undo')}
          aria-label={editor.undo.label}
          title={editor.undo.label}
          disabled={editor.undo.disabled}
          onClick={() => editor.undo.onUndo()}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          data-control-id={control('history.redo')}
          aria-label={editor.redo.label}
          title={editor.redo.label}
          disabled={editor.redo.disabled}
          onClick={() => editor.redo.onRedo()}
        >
          <Icon name="redo" />
        </button>
        <div class="surface-editor-modes" role="group" aria-label={props.copy.modes}>
          <For each={modeButtons}>
            {({ id, icon }) => (
              <button
                type="button"
                data-control-id={surfaceEditorControl(`mode.${id}`)}
                data-mode={id}
                aria-label={props.copy.mode[id]}
                title={props.copy.mode[id]}
                aria-pressed={editor.mode === id}
                disabled={!editor.enabledModes.includes(id)}
                onClick={() => editor.onMode(id)}
              >
                <Icon name={icon} />
                <span class="surface-editor-bar-label">{props.copy.mode[id]}</span>
              </button>
            )}
          </For>
        </div>
        <div class="surface-editor-panel-toggles" role="group" aria-label={props.copy.panels}>
          <For each={panelButtons}>
            {({ id, icon }) => (
              <button
                type="button"
                data-control-id={surfaceEditorControl(`panel.${id}`)}
                aria-label={props.copy.panel[id]}
                title={props.copy.panel[id]}
                aria-pressed={editor.panel === id}
                aria-controls={props.panelId}
                onClick={() => editor.onPanel(editor.panel === id ? undefined : id)}
              >
                <Icon name={icon} />
                <span class="surface-editor-bar-label">{props.copy.panel[id]}</span>
              </button>
            )}
          </For>
        </div>
        <SaveStatus state={editor.saveState} labels={workspaceCopy(editor.language).save} />
      </div>
    </header>
  );
}
