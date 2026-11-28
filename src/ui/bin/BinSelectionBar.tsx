import { Show } from 'solid-js';
import type { Language } from '../../platform/i18n/language';
import { bulkCopy } from './bin-bulk-copy';

/** Selection count and commands. Empty Bin is a separate whole-organisation command. */
export function BinSelectionBar(props: {
  language: Language;
  count: number;
  matches: number;
  busy: boolean;
  emptyDisabled: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onEmpty?: () => void;
}) {
  const text = () => bulkCopy[props.language];
  return (
    <div class="bin-bulk-toolbar">
      <div class="bin-selection-controls">
        <p role="status">{text().selected(props.count)}</p>
        <button
          class="cr-button"
          type="button"
          data-control-id="bin.select-all"
          disabled={!props.matches || props.busy}
          onClick={() => props.onSelectAll()}
        >
          {text().selectAll}
        </button>
        <button
          class="cr-button"
          type="button"
          data-control-id="bin.selection.clear"
          disabled={!props.count || props.busy}
          onClick={() => props.onClear()}
        >
          {text().clear}
        </button>
      </div>
      <Show when={props.onEmpty}>
        {(empty) => (
          <button
            class="cr-button bin-empty-command"
            type="button"
            data-control-id="bin.empty"
            title={text().organisation}
            disabled={props.emptyDisabled || props.busy}
            onClick={() => empty()()}
          >
            {text().emptyBin}
          </button>
        )}
      </Show>
    </div>
  );
}
