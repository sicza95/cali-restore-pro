import { createEffect, For, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import type { CalibrationAxis, LengthUnit } from '../../../../platform/projects/planar-types';
import type { Units } from '../../../../platform/projects/types';
import { Icon } from '../../../icon/Icon';
import { surfaceEditorControl } from '../constants';
import type { MeasureDraft } from './createMeasureDraft';
import { measureCopy } from './copy';
import './styles.css';

export const measureControl = (key: string) => surfaceEditorControl(`measure.${key}`);

export const systemUnits: Record<Units, readonly LengthUnit[]> = {
  metric: ['mm', 'cm', 'm'],
  imperial: ['in', 'ft'],
};

const format = (value: number | undefined) =>
  value === undefined ? '' : String(Number(value.toFixed(value < 10 ? 3 : 2)));
const parse = (value: string) => (value.trim() ? Number(value.replace(',', '.')) : undefined);

/** Measure mode's contextual bar: units for the surface, typed sizes and line actions. */
export function MeasureBar(props: {
  language: Language;
  draft: MeasureDraft;
  /** The surface's own system, or null to follow the object and project. */
  system: Units | null;
  inherited: Units;
  onSystem: (system: Units | null) => void;
  helpId: string;
}) {
  const c = () => measureCopy[props.language];
  const d = () => props.draft;
  const effective = () => props.system ?? props.inherited;
  const size = (axis: CalibrationAxis) => (
    <label class="measure-size">
      <span>{axis === 'x' ? c().width : c().height}</span>
      <input
        type="text"
        inputmode="decimal"
        data-control-id={measureControl(axis === 'x' ? 'width' : 'height')}
        value={format(d().sizes()[axis])}
        placeholder="—"
        disabled={d().busy() || d().fromLine(axis)}
        onChange={(event) => void d().setSize(axis, parse(event.currentTarget.value))}
      />
      <span class="measure-unit">{d().unit()}</span>
    </label>
  );
  return (
    <div class="measure-bar cr-glass" role="group" aria-label={c().bar}>
      <select
        class="measure-select"
        aria-label={c().system}
        data-control-id={measureControl('system')}
        disabled={d().busy()}
        onChange={(event) => {
          const value = event.currentTarget.value;
          props.onSystem(value === 'inherit' ? null : (value as Units));
        }}
      >
        <option value="inherit" selected={props.system === null}>
          {c().inherit} ({c()[props.inherited]})
        </option>
        <option value="metric" selected={props.system === 'metric'}>
          {c().metric}
        </option>
        <option value="imperial" selected={props.system === 'imperial'}>
          {c().imperial}
        </option>
      </select>
      <select
        class="measure-select"
        aria-label={c().unit}
        data-control-id={measureControl('unit')}
        disabled={d().busy()}
        onChange={(event) => void d().setUnit(event.currentTarget.value as LengthUnit)}
      >
        <For each={systemUnits[effective()]}>
          {(unit) => (
            <option value={unit} selected={d().unit() === unit}>
              {unit}
            </option>
          )}
        </For>
      </select>
      {size('x')}
      {size('y')}
      <div class="measure-actions">
        <button
          type="button"
          data-control-id={measureControl('add.x')}
          disabled={d().busy()}
          aria-describedby={props.helpId}
          onClick={() => d().add('x')}
        >
          {c().addX}
        </button>
        <button
          type="button"
          data-control-id={measureControl('add.y')}
          disabled={d().busy()}
          aria-describedby={props.helpId}
          onClick={() => d().add('y')}
        >
          {c().addY}
        </button>
        <Show when={d().selected()}>
          <button
            type="button"
            class="measure-remove"
            data-control-id={measureControl('remove')}
            aria-label={c().remove}
            title={c().remove}
            disabled={d().busy()}
            onClick={() => void d().remove()}
          >
            <Icon name="trash" />
          </button>
        </Show>
      </div>
    </div>
  );
}

/** The length field on a scale line. A new line focuses its field so the length can be typed. */
export function MeasureLengthField(props: {
  language: Language;
  draft: MeasureDraft;
  axis: CalibrationAxis;
}) {
  const c = () => measureCopy[props.language];
  let field: HTMLInputElement | undefined;
  createEffect(() => {
    if (props.draft.pending() && props.draft.selected() === props.axis) field?.focus();
  });
  return (
    <span class="measure-length">
      <input
        ref={(element) => (field = element)}
        type="text"
        inputmode="decimal"
        data-control-id={measureControl(`length.${props.axis}`)}
        aria-label={`${props.axis === 'x' ? c().lineX : c().lineY} (${props.draft.unit()})`}
        value={format(props.draft.length(props.axis))}
        disabled={props.draft.busy()}
        onFocus={() => props.draft.select(props.axis)}
        onChange={(event) => {
          const length = parse(event.currentTarget.value);
          if (length !== undefined) void props.draft.setLength(props.axis, length);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && props.draft.pending()) {
            event.preventDefault();
            event.stopPropagation();
            props.draft.discard();
          }
        }}
      />
      <span aria-hidden="true">{props.draft.unit()}</span>
    </span>
  );
}
