import { createSignal, For, Show, untrack } from 'solid-js';
import type { SavedProject } from '../../platform/projects/types';
import { followLink, projectHref } from '../router/routes';
import type { EstimateCopy } from '../../platform/estimates/copy';
import { phaseControl as id } from './estimate-controls';
import { ReviewSelect } from '../project-review/fields';
import { assessmentVersions, selectAssessment } from '../../platform/projects/assessment-selection';
import { PhaseInputs } from './PhaseInputs';
import { TreatmentLayers } from './TreatmentLayers';
import { selectTreatment } from '../../platform/estimates/treatment-area';
import { layerPurpose } from '../../platform/projects/layer-purpose';
import type { Phase, PhaseModel } from './estimate-model';
import type { Language } from '../account-access/types';

function LegacyPhaseDetails(props: {
  copy: EstimateCopy;
  model: PhaseModel;
  phase: Phase;
  project: SavedProject;
  navigate: (href: string) => void;
}) {
  const c = () => props.copy;
  const p = () => props.phase;
  const m = untrack(() => props.model);
  const [combine, setCombine] = createSignal('');
  const others = () =>
    m.active().filter((row) => row.id !== p().id && row.surface && row.surface === p().surface);
  const selected = () => others().find((row) => row.id === combine());
  const order = () => m.active().findIndex((row) => row.id === p().id);
  const surfaces = () =>
    props.project.objects.flatMap((object) =>
      object.surfaces.map((surface) => ({
        id: surface.id,
        label: object.name + ' / ' + surface.name,
      })),
    );
  const surfaceLabel = () => surfaces().find(({ id }) => id === p().surface)?.label ?? '';
  const surface = () =>
    props.project.objects.flatMap((object) => object.surfaces).find(({ id }) => id === p().surface);
  const assessment = () => p().assessment ?? 'current';
  const versions = () => (surface() ? assessmentVersions(surface()!) : ['current']);
  const state = () => surface() && selectAssessment(surface()!, assessment())?.state;
  const layers = () =>
    (assessment() === 'current'
      ? []
      : state()?.layers.filter(
          (layer) =>
            layerPurpose(layer) === 'treatment' &&
            !others().some(
              (row) =>
                row.scope === layer.id &&
                row.assessment === assessment() &&
                (!row.scopeSource || row.scopeSource === state()?.source.id),
            ),
        )) ?? [];
  const layerName = (key: string) =>
    state()?.drawing?.find((row) => (row.key ?? String(row.id)) === key)?.name || key;
  const href = () => projectHref(props.project.id, p().surface);
  const update = (change: Partial<Phase>) => m.update(p().id, change);
  return (
    <>
      <h3>{c().legacyLine}</h3>
      <ScopeReview phase={p()} copy={c()} />
      <label>
        {c().name}
        <input
          data-control-id={id('name')}
          value={p().name}
          maxlength="80"
          required
          aria-invalid={!p().name.trim() || undefined}
          onInput={(e) => update({ name: e.currentTarget.value })}
        />
      </label>
      <div class="review-actions">
        <button
          type="button"
          data-control-id={id('earlier')}
          disabled={order() <= 0}
          onClick={() => m.move(-1)}
        >
          {c().earlier}
        </button>
        <button
          type="button"
          data-control-id={id('later')}
          disabled={order() >= m.active().length - 1}
          onClick={() => m.move(1)}
        >
          {c().later}
        </button>
        <button
          type="button"
          data-control-id={id('duplicate')}
          disabled={!p().name.trim()}
          onClick={() => m.duplicate(p(), p().name.slice(0, 60) + ' · ' + c().copy)}
        >
          {c().duplicate}
        </button>
        <button
          type="button"
          data-control-id={id('split')}
          disabled={!p().surface || !p().name.trim()}
          onClick={() => m.split(p(), p().name.slice(0, 60) + ' · ' + c().splitName)}
        >
          {c().split}
        </button>
        <button
          type="button"
          data-control-id={id('archive')}
          onClick={() => update({ archived: true })}
        >
          {c().archive}
        </button>
      </div>
      <div class="review-fields">
        <ReviewSelect
          id={id('combineWith')}
          label={c().combineWith}
          value={selected()?.id ?? ''}
          options={['', ...others().map((row) => row.id)]}
          disabled={!others().length}
          text={(key) => others().find((row) => row.id === key)?.name ?? '—'}
          change={setCombine}
        />
        <button
          type="button"
          data-control-id={id('combine')}
          disabled={!selected()}
          onClick={() => {
            const other = selected();
            if (other)
              m.combine(
                p(),
                other,
                (c().combined + ' · ' + p().name + ' / ' + other.name).slice(0, 80),
              );
          }}
        >
          {c().combine}
        </button>
      </div>
      <p class="review-note">{c().splitHelp}</p>
      <h3>{c().scope}</h3>
      <div class="review-fields">
        <ReviewSelect
          class="estimate-wide-field"
          id={id('scopeSurface')}
          label={c().scopeSurface}
          value={p().surface}
          options={['', ...surfaces().map(({ id }) => id)]}
          text={(key) => surfaces().find(({ id }) => id === key)?.label ?? c().chooseSurface}
          change={(surface) =>
            update({
              surface,
              scope: '',
              scopeSource: undefined,
              assessment: undefined,
              scopeReview: undefined,
              quantity: undefined,
              measurement: 'missing',
            })
          }
        />
        <ReviewSelect
          id={id('assessment')}
          label={c().assessment}
          value={assessment()}
          disabled={!surface()}
          options={[...new Set([...versions(), assessment()])]}
          text={(key) =>
            key === 'current'
              ? c().currentAssessment
              : (surface()?.checkpoints?.find(({ id }) => id === key)?.name ??
                c().missingCheckpoint)
          }
          change={(assessment) =>
            update({
              assessment,
              scope: '',
              scopeSource: undefined,
              scopeReview: undefined,
              quantity: undefined,
              measurement: 'missing',
            })
          }
        />
        <ReviewSelect
          id={id('mask')}
          label={c().mask}
          value={p().scope}
          disabled={!surface()}
          options={[...new Set(['', ...layers().map(({ id }) => id), p().scope])]}
          text={(key) =>
            key
              ? layers().some(({ id }) => id === key) &&
                (!p().scopeSource || p().scopeSource === state()?.source.id)
                ? layerName(key)
                : c().missingMask
              : c().noMask
          }
          change={(scope) =>
            update({
              scope,
              scopeSource: scope ? state()?.source.id : undefined,
              scopeReview: undefined,
              quantity: undefined,
              measurement: 'missing',
            })
          }
        />
      </div>
      <div class="review-actions">
        <Show when={p().surface}>
          <a
            class="project-back"
            data-control-id={id('scopeLink')}
            href={href()}
            onClick={(e) => followLink(e, props.navigate)}
          >
            {c().openScope(surfaceLabel())}
          </a>
        </Show>
      </div>
      <p class="review-note">{c().maskHelp}</p>
    </>
  );
}

