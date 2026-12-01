import { createUniqueId, Show, untrack } from 'solid-js';
import { formatArea, formatPercent } from '../../../../platform/format/number';
import { displayArea } from '../../../../platform/projects/planar-measurement';
import type { PlanarResult } from '../../../../platform/projects/planar-measurement';
import { layerControl } from './layer-control';
import { LayerPattern } from '../../../editor/drawing-review/LayerPattern';
import { layerName } from '../../../editor/drawing-review/layer-name';
import type { Layer } from '../../../editor/drawing-review/types';
import { Icon } from '../../../icon/Icon';
import type { LayersCopy } from './copy';
import { LayerButton } from './LayerButton';
import { LayerStyleSections } from './LayerStyleSections';
import type { LayersPanelProps } from './types';

export function LayerDetails(props: {
  id: string;
  panel: LayersPanelProps;
  layer: Layer;
  labels: LayersCopy;
  measurement: PlanarResult | undefined;
}) {
  const m = untrack(() => props.panel.model);
  const copy = () => props.panel.copy;
  const id = untrack(() => props.layer.id);
  const master = () => props.layer.kind === 'master';
  const folder = () => props.layer.kind === 'folder';
  const key = () => props.layer.key ?? String(id);
  const draft = () => m.drafts()[id];
  const children = () => m.layers().some((row) => row.parent === id);
  const folderTotal = () => props.measurement?.folders.find((item) => item.id === key());
  const quantity = () =>
    master()
      ? props.measurement?.master
      : props.measurement?.layers.find((item) => item.id === key());
  const area = (value: number | null | undefined) => {
    const { language } = props.panel;
    const unit = props.panel.unit === 'mm' ? 'cm' : props.panel.unit;
    return formatArea(value == null ? null : displayArea(value, unit), `${unit}²`, language);
  };
  const removeReasonId = createUniqueId();
  const removeReason = () =>
    children() ? copy().removeHelp : draft() ? copy().removeDraft : undefined;
  const update = (changes: Partial<Layer>) => void m.update(id, changes);

  function Quantities(q: { value?: ReturnType<typeof quantity>; label?: string }) {
    return (
      <div class="surface-layer-quantities">
        <Show when={q.label}>
          <h3>{q.label}</h3>
        </Show>
        <dl>
          <div>
            <dt>{props.labels.coverage}</dt>
            <dd>{formatPercent(q.value?.percent.value, props.panel.language)}</dd>
          </div>
          <div>
            <dt>{props.labels.area}</dt>
            <dd>{area(q.value?.areaM2.value)}</dd>
          </div>
        </dl>
      </div>
    );
  }

  return (
    <div class="surface-layer-detail" id={props.id}>
      <div class="surface-layer-actions">
        <Show when={!folder()}>
          <LayerButton
            id="locked"
            label={props.labels.lock}
            icon={props.layer.locked ? 'lock' : 'unlock'}
            pressed={props.layer.locked}
            onClick={() => update({ locked: !props.layer.locked })}
          />
        </Show>
        <Show when={!master()}>
          <LayerButton
            id="up"
            label={copy().up}
            icon="up"
            disabled={!m.neighbor(1)}
            onClick={() => void m.move(1)}
          />
          <LayerButton
            id="down"
            label={copy().down}
            icon="down"
            disabled={!m.neighbor(-1)}
            onClick={() => void m.move(-1)}
          />
        </Show>
        <Show when={!folder()}>
          <LayerButton
            id="clear"
            label={props.labels.clearLayer}
            icon="eraser"
            disabled={
              props.layer.locked || !!draft() || !(props.layer.base || props.layer.marks.length)
            }
            onClick={() => update({ base: undefined, marks: [] })}
          />
        </Show>
        <Show when={!master() && !folder()}>
          <LayerButton
            id="clone"
            label={copy().clone}
            icon="copy"
            onClick={() => void m.add(props.layer.kind, props.layer)}
          />
        </Show>
        <Show when={!master()}>
          <LayerButton
            id="remove"
            label={copy().remove}
            icon="trash"
            disabled={!!removeReason()}
            describedBy={removeReason() ? removeReasonId : undefined}
            onClick={() => void m.remove()}
          />
        </Show>
        <Show when={folder() && children()}>
          <LayerButton
            id="expand"
            label={props.labels.showChildren}
            icon={props.layer.expanded ? 'collapse' : 'expand'}
            expanded={props.layer.expanded}
            onClick={() => update({ expanded: !props.layer.expanded })}
          />
        </Show>
      </div>
      <Show when={!master() && removeReason()}>
        <p id={removeReasonId} class="field-help">
          {removeReason()}
        </p>
      </Show>
      <Show when={folder()} fallback={<Quantities value={quantity()} />}>
        <Quantities label={props.labels.treatment} value={folderTotal()?.treatment} />
        <Quantities label={props.labels.condition} value={folderTotal()?.condition} />
      </Show>
      <Show when={!master()}>
        <div class="surface-layer-fields">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
              if (name !== props.layer.name) update({ name });
            }}
          >
            <label>
              {copy().name}
              <span class="surface-layer-name-field">
                <input
                  name="name"
                  maxlength={80}
                  data-control-id={layerControl('name')}
                  value={layerName(props.layer, copy())}
                />
                <button
                  type="submit"
                  aria-label={copy().rename}
                  title={copy().rename}
                  data-control-id={layerControl('rename')}
                >
                  <Icon name="check" size={16} />
                </button>
              </span>
            </label>
          </form>
          <Show when={!folder()}>
            <label>
              {copy().opacity}
              <span class="surface-layer-opacity">
                <input
                  type="range"
                  min={0}
                  max={100}
                  data-control-id={layerControl('opacity')}
                  value={props.layer.opacity}
                  onChange={(event) => update({ opacity: event.currentTarget.valueAsNumber })}
                />
                <span>{formatPercent(props.layer.opacity, props.panel.language)}</span>
              </span>
            </label>
            <label>
              {copy().color}
              <span class="surface-layer-color">
                <input
                  type="color"
                  data-control-id={layerControl('color')}
                  value={props.layer.color}
                  onChange={(event) => update({ color: event.currentTarget.value })}
                />
                <span>{props.layer.color.toUpperCase()}</span>
              </span>
            </label>
          </Show>
        </div>
      </Show>
      <Show when={!master() && !folder() && props.panel.vault}>
        {(vault) => (
          <div class="surface-layer-fields">
            <LayerPattern
              vault={vault()}
              value={props.layer.pattern}
              copy={copy()}
              onValue={(pattern) => {
                if (!pattern) return update({ pattern });
                update({
                  pattern,
                  fill: 'hatch',
                  style: {
                    ...props.layer.style,
                    pattern: { visible: true, opacity: props.layer.style?.pattern?.opacity },
                  },
                });
              }}
            />
          </div>
        )}
      </Show>
      <Show when={!master() && !folder()}>
        <LayerStyleSections
          layer={props.layer}
          language={props.panel.language}
          onStyle={(style) => update({ style })}
        />
      </Show>
    </div>
  );
}
