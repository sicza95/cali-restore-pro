import { createEffect, For, on, onCleanup } from 'solid-js';
import { Icon } from '../../icon/Icon';
import { surfaceEditorControl } from './constants';
import type { SurfaceEditorCopy } from './copy';
import type { SurfaceEditorDrawer } from './types';

export function EditorDrawer(props: {
  open: boolean;
  id: string;
  copy: SurfaceEditorCopy;
  content: SurfaceEditorDrawer;
  onClose: () => void;
  returnFocus: () => void;
}) {
  let drawer!: HTMLElement;
  let close!: HTMLButtonElement;
  createEffect(
    on(
      () => props.open,
      (open, wasOpen) => {
        if (!open) {
          if (wasOpen) props.returnFocus();
          return;
        }
        close.focus();
        const keydown = (event: KeyboardEvent) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            props.onClose();
          }
          if (event.key !== 'Tab') return;
          const stops = [...drawer.querySelectorAll<HTMLElement>('a[href], button, select')].filter(
            (element) => !element.matches(':disabled'),
          );
          const boundary = event.shiftKey ? stops.at(-1) : stops[0];
          const limit = event.shiftKey ? stops[0] : stops.at(-1);
          if (document.activeElement !== limit && drawer.contains(document.activeElement)) return;
          event.preventDefault();
          boundary?.focus();
        };
        document.addEventListener('keydown', keydown);
        onCleanup(() => document.removeEventListener('keydown', keydown));
      },
    ),
  );

  return (
    <>
      <div class="surface-editor-scrim" aria-hidden="true" onClick={() => props.onClose()} />
      <div
        ref={(element) => (drawer = element)}
        id={props.id}
        class="surface-editor-drawer cr-glass"
        role="dialog"
        aria-modal={props.open || undefined}
        aria-label={props.copy.menu}
        inert={!props.open}
      >
        <div class="surface-editor-drawer-actions">
          <a
            class="surface-editor-link"
            href={props.content.backHref}
            data-control-id={surfaceEditorControl('drawer.back')}
            onClick={(event) => {
              if (
                !props.content.onBack ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              props.content.onBack();
            }}
          >
            <Icon name="back" />
            {props.content.backLabel}
          </a>
          <button
            ref={(element) => (close = element)}
            type="button"
            data-control-id={surfaceEditorControl('drawer.close')}
            aria-label={props.copy.closeMenu}
            title={props.copy.closeMenu}
            onClick={() => props.onClose()}
          >
            <Icon name="close" />
          </button>
        </div>
        <label class="surface-editor-surface-picker">
          {props.copy.surfaces}
          <select
            value={props.content.currentId}
            data-control-id={surfaceEditorControl('drawer.surface')}
            onChange={(event) => props.content.onSelect(event.currentTarget.value)}
          >
            <For each={props.content.surfaces}>
              {(surface) => (
                <option value={surface.id} selected={surface.id === props.content.currentId}>
                  {surface.name}
                </option>
              )}
            </For>
          </select>
        </label>
        <section>
          <h2>{props.copy.settings}</h2>
          <p>{props.copy.settingsUnavailable}</p>
        </section>
      </div>
    </>
  );
}
