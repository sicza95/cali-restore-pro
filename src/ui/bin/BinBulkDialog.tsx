import { For, Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import type {
  BatchAction,
  BatchItem,
  BatchPlan,
  BatchResult,
  BatchScope,
} from '../../platform/projects/bin/batch';
import { DialogShell } from '../projects/browser/dialogs/DialogShell';
import { binCopy } from './bin-copy';
import { bulkCopy } from './bin-bulk-copy';
import { failureText } from './utils';
import { DeviceRecoveryBlocksPurge } from './bin-batch';
import { BinTransportError } from '../../platform/projects/bin/hosted-remote';

export function BinBulkDialog(props: {
  language: Language;
  action: BatchAction | 'info';
  scope: BatchScope;
  items: readonly BatchItem[];
  plan?: BatchPlan;
  error?: unknown;
  results?: readonly BatchResult[];
  running: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onRetry: () => void;
  onCancel: () => void;
  fallbackFocus: () => void;
}) {
  const copy = () => binCopy[props.language];
  const bulk = () => bulkCopy[props.language];
  const title = () =>
    props.scope === 'empty_bin'
      ? bulk().emptyBin
      : props.action === 'info'
        ? copy().info
        : props.action === 'restore'
          ? bulk().restoreTitle
          : bulk().purgeTitle;
  const scope = () =>
    props.scope === 'empty_bin'
      ? bulk().organisation
      : props.scope === 'matching'
        ? bulk().matching
        : bulk().selection;
  const kinds = () =>
    (['project', 'object', 'surface'] as const).map(
      (kind) => [kind, props.items.filter((item) => item.kind === kind).length] as const,
    );
  const selected = () => new Set(props.items.map(({ deletionId }) => deletionId));
  const effects = () => props.plan?.groups.flatMap((group) => group.effects) ?? [];
  const stats = (status: BatchResult['status']) =>
    (props.results ?? [])
      .filter((row) => row.status === status)
      .reduce((count, row) => count + row.group.effects.length, 0);
  const finished = () =>
    (props.results ?? []).filter(({ status }) => status !== 'waiting' && status !== 'running')
      .length;
  return (
    <DialogShell
      title={title()}
      closeLabel={copy().close}
      onClose={props.onClose}
      fallbackFocus={props.fallbackFocus}
    >
      <div class="bin-bulk-dialog">
        <p class="bin-bulk-scope" data-batch-scope={props.scope}>
          <strong>{scope()}</strong>
          <Show when={props.scope !== 'empty_bin'}> · {bulk().selected(props.items.length)}</Show>
        </p>
        <Show
          when={props.action === 'info'}
          fallback={
            <>
              <p>
                {props.scope === 'empty_bin'
                  ? bulk().organisationHelp
                  : props.action === 'restore'
                    ? bulk().restoreHelp
                    : bulk().purgeHelp}
              </p>
              <Show when={props.error}>
                <p role="alert">{failureText(copy(), props.error)}</p>
              </Show>
              <Show when={!props.plan && !props.error}>
                <p role="status">{bulk().checking}</p>
              </Show>
              <Show when={props.plan} keyed>
                {(plan) => (
                  <>
                    <Show when={!props.results}>
                      <p>{bulk().affected(effects().length)}</p>
                      <Show when={props.action === 'purge' && effects().length}>
                        <p>
                          <strong>{copy().cannotUndo}</strong>
                        </p>
                      </Show>
                      <ul class="bin-bulk-items">
                        <For each={effects()}>
                          {(item) => (
                            <li>
                              {item.name}
                              <Show
                                when={
                                  (props.scope !== 'empty_bin' &&
                                    !selected().has(item.deletionId)) ||
                                  plan.groups.some(
                                    ({ targets, effects }) =>
                                      effects.some((row) => row.deletionId === item.deletionId) &&
                                      !targets.some((row) => row.deletionId === item.deletionId),
                                  )
                                }
                              >
                                <small>{bulk().included}</small>
                              </Show>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                    <Show when={plan.blocked.length}>
                      <h3>{bulk().blocked}</h3>
                      <ul class="bin-bulk-items">
                        <For each={plan.blocked}>
                          {({ item, error }) => (
                            <li>
                              {item.name}
                              <small>
                                {error instanceof DeviceRecoveryBlocksPurge
                                  ? bulk().onDeviceFirst
                                  : failureText(copy(), error)}
                              </small>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </>
                )}
              </Show>
            </>
          }
        >
          <dl class="bin-bulk-summary" data-control-id="bin.bulk.summary">
            <For each={kinds().filter(([, count]) => count)}>
              {([kind, count]) => (
                <div>
                  <dt>{copy().kinds[kind]}</dt>
                  <dd>{count}</dd>
                </div>
              )}
            </For>
            <div>
              <dt>{bulk().projects}</dt>
              <dd>{new Set(props.items.map(({ projectId }) => projectId)).size}</dd>
            </div>
          </dl>
          <ul class="bin-bulk-items">
            <For each={props.items}>
              {(item) => (
                <li>
                  {item.name} <small>{copy().kinds[item.kind]}</small>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={props.results}>
          {(results) => (
            <>
              <h3>{bulk().result}</h3>
              <p role="status" aria-live="polite">
                {bulk().finished(finished(), results().length)} ·{' '}
                {bulk().outcomes(
                  stats('succeeded'),
                  stats('failed'),
                  stats('skipped') + (props.plan?.blocked.length ?? 0),
                )}
              </p>
              <progress max={results().length} value={finished()} aria-label={bulk().result} />
              <ul class="bin-bulk-items">
                <For each={results()}>
                  {({ group, status, error }) => (
                    <li>
                      <strong>
                        {bulk().group(group.targets[0]!.projectName, group.effects.length)} ·{' '}
                        {bulk().status[status]}
                      </strong>
                      <Show when={status === 'failed'}>
                        <small>
                          {error instanceof BinTransportError
                            ? bulk().unconfirmed
                            : failureText(copy(), error)}
                        </small>
                      </Show>
                      <Show when={status === 'skipped'}>
                        <small>{bulk().cancelled}</small>
                      </Show>
                      <ul>
                        <For each={group.effects}>
                          {(item) => (
                            <li>
                              {item.name} · {bulk().status[status]}
                            </li>
                          )}
                        </For>
                      </ul>
                    </li>
                  )}
                </For>
              </ul>
            </>
          )}
        </Show>
        <div class="cr-dialog-actions">
          <Show
            when={props.running}
            fallback={
              <button class="cr-button" type="button" onClick={props.onClose}>
                {copy().close}
              </button>
            }
          >
            <button
              class="cr-button"
              type="button"
              data-control-id="bin.bulk.cancel"
              disabled={!props.results?.some(({ status }) => status === 'waiting')}
              onClick={() => props.onCancel()}
            >
              {bulk().cancel}
            </button>
          </Show>
          <Show when={!props.results && props.plan?.groups.length && props.action !== 'info'}>
            <button
              class="cr-button"
              classList={{ 'bin-confirm-danger': props.action === 'purge' }}
              type="button"
              data-control-id="bin.bulk.confirm"
              onClick={() => props.onConfirm()}
            >
              {props.scope === 'empty_bin'
                ? bulk().emptyBin
                : props.action === 'purge'
                  ? copy().purge
                  : copy().restore}
            </button>
          </Show>
          <Show when={!props.running && props.results?.some(({ status }) => status === 'failed')}>
            <button
              class="cr-button"
              type="button"
              data-control-id="bin.bulk.retry"
              onClick={() => props.onRetry()}
            >
              {bulk().retry}
            </button>
          </Show>
        </div>
      </div>
    </DialogShell>
  );
}
