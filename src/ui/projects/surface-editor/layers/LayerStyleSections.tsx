import { createSignal, createUniqueId, For, Show } from 'solid-js';
import type { ParentProps } from 'solid-js';
import { formatPercent } from '../../../../platform/format/number';
import {
  layerPatternTypes,
  layerStyle,
  layerStyleBounds,
} from '../../../../platform/projects/layer-style';
import type { LayerPatternType, LayerStyle } from '../../../../platform/projects/layer-style';
import { layerStyleCopy as copy } from './copy';
import type { Layer } from '../../../editor/drawing-review/types';
import { LayerButton } from './LayerButton';
import { layerControl } from './layer-control';
import './layer-style.css';

type SectionName = keyof LayerStyle;
type RangeName = keyof typeof layerStyleBounds;
type Language = keyof typeof copy;

function StyleSection(
  props: ParentProps<{
    name: SectionName;
    language: Language;
    visible: boolean;
    onVisibility: () => void;
  }>,
) {
  const [open, setOpen] = createSignal(false);
  const body = createUniqueId();
  const labels = () => copy[props.language];
  const title = () => labels()[props.name];
  const settings = () => title() + ' ' + labels().settings;
  return (
    <div class="surface-layer-style-section">
      <div class="surface-layer-style-heading">
        <span>{title()}</span>
        <LayerButton
          id={`${props.name}.visibility`}
          label={title() + ' · ' + labels().visibility}
          icon={props.visible ? 'eye' : 'eyeOff'}
          pressed={props.visible}
          onClick={() => props.onVisibility()}
        />
        <LayerButton
          id={`${props.name}.settings`}
          label={settings()}
          icon={open() ? 'collapse' : 'expand'}
          expanded={open()}
          controls={open() ? body : undefined}
          onClick={() => setOpen(!open())}
        />
      </div>
      <Show when={open()}>
        <div
          class="surface-layer-fields surface-layer-style-fields"
          id={body}
          role="group"
          aria-label={settings()}
        >
          {props.children}
        </div>
      </Show>
    </div>
  );
}

function StyleRange(props: {
  section: SectionName;
  name: RangeName;
  language: Language;
  value: number;
  onValue: (value: number) => void;
}) {
  return (
    <label>
      {copy[props.language][props.name]}
      <span class="surface-layer-opacity">
        <input
          type="range"
          min={layerStyleBounds[props.name][0]}
          max={layerStyleBounds[props.name][1]}
          value={props.value}
          data-control-id={layerControl(`${props.section}.${props.name}`)}
          aria-valuetext={
            props.name === 'opacity'
              ? formatPercent(props.value, props.language)
              : `${props.value} px`
          }
          onChange={(event) => props.onValue(event.currentTarget.valueAsNumber)}
        />
        <span aria-hidden="true">
          {props.name === 'opacity'
            ? formatPercent(props.value, props.language)
            : `${props.value} px`}
        </span>
      </span>
    </label>
  );
}

export function LayerStyleSections(props: {
  layer: Layer;
  language: Language;
  onStyle: (style: LayerStyle) => void;
}) {
  const style = () => layerStyle(props.layer);
  function change<K extends SectionName>(section: K, fields: NonNullable<LayerStyle[K]>) {
    props.onStyle({
      ...props.layer.style,
      [section]: { ...props.layer.style?.[section], ...fields },
    });
  }

  return (
    <div class="surface-layer-styles">
      <For each={['fill', 'pattern', 'outline'] as const}>
        {(section) => (
          <StyleSection
            name={section}
            language={props.language}
            visible={style()[section].visible}
            onVisibility={() => change(section, { visible: !style()[section].visible })}
          >
            <StyleRange
              section={section}
              name="opacity"
              language={props.language}
              value={style()[section].opacity}
              onValue={(opacity) => change(section, { opacity })}
            />
            <Show when={section === 'pattern'}>
              <label>
                {copy[props.language].type}
                <select
                  data-control-id={layerControl('pattern.type')}
                  value={style().pattern.type}
                  onChange={(event) =>
                    change('pattern', { type: event.currentTarget.value as LayerPatternType })
                  }
                >
                  <For each={layerPatternTypes}>
                    {(type) => (
                      <option value={type} selected={type === style().pattern.type}>
                        {copy[props.language][type]}
                      </option>
                    )}
                  </For>
                </select>
              </label>
            </Show>
            <Show when={section !== 'fill' && section}>
              {(name) => (
                <StyleRange
                  section={name()}
                  name="stroke"
                  language={props.language}
                  value={style()[name()].stroke}
                  onValue={(stroke) => change(name(), { stroke })}
                />
              )}
            </Show>
            <Show when={section === 'pattern'}>
              <StyleRange
                section="pattern"
                name="spacing"
                language={props.language}
                value={style().pattern.spacing}
                onValue={(spacing) => change('pattern', { spacing })}
              />
            </Show>
          </StyleSection>
        )}
      </For>
    </div>
  );
}
