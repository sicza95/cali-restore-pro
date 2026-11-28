import { createMemo, createUniqueId, For, Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import { Popup } from '../projects/browser/browser-toolbar/Popup';
import { ItemPreview } from '../projects/browser/item-preview/ItemPreview';
import type { BrowserView } from '../projects/browser/types';
import { BinActionButton, type BinAction } from './BinActions';
import { binCopy } from './bin-copy';
import { useBinPreview, type BinPreviewLoader } from './previews';
import { pathText, restoreReason, syncHold, type BinRow } from './utils';
import '../projects/browser/styles.css';
import './bin.css';

export type BinListProps = {
  language: Language;
  rows: readonly BinRow[];
  view: BrowserView;
  selected?: string;
  paused?: ReadonlySet<string>;
  online?: boolean;
  busy: boolean;
  loadPreview?: BinPreviewLoader;
  onSelect: (id: string) => void;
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
      <ul class="bin-list" aria-label={copy().title}>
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
    if (!pending) return entry().scope === 'hosted' ? copy().hosted : copy().onDevice;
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
      data-selected={entry().deletionId === props.selected}
      onDblClick={(event) => {
        if ((event.target as Element).closest('.browser-popup')) return;
        select.focus({ preventScroll: true });
        openInfo();
      }}
    >
      <button
        type="button"
        ref={(element) => (select = element)}
        class="bin-select"
        data-control-id="bin.select"
        aria-label={`${copy().kinds[kind()]}: ${row().name}`}
        aria-describedby={detailsId}
        aria-pressed={entry().deletionId === props.selected}
        onClick={() => props.onSelect(entry().deletionId)}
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
              role={entry().pending?.stage === 'conflict' ? 'note' : undefined}
            >
              {syncText()}
            </span>
            <Show
              when={
                props.onSyncOnce &&
                props.paused?.has(entry().entity.projectId) &&
                (entry().pending?.stage === 'queued' || entry().pending?.stage === 'dispatched')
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
