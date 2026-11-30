import { createSignal, For, Show } from 'solid-js';
import { layerControl } from './layer-control';
import { Icon } from '../../../icon/Icon';
import type { LayerPurpose } from '../../../../platform/projects/layer-purpose';
import type { LayersCopy } from './copy';
import type { LayersPanelProps } from './types';

export function AddLayer(
  props: Pick<LayersPanelProps, 'model' | 'copy' | 'workPhases'> & { labels: LayersCopy },
) {
  const [folder, setFolder] = createSignal(false);
  const [purpose, setPurpose] = createSignal<LayerPurpose>('treatment');
  const [phase, setPhase] = createSignal('');
  const [creating, setCreating] = createSignal(false);
  const treatment = () => !folder() && purpose() === 'treatment';
  const existing = () => treatment() && props.workPhases?.find(({ id }) => id === phase());
  const cancel = () => {
    setCreating(false);
    setFolder(false);
    setPurpose('treatment');
    setPhase('');
  };
  return (
    <>
      <div class="surface-layers-heading">
        <h2>{props.labels.layers}</h2>
        <button
          type="button"
          disabled={props.model.layers().length >= 129}
          data-control-id={layerControl('addOpen')}
          aria-expanded={creating()}
          onClick={() => (creating() ? cancel() : setCreating(true))}
        >
          <Icon name="plus" size={14} />
          {props.labels.add}
        </button>
      </div>
      <Show when={creating()}>
        <form
          class="surface-layer-fields"
          onSubmit={async (event) => {
            event.preventDefault();
            const choice = existing();
            const name = choice
              ? choice.name.slice(0, 80).trim()
              : String(new FormData(event.currentTarget).get('name') ?? '').trim();
            if (!name) return;
            const kind = folder() ? 'folder' : treatment() ? 'phase' : 'damage';
            if (
              await props.model.add(kind, undefined, {
                name,
                workPhase: choice ? choice.id : undefined,
              })
            )
              cancel();
          }}
        >
          <label>
            {props.copy.kind}
            <select
              data-control-id={layerControl('kind')}
              value={folder() ? 'folder' : 'layer'}
              onChange={(event) => setFolder(event.currentTarget.value === 'folder')}
            >
              <option value="layer">{props.labels.layer}</option>
              <option value="folder">{props.copy.folder}</option>
            </select>
          </label>
          <Show when={!folder()}>
            <label>
              {props.labels.purpose}
              <select
                data-control-id={layerControl('purpose')}
                value={purpose()}
                onChange={(event) => setPurpose(event.currentTarget.value as LayerPurpose)}
              >
                <option value="treatment">{props.labels.treatment}</option>
                <option value="condition">{props.labels.condition}</option>
              </select>
            </label>
          </Show>
          <Show when={treatment()}>
            <label>
              {props.labels.workPhase}
              <select
                data-control-id={layerControl('workPhase')}
                onChange={(event) => setPhase(event.currentTarget.value)}
              >
                <option value="" selected={!existing()}>
                  {props.labels.newPhase}
                </option>
                <For each={props.workPhases}>
                  {(item) => (
                    <option value={item.id} selected={item.id === phase()}>
                      {item.name}
                    </option>
                  )}
                </For>
              </select>
            </label>
          </Show>
          <Show when={!existing()}>
            <label>
              {folder()
                ? props.labels.folderName
                : treatment()
                  ? props.labels.phaseName
                  : props.copy.name}
              <input
                name="name"
                data-control-id={layerControl('addName')}
                maxlength={80}
                required
              />
            </label>
          </Show>
          <div class="surface-layer-actions">
            <button type="submit" data-control-id={layerControl('add')}>
              {props.copy.add}
            </button>
            <button type="button" data-control-id={layerControl('addCancel')} onClick={cancel}>
              {props.copy.cancel}
            </button>
          </div>
        </form>
      </Show>
    </>
  );
}
