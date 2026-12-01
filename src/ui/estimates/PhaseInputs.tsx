import { Show } from 'solid-js';
import {
  estimateUnits,
  methods,
  modes,
  phaseRate,
  phaseRateKey,
  phaseRateUnit,
  smallestPositive,
} from './estimate-model';
import type { Phase } from './estimate-model';
import type { EstimateCopy } from '../../platform/estimates/copy';
import { phaseControl as id } from './estimate-controls';
import { ReviewNumber, ReviewSelect, validDecimal } from '../project-review/fields';
import { changeFactor, changeUnit, convertArea } from '../../platform/estimates/units';
import { calculatePhase } from '../../platform/estimates/calculate';
import { treatmentArea } from '../../platform/estimates/treatment-area';
import { formatArea, formatHours, formatNumber } from '../../platform/format/number';
import type { Language } from '../account-access/types';

export function PhaseInputs(props: {
  copy: EstimateCopy;
  language: Language;
  phase: Phase;
  measuring: boolean;
  currency: string;
  update: (value: Partial<Phase>) => void;
}) {
  const c = () => props.copy;
  const p = () => props.phase;
  const time = () => p().mode === 'time';
  const update = (value: Partial<Phase>) => props.update(value);
  const multiplier = () => p().factorDraft ?? p().multiplier;
  const area = () => {
    const phase = p();
    if (props.measuring) return null;
    if (phase.treatment) return treatmentArea(phase.treatment.contributions);
    return phase.quantity?.validity === 'valid' ? phase.quantity.area : null;
  };
  const measurement = () =>
    props.measuring
      ? 'computing'
      : p().measurement === 'stale'
        ? 'stale'
        : area() === null
          ? 'missing'
          : 'ready';
  const result = () => {
    try {
      return calculatePhase(
        props.measuring ? { ...p(), quantity: undefined, measurement: 'missing' } : p(),
        2,
      );
    } catch {
      return undefined;
    }
  };
  return (
    <>
      <h3>{c().breakdown}</h3>
      <div class="review-fields">
        <ReviewSelect
          id={id('measurement')}
          label={c().measurement}
          value={measurement()}
          options={['computing', 'missing', 'stale', 'ready']}
          text={(key) => c()[key]}
          disabled
          change={() => undefined}
        />
        <Show when={area() !== null}>
          <p class="review-note" data-measured-phase-area>
            {c().measuredArea} ·{' '}
            {formatArea(
              convertArea(
                area()!,
                p().treatment ? 'm²' : (p().quantity?.unit ?? 'm²'),
                p().units,
              ).round(18),
              p().units,
              props.language,
            )}
          </p>
        </Show>
        <Show when={p().measurement === 'stale' && area() !== null}>
          <button
            type="button"
            data-control-id={id('acknowledge')}
            onClick={() => update({ measurement: 'ready' })}
          >
            {c().acknowledge}
          </button>
        </Show>
        <ReviewSelect
          id={id('units')}
          label={c().units}
          value={p().units}
          options={estimateUnits}
          change={(units) => {
            try {
              update(changeUnit(p(), units));
            } catch {
              update({ units });
            }
          }}
        />
        <ReviewSelect
          id={id('mode')}
          label={c().mode}
          value={p().mode}
          options={modes}
          text={(key) => c()[key]}
          change={(mode) =>
            update({
              mode,
              factorDraft: undefined,
              ...(mode === 'productivity' && p().measurement === 'stale'
                ? { measurement: 'ready' }
                : {}),
            })
          }
        />
      </div>
      <div class="review-fields">
        <Show
          when={time()}
          fallback={
            <>
              <ReviewNumber
                id={id('productivity')}
                label={c().productivity + ' · ' + p().units + '/h'}
                value={p().productivity[p().units] ?? ''}
                min={smallestPositive}
                error={c().multiplierHelp}
                change={(productivity) =>
                  update({ productivity: { ...p().productivity, [p().units]: productivity } })
                }
              />
              <ReviewNumber
                id={id('hoursOutput')}
                label={c().hoursOutput + ' · h'}
                value={formatHours(result()?.hours, props.language)}
                error=""
                readOnly
                change={() => undefined}
              />
            </>
          }
        >
          <ReviewNumber
            id={id('time')}
            label={c().time + ' · h'}
            value={p().time}
            error={c().numberHelp}
            change={(time) => update({ time })}
          />
          <ReviewNumber
            id={id('productivityOutput')}
            label={c().productivityOutput + ' · ' + p().units + '/h'}
            value={formatNumber(result()?.productivity, props.language)}
            error=""
            readOnly
            change={() => undefined}
          />
        </Show>
        <ReviewNumber
          id={id('multiplier')}
          label={c().multiplier}
          value={multiplier()}
          min={smallestPositive}
          error={c().multiplierHelp}
          change={(value) =>
            time() && p().time.trim()
              ? update({ factorDraft: value === p().multiplier ? undefined : value })
              : update({ multiplier: value })
          }
        />
      </div>
      <Show when={p().factorDraft !== undefined}>
        <section
          class="review-inset"
          aria-label={c().factorReview}
          data-control-id={id('factorReview')}
        >
          <p>{c().factorHelp}</p>
          <div class="review-actions">
            <button
              type="button"
              data-control-id={id('keepHours')}
              disabled={!validDecimal(multiplier(), smallestPositive)}
              onClick={() => update({ multiplier: multiplier(), factorDraft: undefined })}
            >
              {c().keepHours}
            </button>
            <button
              type="button"
              data-control-id={id('adjustHours')}
              disabled={
                !validDecimal(multiplier(), smallestPositive) ||
                !validDecimal(p().multiplier, smallestPositive)
              }
              onClick={() => update(changeFactor(p(), multiplier(), 'adjust'))}
            >
              {c().adjustHours}
            </button>
            <button
              type="button"
              data-control-id={id('cancel')}
              onClick={() => update({ factorDraft: undefined })}
            >
              {c().cancel}
            </button>
          </div>
        </section>
      </Show>
      <div class="review-fields">
        <ReviewSelect
          id={id('price')}
          label={c().price}
          value={p().price}
          options={methods}
          text={(key) => c()[key]}
          change={(price) => update({ price })}
        />
        <ReviewNumber
          id={id('rate')}
          label={c().rate + ' · ' + phaseRateUnit(p(), props.currency)}
          value={phaseRate(p())}
          error={c().numberHelp}
          change={(rate) => update({ rate: { ...p().rate, [phaseRateKey(p())]: rate } })}
        />
        <ReviewNumber
          id={id('material')}
          label={c().material + ' · ' + props.currency}
          value={p().material}
          error={c().numberHelp}
          optional
          change={(material) => update({ material })}
        />
      </div>
      <p class="review-note">{c().unavailable}</p>
    </>
  );
}
