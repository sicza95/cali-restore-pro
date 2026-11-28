import { For } from 'solid-js';
import { Field } from '../controls/field/Field';
import { Icon } from '../icon/Icon';
import type { BrowserView } from '../projects/browser/types';
import { BinActionButton, type BinAction } from './BinActions';
import type { BinCopy } from './bin-copy';
import type { BinOrder, BinRow } from './utils';

export function BinToolbar(props: {
  copy: BinCopy;
  find: string;
  order: BinOrder;
  view: BrowserView;
  selected?: BinRow;
  busy: boolean;
  onFind: (value: string) => void;
  onOrder: (order: BinOrder) => void;
  onView: (view: BrowserView) => void;
  onBulk?: (action: BinAction) => void;
  onAction: (action: BinAction, row: BinRow) => void;
}) {
  return (
    <div class="bin-toolbar">
      <div class="bin-filters" role="search" aria-label={props.copy.find}>
        <Field label={props.copy.find} value={props.find} onInput={props.onFind} />
        <div class="cr-field">
          <label for="bin-order">{props.copy.sort}</label>
          <div class="cr-field-input">
            <select
              id="bin-order"
              value={props.order}
              data-control-id="bin.order"
              onChange={(event) => props.onOrder(event.currentTarget.value as BinOrder)}
            >
              <option value="newest">{props.copy.newest}</option>
              <option value="oldest">{props.copy.oldest}</option>
              <option value="deadline">{props.copy.deadline}</option>
              <option value="name">{props.copy.name}</option>
            </select>
          </div>
        </div>
      </div>
      <div class="bin-commands">
        <div class="browser-view-toggle" role="group" aria-label={props.copy.view}>
          <For each={['grid', 'list'] as const}>
            {(view) => (
              <button
                type="button"
                class="browser-action"
                data-control-id={`bin.view.${view}`}
                title={props.copy[view]}
                aria-label={props.copy[view]}
                aria-pressed={props.view === view}
                onClick={() => props.onView(view)}
              >
                <Icon name={view} size={18} />
              </button>
            )}
          </For>
        </div>
        <For each={['restore', 'purge', 'info'] as const}>
          {(action) => (
            <BinActionButton
              action={action}
              copy={props.copy}
              row={props.selected}
              busy={props.busy}
              onAction={props.onAction}
              onBulk={props.onBulk ? () => props.onBulk?.(action) : undefined}
            />
          )}
        </For>
      </div>
    </div>
  );
}
