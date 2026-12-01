import { createResource, For, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import { Icon } from '../../../icon/Icon';
import { surfaceEditorControl as control } from '../constants';
import { surfaceEditorCopy } from '../copy';
import { imageModeCopy } from './copy';
import './styles.css';

export function ImageMode(props: {
  language: Language;
  mapping?: string;
  references: readonly string[];
  fileTypes?: string;
  fileName: (id: string) => Promise<string | undefined>;
  busy?: boolean;
  progress?: number;
  error?: string;
  alignHref: (id: string) => string;
  selected?: string;
  onView?: (id?: string) => void;
  onMapping: (file: File) => void;
  onReference: (file: File) => void;
  onDelete: () => void;
  onCancelImport: () => void;
}) {
  const c = () => imageModeCopy[props.language];
  const upload = () => surfaceEditorCopy[props.language].uploadImage;
  let file!: HTMLInputElement;
  let reference = false;
  function choose(isReference = false) {
    reference = isReference;
    file.click();
  }
  return (
    <div class="surface-image-mode">
      <input
        ref={(element) => (file = element)}
        type="file"
        hidden
        aria-label={upload()}
        accept={props.fileTypes}
        disabled={props.busy}
        onChange={(event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (picked) (reference ? props.onReference : props.onMapping)(picked);
        }}
      />
      <Show
        when={props.mapping}
        keyed
        fallback={
          <div class="surface-image-empty">
            <p>{surfaceEditorCopy[props.language].uploadImageHelp}</p>
            <button
              type="button"
              class="surface-image-primary"
              data-control-id={control('image.upload')}
              disabled={props.busy}
              onClick={() => choose()}
            >
              <Icon name="photo" /> {upload()}
            </button>
          </div>
        }
      >
        {(id) => {
          const [name] = createResource(() => props.fileName(id));
          return (
            <section>
              <h2>{c().mapping}</h2>
              <p class="surface-image-name">{name.loading ? '…' : (name() ?? c().unavailable)}</p>
              <div class="surface-image-actions">
                <Show when={props.onView}>
                  <button
                    type="button"
                    data-control-id={control('image.mapping.view')}
                    aria-pressed={!props.selected}
                    onClick={() => props.onView?.()}
                  >
                    {c().view}
                  </button>
                </Show>
                <button
                  type="button"
                  data-control-id={control('image.replace')}
                  disabled={props.busy}
                  onClick={() => choose()}
                >
                  {c().replace}
                </button>
                <button
                  type="button"
                  class="surface-image-danger"
                  data-control-id={control('image.delete')}
                  disabled={props.busy}
                  onClick={() => props.onDelete()}
                >
                  {c().remove}
                </button>
              </div>
            </section>
          );
        }}
      </Show>
      <Show when={props.mapping || props.references.length}>
        <section>
          <h2>{c().references}</h2>
          <Show when={props.references.length} fallback={<p>{c().noReferences}</p>}>
            <ul class="surface-image-list">
              <For each={props.references}>
                {(id) => {
                  const [name] = createResource(() => props.fileName(id));
                  const label = () => (name.loading ? '…' : (name() ?? c().unavailable));
                  return (
                    <li>
                      <span class="surface-image-name">{label()}</span>
                      <details
                        onKeyDown={(event) => {
                          if (event.key === 'Escape' && event.currentTarget.open) {
                            event.stopPropagation();
                            event.currentTarget.open = false;
                            event.currentTarget.querySelector('summary')?.focus();
                          }
                        }}
                      >
                        <summary
                          aria-label={c().more(label())}
                          data-control-id={control('image.reference.more')}
                        >
                          <Icon name="more-vertical" />
                        </summary>
                        <Show when={props.onView}>
                          <button
                            type="button"
                            data-control-id={control('image.reference.view')}
                            aria-pressed={props.selected === id}
                            onClick={() => props.onView?.(id)}
                          >
                            {c().view}
                          </button>
                        </Show>
                        <Show when={props.mapping} fallback={<p>{c().alignNeedsMapping}</p>}>
                          <a
                            href={props.alignHref(id)}
                            data-control-id={control('image.reference.align')}
                          >
                            {c().align}
                          </a>
                        </Show>
                      </details>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
          <button
            type="button"
            data-control-id={control('image.reference.upload')}
            disabled={props.busy}
            onClick={() => choose(true)}
          >
            {c().addReference}
          </button>
        </section>
      </Show>
      <Show when={props.progress !== undefined}>
        <div class="surface-image-actions">
          <progress aria-label={c().importing} max={1} value={props.progress} />
          <button
            type="button"
            data-control-id={control('image.import.cancel')}
            onClick={() => props.onCancelImport()}
          >
            {c().cancel}
          </button>
        </div>
      </Show>
      <Show when={props.error}>
        <p role="alert">{props.error}</p>
      </Show>
    </div>
  );
}
