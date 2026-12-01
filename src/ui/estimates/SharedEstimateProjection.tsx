import { createSignal, createUniqueId, For, Show } from 'solid-js';
import type { EstimateScope } from '../../platform/projects/sharing-scopes';
import type { Language } from '../account-access/types';
import { estimateCopy } from '../../platform/estimates/copy';
import type { EstimateSummary } from '../../platform/estimates/snapshots';
import type { EstimateSnapshot } from '../../platform/estimates/types';
import { reportEstimate } from '../../platform/reports/estimate';
import type { FullEstimateScope, ReportEstimate } from '../../platform/reports/estimate';
import { ReportEstimatePreview } from '../reports/ReportEstimatePreview';
import { reportCopy } from '../../platform/reports/copy';
import { formatHours, formatMoney } from '../../platform/format/number';
import '../project-review/styles.css';

export function SharedEstimateProjection(props: {
  scope: Exclude<EstimateScope, 'none'>;
  rows: readonly string[];
  language: Language;
}) {
  const c = () => estimateCopy[props.language];
  const r = () => reportCopy[props.language];
  const title = createUniqueId();
  const money = (value: string | null | undefined) =>
    formatMoney(value, projection()?.currency ?? '', props.language);
  const [preview, setPreview] = createSignal<ReportEstimate>();
  let dialog!: HTMLDialogElement;
  const authorized = () => {
    if (!props.rows[0]?.startsWith('{')) return undefined;
    const value = JSON.parse(props.rows[0]) as EstimateSummary | FullEstimateScope;
    return value.scope === props.scope ? value : undefined;
  };
  const projection = () => {
    const value = authorized();
    if (!value) return;
    return value.scope === 'estimate-summary'
      ? value
      : {
          ...value.snapshot.result,
          version: value.snapshot.version,
          freshness: value.freshness ?? 'unknown',
          currency: value.snapshot.input.currency,
        };
  };
  /** The phase's name from the shared inputs, never its internal id. */
  const phaseName = (id: string, index: number) => {
    const value = authorized();
    const phase =
      value?.scope === 'estimate-full'
        ? value.snapshot.input.phases.find((p) => p.id === id)
        : undefined;
    return phase?.name || c().phaseNumber(index + 1);
  };
  const fields = () =>
    props.scope === 'estimate-full'
      ? projection()
        ? (['sharedTotal', 'sharedHours'] as const)
        : (['sharedTotal', 'sharedHours', 'sharedRate'] as const)
      : (['sharedTotal'] as const);
  return (
    <div data-control-id="estimate.scope.projection" class="project-review">
      <p>
        {projection()
          ? `${projection()!.currency} · v${projection()!.version} · ${projection()!.freshness}`
          : c().readOnly}
      </p>
      <For each={projection()?.objects}>
        {(object) => (
          <p>
            {object.name} · {money(object.subtotal)}
          </p>
        )}
      </For>
      <Show when={projection()?.sharedWork !== undefined}>
        <p>
          {c().sharedWork} · {money(projection()!.sharedWork)}
        </p>
      </Show>
      <For each={projection() ? (['extras', 'beforeTax', 'taxTotal'] as const) : []}>
        {(key) => (
          <p>
            {c()[key]} · {money(projection()![key])}
          </p>
        )}
      </For>
      <Show when={projection() && props.scope === 'estimate-full'}>
        <For each={(authorized() as { snapshot: EstimateSnapshot }).snapshot.result.phases}>
          {(phase, index) => (
            <p>
              {phaseName(phase.id, index())} · {c().hours}{' '}
              {formatHours(phase.hours, props.language)} · {c().material} {money(phase.material)} ·{' '}
              {c().subtotal} {money(phase.subtotal)}
            </p>
          )}
        </For>
      </Show>
      <dl class="review-facts">
        <For each={fields()}>
          {(key, index) => (
            <>
              <dt>{c()[key]}</dt>
              <dd>
                {projection()
                  ? index() === 0
                    ? money(projection()!.total)
                    : props.scope === 'estimate-full'
                      ? formatHours(
                          (authorized() as { snapshot: EstimateSnapshot }).snapshot.result.hours,
                          props.language,
                        )
                      : '—'
                  : props.rows[index()]}
              </dd>
            </>
          )}
        </For>
      </dl>
      <Show when={authorized()}>
        {(source) => (
          <button
            type="button"
            onClick={() => {
              const value = source();
              const revision =
                value.scope === 'estimate-summary'
                  ? value.projectRevision
                  : value.snapshot.input.revision;
              setPreview(
                reportEstimate(
                  value,
                  value.scope === 'estimate-summary' ? 'summary' : 'full',
                  revision,
                ),
              );
              dialog.showModal();
            }}
          >
            {r().preview}
          </button>
        )}
      </Show>
      <dialog
        class="drawing-dialog report-dialog"
        ref={(element) => (dialog = element)}
        aria-labelledby={title}
        onClose={() => setPreview(undefined)}
      >
        <div class="report-scroll report-paper" tabindex="0" role="region" aria-labelledby={title}>
          <h3 id={title}>
            {r().finances} · {r().draft}
          </h3>
          <Show when={preview()}>
            {(value) => <ReportEstimatePreview estimate={value()} language={props.language} />}
          </Show>
        </div>
        <button type="button" autofocus onClick={() => dialog.close()}>
          {r().cancel}
        </button>
      </dialog>
    </div>
  );
}
