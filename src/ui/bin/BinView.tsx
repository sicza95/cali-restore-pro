import {
  createEffect,
  on,
  createMemo,
  createResource,
  createSignal,
  Match,
  Show,
  Switch,
} from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import type { BrowserView } from '../projects/browser/types';
import { createBrowserSelection, isSelectAllShortcut } from '../projects/browser/selection';
import { batchItem } from './bin-batch';
import { BinBulkDialog } from './BinBulkDialog';
import { BinSelectionBar } from './BinSelectionBar';
import { useBinBatch, type BinBulkHandler } from './use-bin-batch';
import type { BinAction } from './BinActions';
import { binCopy } from './bin-copy';
import { BinInfoDialog, BinConfirmDialog, BinSyncOnceDialog } from './BinDialogs';
import { BinList } from './BinList';
import { BinToolbar } from './BinToolbar';
import type { BinPreviewLoader } from './previews';
import {
  failureText,
  purgeReason,
  restoreReason,
  visibleRows,
  type BinOrder,
  type BinRow,
} from './utils';

type CatalogState = 'loading' | 'ready' | 'offline' | 'denied' | 'unavailable';
type Change = Exclude<BinAction, 'info'>;

export function BinView(props: {
  language: Language;
  rows: readonly BinRow[];
  catalog: CatalogState;
  deviceFailed?: boolean;
  paused?: ReadonlySet<string>;
  online?: boolean;
  initialView?: BrowserView;
  scope?: string;
  bulk?: BinBulkHandler;
  loadPreview?: BinPreviewLoader;
  inspectRestore?: (row: BinRow) => Promise<readonly string[] | undefined>;
  onRetry: () => void;
  onChange: (action: Change, row: BinRow) => Promise<string>;
  onSyncOnce?: (row: BinRow) => Promise<void>;
}) {
  const copy = () => binCopy[props.language];
  const [find, setFind] = createSignal('');
  const [order, setOrder] = createSignal<BinOrder>('newest');
  const [view, setView] = createSignal<BrowserView>(props.initialView ?? 'list');
  const selection = createBrowserSelection((row: BinRow) => row.entry.deletionId);
  const [matching, setMatching] = createSignal(false);
  const count = () => selection.items().size;
  const clear = () => {
    selection.clear();
    setMatching(false);
  };

  const [dialog, setDialog] = createSignal<{ action: BinAction | 'sync-once'; row: BinRow }>();
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [announcement, setAnnouncement] = createSignal('');
  let page!: HTMLDivElement;
  const [restoreCheck] = createResource(
    () => {
      const current = dialog();
      return !!props.inspectRestore && current?.action === 'restore' && current.row;
    },
    async (row) => {
      try {
        return { ancestors: await props.inspectRestore?.(row) };
      } catch (failure) {
        return { failure };
      }
    },
  );

  const shown = createMemo(() => visibleRows(props.rows, find(), order(), props.language));
  // Single-item commands act on the current row, never on a copy captured at selection time.
  const selected = () => {
    const id = count() === 1 ? selection.items().keys().next().value : undefined;
    return id === undefined ? undefined : shown().find(({ entry }) => entry.deletionId === id);
  };
  const bulk = useBinBatch(
    () => props.bulk,
    (ids) => {
      selection.remove(ids);
      props.onRetry();
    },
  );
  createEffect(
    on(
      () => props.scope,
      () => {
        clear();
        bulk.cancel();
        bulk.close();
      },
      { defer: true },
    ),
  );
  const allMatches = () => {
    selection.replace(shown());
    setMatching(true);
  };
  function selectAllShortcut(event: KeyboardEvent) {
    if (!isSelectAllShortcut(event)) return;
    event.preventDefault();
    allMatches();
  }
  function openBulk(action: BinAction) {
    void bulk.open(action, matching() ? 'matching' : 'selection', [...selection.items().values()]);
  }
  const incomplete = () =>
    props.catalog !== 'ready' ||
    props.deviceFailed ||
    props.rows.some(({ metadataMissing }) => metadataMissing);
  const status = () => {
    switch (props.catalog) {
      case 'loading':
        return copy().loading;
      case 'offline':
        return copy().disconnected;
      case 'denied':
        return copy().catalogDenied;
      case 'unavailable':
        return copy().hostedUnavailable;
    }
  };
  const close = () => {
    if (busy()) return;
    setDialog(undefined);
    setError(undefined);
  };
  function open(action: BinAction | 'sync-once', row: BinRow) {
    if (dialog()) return;
    selection.replace([row]);
    setMatching(false);
    setDialog({ action, row });
  }
  function fallbackFocus() {
    const next =
      page.querySelector<HTMLElement>('[data-control-id="bin.select"]') ??
      page.querySelector<HTMLInputElement>('.bin-filters input');
    next?.focus();
  }
  function disabledReason(action: Change, original: BinRow) {
    const current = props.rows.find(({ entry }) => entry.deletionId === original.entry.deletionId);
    if (!current || current.entry.version !== original.entry.version)
      return copy().failures.stale_revision;
    if (action === 'restore') {
      if (restoreCheck.loading) return copy().checkingRestore;
      const check = restoreCheck();
      if (check && 'failure' in check) return failureText(copy(), check.failure);
    }
    return action === 'restore' ? restoreReason(copy(), current) : purgeReason(copy(), current);
  }
  async function confirm(action: Change | 'sync-once', row: BinRow) {
    if (busy() || (action === 'sync-once' ? props.online === false : disabledReason(action, row)))
      return;
    setBusy(true);
    setError(undefined);
    setAnnouncement('');
    try {
      if (action === 'sync-once') await props.onSyncOnce?.(row);
      else {
        setAnnouncement(await props.onChange(action, row));
        selection.remove(new Set([row.entry.deletionId]));
      }
      setDialog(undefined);
    } catch (failure) {
      setError(failureText(copy(), failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="bin-page" ref={(element) => (page = element)}>
      <header class="bin-header">
        <p>{copy().intro}</p>
        <p class="bin-scope">{copy().scope}</p>
      </header>
      <BinToolbar
        copy={copy()}
        find={find()}
        order={order()}
        view={view()}
        busy={busy()}
        selected={selected()}
        onFind={(value) => {
          if (value !== find()) clear();
          setFind(value);
        }}
        onOrder={setOrder}
        onView={setView}
        onAction={open}
        onBulk={(count() > 1 || (count() > 0 && matching())) && props.bulk ? openBulk : undefined}
      />
      <BinSelectionBar
        language={props.language}
        count={count()}
        matches={shown().length}
        busy={busy()}
        emptyDisabled={props.catalog === 'loading'}
        onSelectAll={allMatches}
        onClear={clear}
        onEmpty={props.bulk ? () => void bulk.open('purge', 'empty_bin', []) : undefined}
      />
      <div role="status" class="bin-catalog-status">
        <Show when={status()}>{(message) => <p>{message()}</p>}</Show>
        <Show when={props.deviceFailed}>
          <p>{copy().failed}</p>
        </Show>
        <Show when={incomplete()}>
          <p>{copy().incomplete}</p>
        </Show>
      </div>
      <Show when={props.deviceFailed || props.catalog === 'unavailable'}>
        <button
          type="button"
          class="cr-button bin-retry"
          data-control-id="bin.retry"
          onClick={() => props.onRetry()}
        >
          {copy().retry}
        </button>
      </Show>
      <Switch>
        <Match when={shown().length}>
          <BinList
            language={props.language}
            rows={shown()}
            queryKey={JSON.stringify([props.scope, find(), order()])}
            view={view()}
            selected={selection.items()}
            onKeyboardSelectAll={selectAllShortcut}
            busy={busy()}
            paused={props.paused}
            online={props.online}
            loadPreview={props.loadPreview}
            onSelect={(row, mode) => {
              selection.select(row, shown(), mode);
              setMatching(false);
            }}
            onAction={open}
            onSyncOnce={props.onSyncOnce ? (row) => open('sync-once', row) : undefined}
          />
        </Match>
        <Match when={!incomplete()}>
          <p class="bin-empty" role="status">
            {props.rows.length ? copy().noMatch : copy().empty}
          </p>
        </Match>
      </Switch>
      <p class="browser-sr-only" role="status" aria-live="polite">
        {announcement()}
      </p>
      <Show when={bulk.dialog()} keyed>
        {(current) => (
          <BinBulkDialog
            language={props.language}
            action={current.action}
            scope={current.scope}
            items={current.rows.map(batchItem)}
            plan={bulk.plan()}
            error={bulk.error()}
            results={bulk.results()}
            running={bulk.running()}
            onClose={bulk.close}
            onConfirm={() => void bulk.run()}
            onRetry={() => void bulk.run(true)}
            onCancel={bulk.cancel}
            fallbackFocus={fallbackFocus}
          />
        )}
      </Show>
      <Show when={dialog()} keyed>
        {({ action, row }) =>
          action === 'info' ? (
            <BinInfoDialog
              language={props.language}
              row={row}
              loadPreview={props.loadPreview}
              onClose={close}
              fallbackFocus={fallbackFocus}
            />
          ) : action === 'sync-once' ? (
            <BinSyncOnceDialog
              language={props.language}
              busy={busy()}
              online={props.online !== false}
              paused={props.paused?.has(row.entry.entity.projectId) ?? false}
              error={error()}
              onConfirm={() => void confirm(action, row)}
              onClose={close}
              fallbackFocus={fallbackFocus}
            />
          ) : (
            <BinConfirmDialog
              language={props.language}
              row={row}
              action={action}
              rows={props.rows}
              catalogIncomplete={!!incomplete()}
              checkedAncestors={
                action === 'restore' && !restoreCheck.loading
                  ? restoreCheck()?.ancestors
                  : undefined
              }
              loadPreview={props.loadPreview}
              busy={busy()}
              error={error()}
              disabledReason={busy() ? copy().busyReason : disabledReason(action, row)}
              onConfirm={() => void confirm(action, row)}
              onClose={close}
              fallbackFocus={fallbackFocus}
            />
          )
        }
      </Show>
    </div>
  );
}
