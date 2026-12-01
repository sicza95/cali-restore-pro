import { createSignal, createUniqueId, For, Show, untrack } from 'solid-js';
import { layerControl } from './layer-control';
import { DrawingDraftBar } from '../../../editor/drawing-review/DrawingHistory';
import { layerName } from '../../../editor/drawing-review/layer-name';
import type { LayerMove } from '../../../editor/drawing-review/types';
import { Icon } from '../../../icon/Icon';
import { AddLayer } from './AddLayer';
import { layersCopy } from './copy';
import { createLayerDrag } from './createLayerDrag';
import { createLayerMeasurements } from './createLayerMeasurements';
import { LayerButton } from './LayerButton';
import { LayerDetails } from './LayerDetails';
import { LayerMoveMenu } from './LayerMoveMenu';
import type { LayersPanelProps } from './types';
import './styles.css';

export function LayersPanel(props: LayersPanelProps) {
  const m = untrack(() => props.model);
  const [open, setOpen] = createSignal<number>();
  const [moveMenu, setMoveMenu] = createSignal<number>();
  const drag = createLayerDrag(m, () => setMoveMenu(undefined));
  let panel!: HTMLFieldSetElement;
  const labels = () => layersCopy[props.language];
  const showing = () => open() === m.selected();
  const measurements = createLayerMeasurements(() => (showing() ? props.state : undefined));

  async function moveWithFocus(id: number, destination: LayerMove) {
    await m.move(id, destination);
    if (document.activeElement === document.body) {
      panel
        .querySelector<HTMLButtonElement>(
          `[data-layer-id="${id}"] > .surface-layer-row > .surface-layer-grip`,
        )
        ?.focus();
    }
  }

  function Rows(tree: { parent: number }) {
    const ids = () =>
      m
        .layers()
        .filter((row) => row.parent === tree.parent)
        .map((row) => row.id)
        .reverse();
    return (
      <ul class="surface-layer-list">
        <For each={ids()}>
          {(id) => {
            const layer = () => m.layers().find((row) => row.id === id)!;
            const detailsId = createUniqueId();
            const master = () => layer().kind === 'master';
            const folder = () => layer().kind === 'folder';
            const name = () => layerName(layer(), props.copy);
            const active = () => m.selected() === id;
            const expanded = () => active() && open() === id;
            const draft = () => m.drafts()[id];
            const visible = () => (master() ? layer().applies !== false : layer().visible);
            return (
              <li
                class="surface-layer"
                data-layer-id={id}
                data-master={master()}
                data-active={active()}
              >
                <div
                  class="surface-layer-row"
                  data-drag-source={drag.source() === id || undefined}
                  data-drop={drag.drop()?.target === id ? drag.drop()?.placement : undefined}
                >
                  <Show when={!master()}>
                    <LayerMoveMenu
                      layer={layer()}
                      panel={props}
                      labels={labels()}
                      open={moveMenu() === id}
                      setOpen={(next) => setMoveMenu(next ? id : undefined)}
                      move={(destination) => moveWithFocus(id, destination)}
                    />
                  </Show>
                  <button
                    type="button"
                    class="surface-layer-select"
                    data-control-id={layerControl('select')}
                    aria-pressed={active()}
                    onClick={() => {
                      if (!active()) setOpen(undefined);
                      m.select(id);
                    }}
                  >
                    <Show when={!folder()} fallback={<Icon name="folder" size={14} />}>
                      <span class="surface-layer-swatch" style={{ background: layer().color }} />
                    </Show>
                    <span class="surface-layer-name">
                      {name()}
                      <Show when={draft()?.pending.length}>
                        {(count) => (
                          <small>
                            {props.copy.pending} {count()}
                          </small>
                        )}
                      </Show>
                      <Show when={draft()?.undone.length}>
                        {(count) => (
                          <small>
                            {props.copy.undone} {count()}
                          </small>
                        )}
                      </Show>
                    </span>
                  </button>
                  <LayerButton
                    id="visibility"
                    label={(master() ? labels().applies : props.copy.visibility) + ' · ' + name()}
                    icon={visible() ? 'eye' : 'eyeOff'}
                    pressed={visible()}
                    onClick={() =>
                      void m.update(
                        id,
                        master() ? { applies: !visible() } : { visible: !visible() },
                      )
                    }
                  />
                  <LayerButton
                    id="properties"
                    label={props.copy.properties + ' · ' + name()}
                    icon={expanded() ? 'collapse' : 'expand'}
                    expanded={expanded()}
                    controls={expanded() ? detailsId : undefined}
                    onClick={() => {
                      if (expanded()) setOpen(undefined);
                      else {
                        m.select(id);
                        setOpen(id);
                      }
                    }}
                  />
                </div>
                <Show when={expanded()}>
                  <LayerDetails
                    id={detailsId}
                    panel={props}
                    layer={layer()}
                    labels={labels()}
                    measurement={measurements()}
                  />
                </Show>
                <Show when={folder() && (layer().expanded || drag.openFolders().includes(id))}>
                  <Show when={m.layers().some((row) => row.parent === id)}>
                    <Rows parent={id} />
                  </Show>
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
    );
  }

  return (
    <Show
      when={props.state}
      fallback={<p class="surface-layers-empty">{props.copy.unavailable}</p>}
    >
      <fieldset
        ref={(element) => (panel = element)}
        class="surface-layers"
        disabled={m.busy()}
        aria-label={labels().layers}
        data-dragging={drag.source() !== undefined || undefined}
        on:pointerdown={drag.start}
        on:pointermove={drag.track}
        on:pointerup={drag.finish}
        on:pointercancel={drag.cancel}
        on:lostpointercapture={drag.cancel}
        on:click={drag.click}
        on:touchmove={drag.touchMove}
        on:contextmenu={drag.contextMenu}
      >
        <AddLayer model={m} copy={props.copy} labels={labels()} workPhases={props.workPhases} />
        <DrawingDraftBar
          model={m}
          copy={props.copy}
          onCommit={() => void m.commitDraft()}
          onDiscard={() => void m.discardDraft()}
        />
        <Show when={m.failed()}>
          <p role="status">{labels().saveFailed}</p>
        </Show>
        <Rows parent={0} />
      </fieldset>
    </Show>
  );
}
