import { createMemo, createUniqueId, For, Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import { formatFileSize } from '../../platform/format/number';
import { DialogItem } from '../projects/browser/dialogs/DialogItem';
import { DialogShell } from '../projects/browser/dialogs/DialogShell';
import { binCopy } from './bin-copy';
import { useBinPreview, type BinPreviewLoader } from './previews';
import { pathText, restoreReason, type BinRow } from './utils';

const date = (language: Language, value: number) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' }).format(value);

export function BinSyncOnceDialog(props: {
  language: Language;
  busy: boolean;
  online: boolean;
  paused: boolean;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
  fallbackFocus: () => void;
}) {
  const copy = () => binCopy[props.language];
  return (
    <DialogShell
      title={copy().syncOnce}
      closeLabel={copy().close}
      onClose={props.onClose}
      fallbackFocus={props.fallbackFocus}
    >
      <p>{props.paused ? copy().syncOnceHelp : copy().syncRetryHelp}</p>
      <Show when={props.error}>
        <p role="alert">{props.error}</p>
      </Show>
      <div class="cr-dialog-actions">
        <button
          type="button"
          class="cr-button"
          data-control-id="bin.sync-once.confirm"
          disabled={props.busy || !props.online}
          onClick={() => props.onConfirm()}
        >
          {props.busy ? copy().working : copy().syncOnce}
        </button>
      </div>
    </DialogShell>
  );
}

/** Read-only details: no editing, renaming or thumbnail controls. */
export function BinInfoDialog(props: {
  language: Language;
  row: BinRow;
  loadPreview?: BinPreviewLoader;
  onClose: () => void;
  fallbackFocus: () => void;
}) {
  const copy = () => binCopy[props.language];
  const preview = useBinPreview(
    () => props.row,
    () => props.loadPreview,
  );
  return (
    <DialogShell
      title={copy().info}
      closeLabel={copy().close}
      onClose={props.onClose}
      fallbackFocus={props.fallbackFocus}
      sidebar={
        <DialogItem
          language={props.language}
          kind={props.row.entry.entity.kind}
          name={props.row.name}
          preview={preview()}
        />
      }
    >
      <dl class="bin-info">
        <dt>{copy().type}</dt>
        <dd>{copy().kinds[props.row.entry.entity.kind]}</dd>
        <dt>{copy().originalPath}</dt>
        <dd>{pathText(copy(), props.row.path)}</dd>
        <dt>{copy().deletedAt}</dt>
        <dd>{date(props.language, props.row.entry.deletedAt)}</dd>
        <dt>{copy().recoverUntil}</dt>
        <dd>{date(props.language, props.row.entry.recoverUntil)}</dd>
        <dt>{copy().availability}</dt>
        <dd>
          {props.row.state === 'expired'
            ? copy().expired
            : (restoreReason(copy(), props.row) ?? copy().recoverable)}
        </dd>
        <Show when={props.row.limitedRecovery}>
          <dd class="bin-info-note">{copy().limitedRecovery}</dd>
        </Show>
        <Show when={props.row.entry.entity.kind !== 'surface' && props.row.counts} keyed>
          {(counts) => (
            <>
              <dt>{copy().contentsLabel}</dt>
              <dd>{copy().contents(counts.objects, counts.surfaces, counts.photos)}</dd>
            </>
          )}
        </Show>
        <Show when={props.row.size !== undefined}>
          <dt>{copy().size}</dt>
          <dd title={`${props.row.size} B`}>
            {formatFileSize(props.row.size!, props.language)}
            <small>{copy().sizeHelp}</small>
          </dd>
        </Show>
      </dl>
      <div class="cr-dialog-actions">
        <button
          type="button"
          autofocus
          class="cr-button"
          data-control-id="bin.info.close"
          onClick={() => props.onClose()}
        >
          {copy().close}
        </button>
      </div>
    </DialogShell>
  );
}

/** Restore and permanent delete share a fixed entity rail and a scrollable consequence panel. */
export function BinConfirmDialog(props: {
  language: Language;
  row: BinRow;
  rows: readonly BinRow[];
  catalogIncomplete: boolean;
  checkedAncestors?: readonly string[];
  action: 'restore' | 'purge';
  loadPreview?: BinPreviewLoader;
  busy: boolean;
  disabledReason?: string;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
  fallbackFocus: () => void;
}) {
  const copy = () => binCopy[props.language];
  const preview = useBinPreview(
    () => props.row,
    () => props.loadPreview,
  );
  const purge = () => props.action === 'purge';
  const entity = () => props.row.entry.entity;
  const siblings = () =>
    props.rows.filter(
      ({ entry }) =>
        entry.entity.projectId === entity().projectId &&
        entry.deletionId !== props.row.entry.deletionId,
    );
  const ancestors = createMemo(() => {
    if (purge() || entity().kind === 'project') return [];
    const candidates = siblings().filter(({ entry }) =>
      props.checkedAncestors
        ? props.checkedAncestors.includes(entry.deletionId)
        : entry.scope === props.row.entry.scope,
    );
    const project = candidates.find(({ entry }) => entry.entity.kind === 'project');
    const object =
      entity().kind === 'surface' && entity().objectId
        ? candidates.find(
            ({ entry }) =>
              entry.entity.kind === 'object' && entry.entity.objectId === entity().objectId,
          )
        : undefined;
    return [project, object].filter((row) => row !== undefined);
  });
  const containerNames = createMemo(() => {
    const names = ancestors()
      .filter((row) => !row.wholeRestore)
      .map(({ name }) => name);
    const [project, object] = ancestors();
    const objectName = props.row.path?.[1];
    // A surface's object can still be inside the deleted project rather than a separate Bin entry.
    if (
      entity().kind === 'surface' &&
      project?.entry.entity.kind === 'project' &&
      !project.wholeRestore &&
      !object &&
      objectName
    )
      names.push(objectName);
    return names;
  });
  const reasonId = createUniqueId();
  return (
    <DialogShell
      title={purge() ? copy().purgeTitle : copy().restoreTitle}
      closeLabel={copy().close}
      onClose={props.onClose}
      fallbackFocus={props.fallbackFocus}
      sidebar={
        <DialogItem
          language={props.language}
          kind={entity().kind}
          name={props.row.name}
          preview={preview()}
        />
      }
    >
      <form
        class="bin-confirm-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!props.disabledReason) props.onConfirm();
        }}
      >
        <Show
          when={purge()}
          fallback={
            <>
              <p>{copy().restoreHelp(pathText(copy(), props.row.path))}</p>
              <Show when={entity().kind === 'project' && props.row.wholeRestore}>
                <p>{copy().restoreWholeProject}</p>
              </Show>
              <For each={ancestors().filter((row) => row.wholeRestore)}>
                {(ancestor) => <p>{copy().restoreWholeAncestor(ancestor.name)}</p>}
              </For>
              <Show when={containerNames().length}>
                <p>{copy().restoreContainers(containerNames())}</p>
              </Show>
              <Show
                when={
                  !ancestors().length &&
                  entity().kind !== 'project' &&
                  props.row.entry.scope === 'hosted' &&
                  !props.checkedAncestors
                }
              >
                <p>{copy().restorePossibleAncestor}</p>
              </Show>
            </>
          }
        >
          <p>{props.row.entry.scope === 'hosted' ? copy().hostedPurgeHelp : copy().purgeHelp}</p>
          <Show when={entity().kind === 'project'}>
            <Show when={props.catalogIncomplete}>
              <p>{copy().purgeProjectHelp}</p>
            </Show>
            <Show when={!props.catalogIncomplete && siblings().length > 0}>
              <p>{copy().purgeCascade(siblings().length)}</p>
            </Show>
          </Show>
          <Show when={entity().kind === 'object'}>
            <p>{copy().purgeObjectHelp}</p>
          </Show>
          <p>
            <strong>{copy().cannotUndo}</strong>
          </p>
        </Show>
        <Show when={props.disabledReason && !props.busy}>
          <p id={reasonId} role="status">
            {props.disabledReason}
          </p>
        </Show>
        <Show when={props.error}>
          <p role="alert" class="browser-diagnostics">
            {props.error}
          </p>
        </Show>
        <div class="cr-dialog-actions">
          <button
            type="button"
            autofocus
            class="cr-button"
            data-control-id={`bin.${props.action}.cancel`}
            aria-disabled={props.busy}
            onClick={() => props.onClose()}
          >
            {copy().cancel}
          </button>
          <button
            type="submit"
            class="cr-button"
            classList={{ 'bin-confirm-danger': purge() }}
            aria-disabled={!!props.disabledReason}
            aria-describedby={props.disabledReason && !props.busy ? reasonId : undefined}
            data-control-id={`bin.${props.action}.confirm`}
          >
            {props.busy ? copy().working : copy()[props.action]}
          </button>
        </div>
      </form>
    </DialogShell>
  );
}
