import { createUniqueId, onCleanup, onMount, Show } from 'solid-js';
import type { MappingImageImpact } from '../../../../platform/projects/mapping-image';
import { Icon } from '../../../icon/Icon';
import { surfaceEditorControl as control } from '../constants';
import type { ImageModeCopy } from './copy';

export function MappingImageDialog(props: {
  copy: ImageModeCopy;
  replacement: boolean;
  impact?: MappingImageImpact;
  failed: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const id = createUniqueId();
  let dialog!: HTMLDialogElement;
  let cancel!: HTMLButtonElement;
  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    cancel.focus();
    onCleanup(() => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    });
  });
  return (
    <dialog
      ref={(element) => (dialog = element)}
      class="cr-dialog surface-image-dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        props.onCancel();
      }}
    >
      <div class="cr-dialog-heading">
        <h2 id={id}>{props.replacement ? props.copy.replace : props.copy.remove}</h2>
        <button
          type="button"
          data-control-id={control('image.close')}
          aria-label={props.copy.close}
          onClick={() => props.onCancel()}
        >
          <Icon name="close" />
        </button>
      </div>
      <Show
        when={props.impact}
        fallback={
          <Show when={props.failed} fallback={<p role="status">{props.copy.reviewImpact}</p>}>
            <p role="alert">{props.copy.failed}</p>
          </Show>
        }
      >
        {(impact) => (
          <>
            <p>{props.copy.impactHelp}</p>
            <dl class="surface-image-impact">
              <dt>{props.copy.masks}</dt>
              <dd>{impact().masks}</dd>
              <dt>{props.copy.drafts}</dt>
              <dd>{impact().drafts}</dd>
              <dt>{props.copy.checkpoints}</dt>
              <dd>{impact().checkpoints}</dd>
            </dl>
          </>
        )}
      </Show>
      <div class="surface-image-actions">
        <button
          ref={(element) => (cancel = element)}
          type="button"
          data-control-id={control('image.cancel')}
          onClick={() => props.onCancel()}
        >
          {props.copy.cancel}
        </button>
        <button
          type="button"
          class="surface-image-danger"
          data-control-id={control('image.confirm')}
          disabled={!props.impact}
          onClick={() => props.onConfirm()}
        >
          {props.replacement ? props.copy.replaceConfirm : props.copy.removeConfirm}
        </button>
      </div>
    </dialog>
  );
}
