import { assessmentLayerQuantity } from './assessment-quantity';
import type { EstimateInput, Phase, TreatmentContribution } from './types';
import { layerPurpose, treatmentLayerKey } from '../projects/layer-purpose';
import { measurePlanar } from '../projects/planar-measurement';
import { drawingNames, migrateProjectWorkPhases } from '../projects/work-phases';
import type { SavedProject } from '../projects/types';

export type TreatmentQuantityLine = TreatmentContribution & {
  kind: 'treatment';
  workPhase: string;
  phases: Phase[];
};

export type LegacyQuantityLine = {
  kind: 'legacy';
  id: string;
  phase: Phase;
  reason: 'manual' | 'historical' | 'unresolved';
  review?: 'missing' | 'ambiguous';
};
export type DraftQuantityLine = TreatmentQuantityLine | LegacyQuantityLine;

function treatmentLines(project: SavedProject): TreatmentQuantityLine[] {
  const names = new Map(project.workPhases?.map(({ id, name }) => [id, name]));
  return project.objects.flatMap((object) =>
    object.surfaces.flatMap((surface) =>
      (surface.assessments ?? []).flatMap((state) => {
        const layers = state.layers.filter((row) => layerPurpose(row) === 'treatment');
        if (!layers.length) return [];
        const labels = drawingNames(state);
        let result = null;
        try {
          result = measurePlanar(state, project.revision);
        } catch {
          // Keep the line available for pricing and expose the failed measurement.
        }
        return layers.map((layer) => ({
          kind: 'treatment',
          id: treatmentLayerKey(surface.id, state.source.id, layer.id),
          object: object.id,
          surface: surface.id,
          source: state.source.id,
          layer: layer.id,
          workPhase: layer.workPhase!,
          name: labels.get(layer.id) || names.get(layer.workPhase!) || 'Treatment',
          quantity: assessmentLayerQuantity(layer.id, state, result, project.revision),
          phases: [],
        }));
      }),
    ),
  );
}

/** Project current geometry and attach draft pricing. Historical estimates stay immutable. */
export function deriveDraftQuantityLines(
  project: SavedProject,
  draft?: Pick<EstimateInput, 'project' | 'phases'>,
): DraftQuantityLine[] {
  if (draft && draft.project !== project.id) throw new Error('Project mismatch');
  const treatments = treatmentLines(migrateProjectWorkPhases(project));
  const byKey = new Map(treatments.map((line) => [line.id, line]));
  const byLayer = new Map<string, TreatmentQuantityLine[]>();
  for (const line of treatments) {
    const key = JSON.stringify([line.surface, line.layer]);
    const matches = byLayer.get(key) ?? [];
    matches.push(line);
    byLayer.set(key, matches);
  }
  const surfaces = new Map(
    project.objects.flatMap((object) => object.surfaces.map((row) => [row.id, row] as const)),
  );
  const legacy: LegacyQuantityLine[] = [];
  for (const phase of draft?.phases ?? []) {
    if (phase.treatment) continue;
    const row = { kind: 'legacy', id: phase.id, phase } as const;
    if (!phase.scope) legacy.push({ ...row, reason: 'manual' });
    else if (phase.assessment !== undefined && phase.assessment !== 'current') {
      const checkpoint = surfaces
        .get(phase.surface)
        ?.checkpoints?.find(({ id }) => id === phase.assessment);
      const state = checkpoint?.assessment;
      const found =
        state &&
        (phase.scopeSource === undefined || state.source.id === phase.scopeSource) &&
        state.layers.some(
          (layer) => layer.id === phase.scope && layerPurpose(layer) === 'treatment',
        );
      legacy.push({ ...row, reason: 'historical', ...(found ? {} : { review: 'missing' }) });
    } else if (phase.scopeReview === 'ambiguous') {
      legacy.push({ ...row, reason: 'unresolved', review: 'ambiguous' });
    } else {
      const exact =
        phase.scopeSource === undefined
          ? undefined
          : byKey.get(treatmentLayerKey(phase.surface, phase.scopeSource, phase.scope));
      const candidates =
        phase.scopeSource === undefined
          ? (byLayer.get(JSON.stringify([phase.surface, phase.scope])) ?? [])
          : exact
            ? [exact]
            : [];
      if (candidates.length === 1) candidates[0]!.phases.push(phase);
      else
        legacy.push({
          ...row,
          reason: 'unresolved',
          review: candidates.length ? 'ambiguous' : 'missing',
        });
    }
  }
  return [...treatments, ...legacy];
}
