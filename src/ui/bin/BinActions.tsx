import { createUniqueId, Show } from 'solid-js';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/types';
import type { BinCopy } from './bin-copy';
import { purgeReason, restoreReason, type BinRow } from './utils';

export type BinAction = 'restore' | 'purge' | 'info';

const icons: Record<BinAction, IconName> = { restore: 'undo', purge: 'trash', info: 'info' };

export function BinActionButton(props: {
  action: BinAction;
  copy: BinCopy;
  row?: BinRow;
  busy: boolean;
  menu?: boolean;
  onBulk?: () => void;
  onAction: (action: BinAction, row: BinRow) => void;
}) {
  const id = createUniqueId();
  const reason = () => {
    const row = props.row;
    if (props.onBulk) return props.busy ? props.copy.busyReason : undefined;
    if (!row) return props.copy.selection;
    if (props.action === 'info') return;
    return props.busy
      ? props.copy.busyReason
      : props.action === 'restore'
        ? restoreReason(props.copy, row)
        : purgeReason(props.copy, row);
  };
  return (
    <div class="bin-action-wrap" role={props.menu ? 'none' : undefined}>
      <button
        type="button"
        class="browser-action bin-action"
        role={props.menu ? 'menuitem' : undefined}
        tabindex={props.menu ? -1 : undefined}
        data-control-id={`bin.${props.action}`}
        aria-label={props.copy[props.action]}
        aria-disabled={!!reason()}
        aria-describedby={reason() ? id : undefined}
        title={reason() ?? props.copy[props.action]}
        onClick={() => {
          const row = props.row;
          if (reason()) return;
          if (props.onBulk) return props.onBulk();
          if (!row) return;
          const action = props.action;
          const activate = props.onAction;
          // Let the menu close and focus its trigger before a dialog captures the opener.
          if (props.menu) queueMicrotask(() => activate(action, row));
          else activate(action, row);
        }}
      >
        <Icon name={icons[props.action]} size={18} />
        <span>{props.copy[props.action]}</span>
      </button>
      <Show when={reason()}>
        <span id={id} class={props.menu ? 'bin-menu-reason' : 'browser-sr-only'}>
          {reason()}
        </span>
      </Show>
    </div>
  );
}
