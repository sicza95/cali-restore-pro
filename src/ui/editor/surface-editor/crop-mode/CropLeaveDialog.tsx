import { createEffect, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import { cropControl } from './constants';
import { cropCopy } from './copy';

export function CropLeaveDialog(props: {
  language: Language;
  open: boolean;
  busy: boolean;
  failed: boolean;
  apply: () => void;
  discard: () => void;
  stay: () => void;
  /** Overrides for another draft that asks the same question, such as an unapplied path. */
  message?: string;
  control?: (key: string) => string;
}) {
  const c = () => cropCopy[props.language];
  const id = (key: string) => (props.control ?? cropControl)(key);
  const message = () => props.message ?? c().leave;
  let dialog!: HTMLDialogElement;
  createEffect(() => {
    if (props.open && !dialog.open) dialog.showModal();
    if (!props.open && dialog.open) dialog.close();
  });
  return (
    <dialog
      ref={(element) => (dialog = element)}
      class="crop-leave"
      aria-label={message()}
      onCancel={(event) => {
        event.preventDefault();
        props.stay();
      }}
    >
      <p>{message()}</p>
      <Show when={props.failed}>
        <p role="alert">{c().saveFailed}</p>
      </Show>
      <div class="crop-actions">
        <button
          type="button"
          autofocus
          data-control-id={id('leave.stay')}
          onClick={() => props.stay()}
        >
          {c().stay}
        </button>
        <button
          type="button"
          data-control-id={id('leave.discard')}
          disabled={props.busy}
          onClick={() => props.discard()}
        >
          {c().discard}
        </button>
        <button
          type="button"
          class="crop-primary"
          data-control-id={id('leave.apply')}
          disabled={props.busy}
          onClick={() => props.apply()}
        >
          {c().apply}
        </button>
      </div>
    </dialog>
  );
}
