import { createUniqueId, For, Show } from 'solid-js';
import { layerName } from '../../../editor/drawing-review/DrawingLayers';
import type { Layer, LayerMove } from '../../../editor/drawing-review/types';
import { Icon } from '../../../icon/Icon';
import type { LayersCopy } from './copy';
import { layerControl } from './layer-control';
import type { LayersPanelProps } from './types';

export function LayerMoveMenu(props: {
  layer: Layer;
  panel: LayersPanelProps;
  labels: LayersCopy;
  open: boolean;
  setOpen: (open: boolean) => void;
  move: (destination: LayerMove) => Promise<void>;
}) {
  const menuId = createUniqueId();
  const id = () => props.layer.id;
  const model = () => props.panel.model;
  const label = () => props.labels.move + ' · ' + layerName(props.layer, props.panel.copy);
  let trigger!: HTMLButtonElement;
  let menu!: HTMLDivElement;

  const items = () => Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  function open(last = false) {
    props.setOpen(true);
    queueMicrotask(() => {
      if (menu?.isConnected)
        items()
          .at(last ? -1 : 0)
          ?.focus();
    });
  }
  function close() {
    props.setOpen(false);
    trigger.focus();
  }
  function blur(event: FocusEvent) {
    const next = event.relatedTarget;
    if (props.open && next !== trigger && !(next instanceof Node && menu.contains(next)))
      props.setOpen(false);
  }
  function navigate(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = items();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const offset = event.key === 'ArrowDown' ? 1 : -1;
    const next = (index + offset + buttons.length) % buttons.length;
    buttons.at(event.key === 'Home' ? 0 : event.key === 'End' ? -1 : next)?.focus();
  }
  function move(destination: LayerMove) {
    close();
    void props.move(destination);
  }

  return (
    <>
      <button
        type="button"
        ref={(element) => (trigger = element)}
        class="surface-layer-grip"
        data-control-id={layerControl('move')}
        aria-label={label()}
        title={label()}
        aria-haspopup="menu"
        aria-expanded={props.open}
        aria-controls={props.open ? menuId : undefined}
        onClick={() => (props.open ? close() : open())}
        onFocusOut={blur}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            open(event.key === 'ArrowUp');
          } else if (event.key === 'Escape' && props.open) navigate(event);
        }}
      >
        <Icon name="grip" size={14} />
      </button>
      <Show when={props.open}>
        <div
          ref={(element) => (menu = element)}
          id={menuId}
          role="menu"
          aria-label={label()}
          class="surface-layer-move-menu"
          onKeyDown={navigate}
          onFocusOut={blur}
        >
          <For each={['up', 'down'] as const}>
            {(direction) => {
              const target = () => model().neighbor(direction === 'up' ? 1 : -1, id());
              return (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  data-control-id={layerControl(direction === 'up' ? 'moveUp' : 'moveDown')}
                  aria-disabled={!target()}
                  onClick={() => {
                    const sibling = target();
                    if (sibling)
                      move({
                        placement: direction === 'up' ? 'after' : 'before',
                        target: sibling.id,
                      });
                  }}
                >
                  {props.panel.copy[direction]}
                </button>
              );
            }}
          </For>
          <For
            each={model()
              .parentChoices(id())
              .filter((folder) => folder.id !== props.layer.parent)}
          >
            {(folder) => (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                data-control-id={layerControl('moveInto')}
                onClick={() => move({ placement: 'inside', target: folder.id })}
              >
                {props.labels.moveInto(layerName(folder, props.panel.copy))}
              </button>
            )}
          </For>
          <Show when={props.layer.parent}>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-control-id={layerControl('moveOut')}
              onClick={() => move({ placement: 'out' })}
            >
              {props.labels.moveOut}
            </button>
          </Show>
        </div>
      </Show>
    </>
  );
}