function ScopeReview(props: { phase: Phase; copy: EstimateCopy }) {
  const keys = {
    missing: 'missingScope',
    ambiguous: 'ambiguousScope',
    superseded: 'supersededScope',
  } as const;
  return (
    <Show when={props.phase.scopeReview}>
      {(review) => <p class="review-note">{props.copy[keys[review()]]}</p>}
    </Show>
  );
}

export function WorkPhases(props: {
  copy: EstimateCopy;
  language: Language;
  project: SavedProject;
  /** The estimate's currency, resolved by the draft; never read from project.settings. */
  currency: string;
  measuring: boolean;
  ready: boolean;
  selected: string[];
  model: PhaseModel;
  navigate: (href: string) => void;
}) {
  const c = () => props.copy;
  const m = untrack(() => props.model);
  const [name, setName] = createSignal('');
  return (
    <section class="project-pane">
      <h2>{c().phases}</h2>
      <form
        class="review-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (props.ready && name().trim()) {
            m.add(name().trim());
            setName('');
          }
        }}
      >
        <label>
          {c().add}
          <input
            data-control-id={id('newName')}
            maxlength="80"
            disabled={!props.ready}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
          />
        </label>
        <button data-control-id={id('add')} disabled={!props.ready || !name().trim()}>
          {c().add}
        </button>
      </form>
      <Show
        when={m.current()}
        fallback={
          <Show when={props.ready}>
            <p>{c().noPhases}</p>
          </Show>
        }
      >
        <ReviewSelect
          id={id('phase')}
          label={c().phase}
          value={m.current()!.id}
          options={m.active().map((row) => row.id)}
          text={(key) =>
            m
              .active()
              .find(({ id }) => id === key)
              ?.name.trim() || '—'
          }
          change={m.select}
        />
        <Show when={m.current()?.id} keyed>
          {(phaseId) => {
            const phase = () => m.rows.find(({ id }) => id === phaseId)!;
            const scoped = () => selectTreatment(phase(), props.selected);
            return (
              <>
                <Show
                  when={phase().treatment}
                  fallback={
                    <LegacyPhaseDetails
                      phase={phase()}
                      model={m}
                      copy={c()}
                      project={props.project}
                      navigate={props.navigate}
                    />
                  }
                >
                  <h3>{phase().name}</h3>
                  <TreatmentLayers
                    treatment={scoped().treatment!}
                    project={props.project}
                    copy={c()}
                    language={props.language}
                  />
                </Show>
                <PhaseInputs
                  copy={c()}
                  language={props.language}
                  phase={scoped()}
                  measuring={props.measuring && !phase().treatment}
                  currency={props.currency}
                  update={(next) => m.update(phaseId, next)}
                />
              </>
            );
          }}
        </Show>
      </Show>
      <Show when={m.rows.some((row) => row.archived)}>
        <h3>{c().archived}</h3>
        <ul class="project-register">
          <For each={m.rows.filter((row) => row.archived)}>
            {(phase) => (
              <li>
                <span>{phase.name}</span>
                <Show when={!phase.treatment} fallback={<span>{c().retiredTreatment}</span>}>
                  <ScopeReview copy={c()} phase={phase} />
                  <button
                    type="button"
                    data-control-id={id('restore')}
                    onClick={() => {
                      const taken = m
                        .active()
                        .some(
                          (row) =>
                            phase.scope &&
                            row.surface === phase.surface &&
                            row.scope === phase.scope &&
                            row.scopeSource === phase.scopeSource,
                        );
                      m.update(phase.id, {
                        archived: false,
                        ...(phase.scopeReview === 'superseded' ? { scopeReview: undefined } : {}),
                        ...(taken
                          ? {
                              scope: '',
                              scopeSource: undefined,
                              quantity: undefined,
                              measurement: 'missing' as const,
                            }
                          : {}),
                      });
                      m.select(phase.id);
                    }}
                  >
                    {c().restore}
                  </button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}
