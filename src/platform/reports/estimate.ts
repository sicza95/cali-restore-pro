import type { EstimateSummary } from '../estimates/snapshots';
import { summary } from '../estimates/snapshots';
import type { EstimateSnapshot } from '../estimates/types';
import { selectTreatment } from '../estimates/treatment-area';

export type FullEstimateScope = {
  scope: 'estimate-full';
  snapshot: EstimateSnapshot;
  freshness?: 'current' | 'stale' | 'unknown';
};

export type ReportEstimate = {
  summary: EstimateSummary;
  detail?: ReturnType<typeof itemization>;
  unknownFreshness?: true;
  draft?: true;
  complete?: boolean;
};

function itemization({ input, result }: EstimateSnapshot) {
  const phases = result.phases.map((row) => {
    const phase = selectTreatment(
      input.phases.find(({ id }) => id === row.id)!,
      input.selected,
    );
    return {
      name: phase.name,
      surface: phase.surface,
      ...(phase.treatment
        ? {
            treatmentSurfaces: [
              ...new Set(phase.treatment.contributions.map(({ surface }) => surface)),
            ],
          }
        : {}),
      hours: row.hours,
      work: row.work,
      material: row.material,
      subtotal: row.subtotal,
      unit: phase.units,
      method: phase.price,
      rate: phase.rate[phase.price === 'area' ? phase.units : phase.price],
      assessment:
        phase.quantity?.source === 'committed' && phase.quantity.validity === 'valid'
          ? (phase.quantity.assessment ?? 'current')
          : undefined,
    };
  });
  return { phases, hours: result.hours, rounding: result.rounding, precision: result.precision };
}

export function reportEstimate(
  source: EstimateSummary | FullEstimateScope,
  mode: 'summary' | 'full',
  revision: number,
  changed = false,
): ReportEstimate {
  if (source.scope === 'estimate-summary') {
    if (mode === 'full') throw new Error('Full estimate access required');
    const totals = structuredClone(source);
    if (totals.projectRevision !== revision) totals.freshness = 'stale';
    return { summary: totals };
  }
  const totals = summary(source.snapshot, revision);
  if (changed || source.freshness === 'stale') totals.freshness = 'stale';
  return mode === 'full'
    ? {
        summary: totals,
        complete: source.snapshot.result.complete,
        draft: source.snapshot.issued ? undefined : true,
        detail: itemization(source.snapshot),
        unknownFreshness: source.freshness === 'unknown' ? true : undefined,
      }
    : {
        summary: totals,
        complete: source.snapshot.result.complete,
        draft: source.snapshot.issued ? undefined : true,
      };
}

// M-09 stores totals for an entire estimate selection. A report may include the
// whole quote or omit it. Trimming rows would make the issued totals misleading.
export function coversEstimate(
  snapshot: EstimateSnapshot,
  surfaces: readonly { id: string; version?: string; compare?: string }[],
) {
  const selected = new Set(surfaces.map(({ id }) => id));
  const inScope = snapshot.input.objects
    .filter(({ id }) => snapshot.input.selected.includes(id))
    .every((object) => object.surfaces.every((id) => selected.has(id)));
  return (
    inScope &&
    snapshot.result.phases.every(({ id }) => {
      const { quantity, surface, treatment } = selectTreatment(
        snapshot.input.phases.find((phase) => phase.id === id)!,
        snapshot.input.selected,
      );
      const covers = (surface: string, assessment: string) => {
        const report = surfaces.find(({ id }) => id === surface);
        return report?.version === assessment || report?.compare === assessment;
      };
      if (treatment)
        return treatment.contributions.every(
          (row) => row.quantity.validity !== 'valid' || covers(row.surface, 'current'),
        );
      return (
        quantity?.source !== 'committed' ||
        quantity.validity !== 'valid' ||
        covers(surface, quantity.assessment ?? 'current')
      );
    })
  );
}
