import { createUniqueId, onCleanup, onMount } from 'solid-js';
import type { JSX } from 'solid-js';

export function HistoryDialog(props: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: JSX.Element;
}) {
  const title = createUniqueId();
  let dialog!: HTMLDialogElement;
  onMount(() => dialog.showModal());
  onCleanup(() => dialog.close());
  return (
    <dialog
      ref={(element) => (dialog = element)}
      class="history-dialog"
      classList={{ 'history-dialog-wide': props.wide }}
      aria-labelledby={title}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
    >
      <h2 id={title}>{props.title}</h2>
      {props.children}
    </dialog>
  );
}
