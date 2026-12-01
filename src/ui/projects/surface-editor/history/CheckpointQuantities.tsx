import { createMemo, createSignal, For, Show } from 'solid-js';
import { formatArea, formatNumber, formatPercent } from '../../../../platform/format/number';
import type { Language } from '../../../../platform/i18n/language';
import type { CheckpointComparison } from '../../../../platform/projects/checkpoint.worker';
import { displayArea } from '../../../../platform/projects/planar-measurement';
import type { PlanarSurface } from '../../../../platform/projects/planar-types';
import { drawingCopy } from '../../../editor/drawing-review/copy';
import { layerName } from '../../../editor/drawing-review/layer-name';
import { surfaceCheckpointCopy } from '../../checkpoint-copy';
import { historyControl } from './controls';

type Row = { areaM2: { value: number | null }; percent: { value: number | null } };

export function CheckpointQuantities(props: {
  primary: PlanarSurface;
  other?: PlanarSurface;
  result?: CheckpointComparison | null;
  language: Language;
  imperial: boolean;
}) {
  const c = () => surfaceCheckpointCopy[props.language];
  const [unit, setUnit] = createSignal<'m' | 'ft'>();
  const units = () => unit() ?? (props.imperial ? 'ft' : 'm');
  const area = (value: number, signed = false) =>
    formatArea(displayArea(value, units()), `${units()}²`, props.language, signed);
  const format = (row?: Row) =>
    row?.areaM2.value != null
      ? area(row.areaM2.value)
      : row?.percent.value != null
        ? formatPercent(row.percent.value, props.language)
        : '—';
  const delta = (left?: Row, right?: Row) => {
    if (left?.areaM2.value != null && right?.areaM2.value != null) {
      const change = left.areaM2.value - right.areaM2.value;
      return area(change, true);
    }
    if (left?.percent.value == null || right?.percent.value == null) return '';
    const change = left.percent.value - right.percent.value;
    return formatNumber(change, props.language, 1, true) + ' pp';
  };

  const quantities = createMemo(() => {
    const initialResult = props.result;
    if (!initialResult) return [];
    const row = (id: string, label: string, a?: Row, b?: Row) => ({ id, label, a, b });
    const list = (key: 'layers' | 'categories') => {
      const left = initialResult.primary[key];
      const right = initialResult.other?.[key] ?? [];
      return [...new Set([...left, ...right].map(({ id }) => id))].map((id) => {
        const drawing = [...(props.primary.drawing ?? []), ...(props.other?.drawing ?? [])];
        const layer = drawing.find((item) => (item.key ?? String(item.id)) === id);
        const zero = (state: typeof initialResult.primary): Row => ({
          areaM2: { value: state.assessed.areaM2.value == null ? null : 0 },
          percent: { value: state.assessed.percent.value == null ? null : 0 },
        });
        return row(
          key + id,
          layer ? layerName(layer, drawingCopy(props.language)) : id,
          left.find((item) => item.id === id) ?? zero(initialResult.primary),
          right.find((item) => item.id === id) ??
            (initialResult.other && zero(initialResult.other)),
        );
      });
    };
    return [
      row('assessed', c().area, initialResult.primary.assessed, initialResult.other?.assessed),
      row('damage', c().unique, initialResult.primary.damage, initialResult.other?.damage),
      ...list('layers'),
      ...list('categories'),
    ];
  });

  return (
    <section class="project-pane">
      <h2>{c().measurements}</h2>
      <label>
        {c().unit}
        <select
          data-control-id={historyControl('unit')}
          value={units()}
          onChange={(e) => setUnit(e.currentTarget.value as 'm' | 'ft')}
        >
          <option value="m" selected={units() === 'm'}>
            m²
          </option>
          <option value="ft" selected={units() === 'ft'}>
            ft²
          </option>
        </select>
      </label>
      <Show when={!props.result}>
        <p role="status">{props.result === null ? c().error : c().computing}</p>
      </Show>
      <Show when={props.result?.primary.assessed.areaM2.value === null}>
        <p>{c().needsCalibration}</p>
      </Show>
      <dl class="review-facts">
        <For each={quantities()}>
          {(item) => (
            <>
              <dt>{item.label}</dt>
              <dd>
                {format(item.a)}
                <Show when={item.b}>
                  <small>
                    {format(item.b)}
                    <Show when={delta(item.a, item.b)}>
                      {(change) => (
                        <>
                          {' '}
                          · {c().delta} {change()}
                        </>
                      )}
                    </Show>
                  </small>
                </Show>
              </dd>
            </>
          )}
        </For>
      </dl>
    </section>
  );
}
