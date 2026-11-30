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
}) {
  const c = () => cropCopy[props.language];
  let dialog!: HTMLDialogElement;
  createEffect(() => {
    if (props.open && !dialog.open) dialog.showModal();
    if (!props.open && dialog.open) dialog.close();
  });
  return (
    <dialog
      ref={(element) => (dialog = element)}
      class="crop-leave"
      aria-label={c().leave}
      onCancel={(event) => {
        event.preventDefault();
        props.stay();
      }}
    >
      <p>{c().leave}</p>
      <Show when={props.failed}>
        <p role="alert">{c().saveFailed}</p>
      </Show>
      <div class="crop-actions">
        <button
          type="button"
          autofocus
          data-control-id={cropControl('leave.stay')}
          onClick={() => props.stay()}
        >
          {c().stay}
        </button>
        <button
          type="button"
          data-control-id={cropControl('leave.discard')}
          disabled={props.busy}
          onClick={() => props.discard()}
        >
          {c().discard}
        </button>
        <button
          type="button"
          class="crop-primary"
          data-control-id={cropControl('leave.apply')}
          disabled={props.busy}
          onClick={() => props.apply()}
        >
          {c().apply}
        </button>
      </div>
    </dialog>
  );
}
