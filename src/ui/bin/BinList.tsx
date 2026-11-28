import { createMemo, createUniqueId, For, Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import { Popup } from '../projects/browser/browser-toolbar/Popup';
import { ItemPreview } from '../projects/browser/item-preview/ItemPreview';
import type { BrowserView } from '../projects/browser/types';
import { BinActionButton, type BinAction } from './BinActions';
import { binCopy } from './bin-copy';
import { bulkCopy } from './bin-bulk-copy';
import { useBinPreview, type BinPreviewLoader } from './previews';
import { pathText, restoreReason, syncHold, type BinRow } from './utils';
import '../projects/browser/styles.css';
import './bin.css';
import './bin-bulk.css';

export type BinListProps = {
  language: Language;
  rows: readonly BinRow[];
  view: BrowserView;
  selected: ReadonlyMap<string, BinRow>;
  onKeyboardSelectAll: (event: KeyboardEvent) => void;
  paused?: ReadonlySet<string>;
  online?: boolean;
  busy: boolean;
  loadPreview?: BinPreviewLoader;
  onSelect: (row: BinRow, mode: 'single' | 'toggle' | 'range') => void;
  onAction: (action: BinAction, row: BinRow) => void;
  onSyncOnce?: (row: BinRow) => void;
};

const emptyPaused: ReadonlySet<string> = new Set();

export function BinList(props: BinListProps) {
  const copy = () => binCopy[props.language];
  const byId = createMemo(() => new Map(props.rows.map((row) => [row.entry.deletionId, row])));
  const ids = () => props.rows.map(({ entry }) => entry.deletionId);
  const labels = () => [
    copy().name,
    copy().type,
    copy().originalPath,
    copy().deletedAt,
    copy().recoverUntil,
    copy().availability,
    copy().syncStatus,
  ];
  return (
    <div class="bin-collection" data-view={props.view}>
      <div class="bin-column-headings" aria-hidden="true">
        <For each={labels()}>{(label) => <span>{label}</span>}</For>
      </div>
      <ul
        class="bin-list"
        aria-label={copy().title}
        onKeyDown={(event) => props.onKeyboardSelectAll(event)}
      >
        <For each={ids()}>
          {(id) => {
            const initial = byId().get(id)!;
            return <BinItem {...props} row={() => byId().get(id) ?? initial} />;
          }}
        </For>
      </ul>
    </div>
  );
}

function BinItem(props: BinListProps & { row: () => BinRow }) {
  let tile!: HTMLLIElement;
  let select!: HTMLButtonElement;
  const detailsId = createUniqueId();
  const row = () => props.row();
  const entry = () => row().entry;
  const kind = () => entry().entity.kind;
  const copy = () => binCopy[props.language];
  const date = (value: number) =>
    new Intl.DateTimeFormat(props.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      value,
    );
  const preview = useBinPreview(
    row,
    () => props.loadPreview,
    () => tile,
  );
  const hold = () => syncHold(row(), props.paused ?? emptyPaused, props.online ?? true);
  const syncText = () => {
    const pending = entry().pending;
    const failure = entry().restoreFailure;
    if (failure) return copy().sync.restoreFailed(copy().failures[failure]);
    if (!pending) return entry().scope === 'hosted' ? copy().hosted : copy().onDevice;
    if (pending.cancelRequested) return copy().sync.restoreRequested;
    if (pending.intent === 'restore' && pending.stage !== 'conflict')
      return copy().sync[pending.stage === 'queued' ? 'restoreQueued' : 'restoreDispatched'];
    const held = hold();
    if (held) return copy().sync[held];
    if (pending.stage !== 'conflict') return copy().sync[pending.stage];
    const reason = pending.failure
      ? (copy().syncFailures[pending.failure] ?? copy().failures[pending.failure])
      : copy().unknownFailure;
    return pending.intent === 'trash' ? copy().sync.conflict(reason) : reason;
  };
  const openInfo = () => props.onAction('info', row());
  return (
    <li
      ref={(element) => (tile = element)}
      class="bin-row"
      data-bin-entry={entry().deletionId}
      data-selected={props.selected.has(entry().deletionId)}
      onDblClick={(event) => {
        if ((event.target as Element).closest('.browser-popup, .bin-checkbox')) return;
        select.focus({ preventScroll: true });
        openInfo();
      }}
    >
      <input
        class="bin-checkbox"
        type="checkbox"
        data-control-id="bin.checkbox"
        aria-label={bulkCopy[props.language].checkbox(row().name)}
        checked={props.selected.has(entry().deletionId)}
        onClick={(event) => {
          props.onSelect(row(), event.shiftKey ? 'range' : 'toggle');
          event.currentTarget.checked = props.selected.has(entry().deletionId);
        }}
        onKeyDown={(event) => {
          if (event.key !== ' ' || !event.shiftKey || event.repeat) return;
          event.preventDefault();
          props.onSelect(row(), 'range');
        }}
      />
      <button
        type="button"
        ref={(element) => (select = element)}
        class="bin-select"
        data-control-id="bin.select"
        aria-label={`${copy().kinds[kind()]}: ${row().name}`}
        aria-describedby={detailsId}
        aria-pressed={props.selected.has(entry().deletionId)}
        onClick={(event) =>
          props.onSelect(
            row(),
            event.shiftKey ? 'range' : event.ctrlKey || event.metaKey ? 'toggle' : 'single',
          )
        }
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.repeat) return;
          event.preventDefault();
          openInfo();
        }}
      >
        <ItemPreview language={props.language} kind={kind()} preview={preview()} />
        <strong class="bin-row-name">{row().name}</strong>
      </button>
      <dl class="bin-row-details" id={detailsId}>
        <div>
          <dt>{copy().type}</dt>
          <dd>{copy().kinds[kind()]}</dd>
        </div>
        <div>
          <dt>{copy().originalPath}</dt>
          <dd>{pathText(copy(), row().path)}</dd>
        </div>
        <div>
          <dt>{copy().deletedAt}</dt>
          <dd>
            <time dateTime={new Date(entry().deletedAt).toISOString()}>
              {date(entry().deletedAt)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{copy().recoverUntil}</dt>
          <dd>
            <time dateTime={new Date(entry().recoverUntil).toISOString()}>
              {date(entry().recoverUntil)}
            </time>
          </dd>
        </div>
        <div>
          <dt>{copy().availability}</dt>
          <dd>
            {row().state === 'expired'
              ? copy().expired
              : (restoreReason(copy(), row()) ?? copy().recoverable)}{' '}
            {row().state !== 'expired' && <small>{copy().remaining(row().days)}</small>}
            {row().limitedRecovery && <small>{copy().limitedRecovery}</small>}
          </dd>
        </div>
        <div>
          <dt>{copy().syncStatus}</dt>
          <dd>
            <span
              data-bin-sync={hold() ?? entry().pending?.stage ?? entry().scope}
              role={
                entry().pending?.stage === 'conflict' || entry().restoreFailure ? 'note' : undefined
              }
            >
              {syncText()}
            </span>
            <Show
              when={
                props.onSyncOnce &&
                entry().pending &&
                (entry().pending?.stage === 'conflict' ||
                  props.paused?.has(entry().entity.projectId))
              }
            >
              <button
                type="button"
                class="cr-button bin-sync-once"
                data-control-id="bin.sync-once"
                disabled={props.online === false || props.busy}
                onClick={() => props.onSyncOnce?.(row())}
              >
                {copy().syncOnce}
              </button>
            </Show>
          </dd>
        </div>
      </dl>
      <Popup
        menu
        fitViewport
        icon="more-vertical"
        controlId="bin.item.actions"
        label={copy().actions(row().name)}
      >
        <For each={['restore', 'purge', 'info'] as const}>
          {(action) => (
            <BinActionButton
              menu
              action={action}
              row={row()}
              copy={copy()}
              busy={props.busy}
              onAction={props.onAction}
            />
          )}
        </For>
      </Popup>
    </li>
  );
}
