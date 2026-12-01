import { For } from 'solid-js';
import type { EstimateCopy } from '../../platform/estimates/copy';
import type { Phase } from '../../platform/estimates/types';
import { formatArea } from '../../platform/format/number';
import type { SavedProject } from '../../platform/projects/types';
import type { Language } from '../account-access/types';

export function TreatmentLayers(props: {
  treatment: NonNullable<Phase['treatment']>;
  project: SavedProject;
  copy: EstimateCopy;
  language: Language;
}) {
  return (
    <div>
      <h4>{props.copy.treatmentContributions}</h4>
      <ul class="project-register">
        <For each={props.treatment.contributions} fallback={<li>{props.copy.none}</li>}>
          {(layer) => {
            const object = () => props.project.objects.find(({ id }) => id === layer.object);
            const surface = () => object()?.surfaces.find(({ id }) => id === layer.surface);
            return (
              <li data-treatment-contribution>
                <span>
                  {[object()?.name, surface()?.name, layer.name].filter(Boolean).join(' / ')}
                </span>
                <span>
                  {layer.quantity.validity === 'valid'
                    ? formatArea(layer.quantity.area, layer.quantity.unit, props.language)
                    : props.copy.missing}
                </span>
              </li>
            );
          }}
        </For>
      </ul>
    </div>
  );
}
