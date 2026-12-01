import { nonnegative, decimal } from '../estimates/decimal';
import { convertArea } from '../estimates/units';
import { selectTreatment, treatmentArea } from '../estimates/treatment-area';
import type { EstimateSnapshot } from '../estimates/types';
import { coversEstimate } from './estimate';
import type { PreviewSurface } from './types';

function number(value: string, blank = false) {
  return Number(decimal(blank && !value.trim() ? '0' : value).round(18));
}

export type WorkbookEstimate = ReturnType<typeof workbookEstimate>;

// The caller supplies the explicitly selected saved version from the owner's vault.
// Project IDs, phase IDs, inactive rates, preset references and raw measurements
// are unnecessary in a detached workbook.
export function workbookEstimate(snapshot: EstimateSnapshot, surfaces: PreviewSurface[]) {
  if (!coversEstimate(snapshot, surfaces)) throw new Error('Estimate scope');
  const { input, result } = snapshot;
  const objects = input.objects.filter(({ id }) => input.selected.includes(id));
  return {
    draft: !snapshot.issued,
    currency: input.currency,
    precision: result.precision,
    assumptions: input.assumptions,
    tax: input.tax.enabled ? number(input.tax.rate) : 0,
    objects: objects.map((object) => object.name),
    phases: result.phases.map((calculated) => {
      const phase = selectTreatment(
        input.phases.find(({ id }) => id === calculated.id)!,
        input.selected,
      );
      const scope = phase.treatment
        ? [...new Set(phase.treatment.contributions.map(({ surface }) => surface))]
        : [phase.surface];
      const owners = objects.filter(({ surfaces }) => scope.some((id) => surfaces.includes(id)));
      const matched = surfaces.filter(({ id }) => scope.includes(id));
      if (!owners.length || matched.length !== scope.length || phase.archived)
        throw new Error('Phase scope');
      const surface = matched[0]!;
      const quantity = phase.quantity;
      const measured = phase.treatment
        ? treatmentArea(phase.treatment.contributions)
        : quantity?.area;
      const area =
        calculated.issues.includes('area-unavailable') || measured == null
          ? null
          : Number(
              convertArea(measured, phase.treatment ? 'm²' : quantity!.unit, phase.units).round(18),
            );
      return {
        object: owners.length === 1 ? objects.indexOf(owners[0]!) : null,
        objectNames: owners.map(({ name }) => name).join(' / '),
        surface: matched.map(({ name }) => name).join(' / '),
        name: phase.name,
        unit: phase.units,
        area,
        assessment: surface.assessments?.find(({ id }) => id === quantity?.assessment)?.name,
        currentAssessment: phase.treatment
          ? area !== null
          : quantity?.source === 'committed' &&
            quantity.validity === 'valid' &&
            (quantity.assessment ?? 'current') === 'current',
        mode: phase.mode,
        time: phase.mode === 'time' ? number(phase.time) : null,
        productivity:
          phase.mode === 'productivity' ? number(phase.productivity[phase.units]!) : null,
        multiplier: number(phase.multiplier),
        method: phase.price,
        rate: number(phase.rate[phase.price === 'area' ? phase.units : phase.price]!),
        material: number(phase.material, true),
        hours: calculated.hours === null ? null : number(calculated.hours),
        effective: calculated.productivity === null ? null : number(calculated.productivity),
        baseline: calculated.baseline === null ? null : number(calculated.baseline),
        work: calculated.work === null ? null : number(calculated.work),
        subtotal: calculated.subtotal === null ? null : number(calculated.subtotal),
      };
    }),
    extras: input.extras
      .filter((extra) => extra.included && (!extra.object || input.selected.includes(extra.object)))
      .map((extra) => {
        const rate = extra.rate[extra.method]!;
        const hours = nonnegative(extra.hours, extra.method === 'fixed');
        const amount = extra.method === 'hourly' ? hours.mul(decimal(rate)) : decimal(rate);
        return {
          object: extra.object ? objects.findIndex(({ id }) => id === extra.object) : null,
          name: extra.name,
          method: extra.method,
          hours: Number(hours.round(18)),
          rate: number(rate),
          amount: Number(amount.round(result.precision)),
        };
      }),
    adjustments: input.adjustments.map((adjustment, index) => ({
      name: adjustment.name,
      percent: number(adjustment.percent),
      amount:
        result.adjustments[index]!.amount === null
          ? null
          : number(result.adjustments[index]!.amount!),
    })),
    result: {
      objects: result.objects.map(({ subtotal }) => (subtotal === null ? null : number(subtotal))),
      sharedWork: result.sharedWork == null ? result.sharedWork : number(result.sharedWork),
      extras: number(result.extras),
      hours: result.hours === null ? null : number(result.hours),
      subtotal: result.subtotal === null ? null : number(result.subtotal),
      beforeTax: result.beforeTax === null ? null : number(result.beforeTax),
      tax: result.taxTotal === null ? null : number(result.taxTotal),
      total: result.total === null ? null : number(result.total),
    },
  };
}
