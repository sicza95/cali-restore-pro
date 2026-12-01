import { sum } from './decimal';
import type { Phase, TreatmentContribution } from './types';
import { convertArea } from './units';

export function treatmentArea(contributions: readonly TreatmentContribution[]) {
  if (
    !contributions.length ||
    contributions.some(({ quantity }) => quantity.validity !== 'valid' || quantity.area === null)
  )
    return null;
  return sum(
    contributions.map(({ quantity }) => convertArea(quantity.area!, quantity.unit, 'm²').round(18)),
  ).round(18);
}

/** Scope a calculated row to the selected objects while retaining the whole line in the draft. */
export function selectTreatment(phase: Phase, selected: readonly string[]): Phase {
  if (!phase.treatment) return phase;
  const contributions = phase.treatment.contributions.filter(({ object }) =>
    selected.includes(object),
  );
  return { ...phase, treatment: { ...phase.treatment, contributions } };
}
