import { For, Show } from 'solid-js';
import { cropRing, isQuadCrop } from '../../../../platform/projects/planar-crop';
import { defaultPreparation } from '../../../../platform/projects/planar-preparation';
import type {
  Point,
  Preparation,
  Quad,
  SourceFrame,
} from '../../../../platform/projects/planar-types';
import type { Language } from '../../../../platform/i18n/language';
import { moveCropHandle } from '../../surface-canvas/crop-geometry';
import { cropAdjustments, cropControl } from './constants';
import { cropCopy } from './copy';
import './styles.css';

type Controls = {
  language: Language;
  input: Preparation;
  source: SourceFrame;
  edit: (input: Preparation) => boolean;
};

export function CropActions(
  props: Controls & {
    busy: boolean;
    panelOpen: boolean;
    togglePanel: () => void;
    apply: () => void;
    discard: () => void;
  },
) {
  const c = () => cropCopy[props.language];
  const free = () => isQuadCrop(props.input.crop);
  return (
    <div class="crop-actions cr-glass" role="group" aria-label={c().actions}>
      <button
        type="button"
        data-control-id={cropControl('flip')}
        aria-pressed={props.input.flip}
        onClick={() => props.edit({ ...props.input, legacy: undefined, flip: !props.input.flip })}
      >
        {c().flip}
      </button>
      <button
        type="button"
        data-control-id={cropControl('turn')}
        onClick={() => {
          const quarterTurns = ((props.input.quarterTurns + 1) % 4) as Preparation['quarterTurns'];
          props.edit({ ...props.input, legacy: undefined, quarterTurns });
        }}
      >
        {c().turn}
      </button>
      <button
        type="button"
        data-control-id={cropControl('free')}
        aria-pressed={free()}
        disabled={free()}
        onClick={() =>
          props.edit({
            ...props.input,
            legacy: undefined,
            crop: { kind: 'quad', points: cropRing(props.input.crop) as Quad },
          })
        }
      >
        {c().free}
      </button>
      <button
        type="button"
        data-control-id={cropControl('reset')}
        onClick={() => props.edit(defaultPreparation(props.source))}
      >
        {c().resetFrame}
      </button>
      <Show when={!props.panelOpen}>
        <button
          type="button"
          data-control-id={cropControl('show')}
          onClick={() => props.togglePanel()}
        >
          {c().show}
        </button>
      </Show>
      <button
        type="button"
        data-control-id={cropControl('discard')}
        disabled={props.busy}
        onClick={() => props.discard()}
      >
        {c().discard}
      </button>
      <button
        type="button"
        class="crop-primary"
        data-control-id={cropControl('apply')}
        disabled={props.busy}
        onClick={() => props.apply()}
      >
        {c().apply}
      </button>
    </div>
  );
}

const arrows: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export function CropAdjustments(
  props: Controls & {
    hide: () => void;
    focusHandle: (index: number | undefined) => void;
  },
) {
  const c = () => cropCopy[props.language];
  return (
    <section class="crop-adjustments cr-glass" aria-label={c().adjustments}>
      <div class="crop-adjustment-fields">
        <For each={cropAdjustments}>
          {({ key, unit, max, factor }) => {
            const value = () => Number((props.input[key] * factor).toFixed(4));
            const disabled = () => factor === 100 && isQuadCrop(props.input.crop);
            const change = (next: number) =>
              props.edit({
                ...props.input,
                legacy: undefined,
                [key]: Math.max(-max, Math.min(max, next)) / factor,
              });
            return (
              <fieldset class="crop-adjustment" disabled={disabled()}>
                <legend>{c()[key]}</legend>
                <div class="crop-adjustment-range">
                  <span>
                    {-max}
                    {unit}
                  </span>
                  <span>
                    {max}
                    {unit}
                  </span>
                  <input
                    type="range"
                    min={-max}
                    max={max}
                    value={value()}
                    aria-label={c()[key]}
                    data-control-id={cropControl(`${key}.slider`)}
                    onInput={(event) => change(event.currentTarget.valueAsNumber)}
                  />
                </div>
                <input
                  type="number"
                  min={-max}
                  max={max}
                  step="any"
                  value={value()}
                  aria-label={`${c()[key]} · ${c().value} (${unit})`}
                  data-control-id={cropControl(`${key}.number`)}
                  onChange={(event) => {
                    const field = event.currentTarget;
                    if (Number.isFinite(field.valueAsNumber)) change(field.valueAsNumber);
                    field.value = String(value());
                  }}
                />
                <button
                  type="button"
                  data-control-id={cropControl(`${key}.reset`)}
                  aria-label={`${c().reset} · ${c()[key]}`}
                  onClick={() => change(0)}
                >
                  {c().reset}
                </button>
              </fieldset>
            );
          }}
        </For>
      </div>
      <div class="crop-adjustment-footer">
        <details class="crop-handle-keys">
          <summary data-control-id={cropControl('handles')}>{c().frame}</summary>
          <p>{c().handleHelp}</p>
          <div>
            <For each={c().handles}>
              {(label, index) => (
                <button
                  type="button"
                  data-control-id={cropControl(`handle.${index()}`)}
                  onFocus={() => props.focusHandle(index())}
                  onBlur={() => props.focusHandle(undefined)}
                  onKeyDown={(event) => {
                    const arrow = arrows[event.key];
                    if (!arrow) return;
                    event.preventDefault();
                    const scale = Math.max(
                      1,
                      Math.min(props.source.width, props.source.height) / 300,
                    );
                    const step = scale * (event.shiftKey ? 10 : 1);
                    const input = moveCropHandle(props.input, props.source, index(), [
                      arrow[0] * step,
                      arrow[1] * step,
                    ]);
                    props.edit(input);
                  }}
                >
                  {label}
                </button>
              )}
            </For>
          </div>
        </details>
        <button type="button" data-control-id={cropControl('hide')} onClick={() => props.hide()}>
          {c().hide}
        </button>
      </div>
    </section>
  );
}
