import type { SavedProject } from '../projects/types';
import { migrateProjectWorkPhases } from '../projects/work-phases';
import { deriveDraftQuantityLines } from './draft-quantities';
import { treatmentArea } from './treatment-area';
import type { AreaUnit, Phase, TreatmentContribution } from './types';
import { convertArea } from './units';

export function newPhase(id: string, name: string, units: AreaUnit): Phase {
  return {
    id,
    name,
    archived: false,
    surface: '',
    scope: '',
    measurement: 'missing',
    mode: 'time',
    time: '',
    productivity: {},
    multiplier: '1',
    price: 'hourly',
    rate: {},
    material: '',
    units,
  };
}

type PhaseGroup = { contributions: TreatmentContribution[]; previous: Phase[] };

/** Join current treatment geometry to draft pricing without rewriting saved versions. */
export function workPhaseLines(project: SavedProject, saved: Phase[], units: AreaUnit): Phase[] {
  const migrated = migrateProjectWorkPhases(project);
  const names = new Map(migrated.workPhases?.map(({ id, name }) => [id, name]));
  const savedTreatments = new Map(
    saved.flatMap((phase) =>
      phase.treatment ? [[phase.treatment.workPhase, phase] as const] : [],
    ),
  );
  const groups = new Map<string, PhaseGroup>();
  const preserved = new Map<string, Phase>();
  const order = new Map(saved.map(({ id }, index) => [id, index]));
  for (const line of deriveDraftQuantityLines(migrated, { project: project.id, phases: saved })) {
    if (line.kind === 'legacy') {
      preserved.set(line.id, {
        ...line.phase,
        ...(line.review ? { quantity: undefined, measurement: 'missing' } : {}),
        scopeReview: line.phase.scopeReview === 'superseded' ? 'superseded' : line.review,
      });
    } else {
      const { workPhase, phases, id, object, surface, source, layer, name, quantity } = line;
      const group = groups.get(workPhase) ?? { contributions: [], previous: [] };
      group.contributions.push({ id, object, surface, source, layer, name, quantity });
      group.previous.push(...phases);
      groups.set(workPhase, group);
    }
  }
  for (const [workPhase, group] of groups) {
    const previous = group.previous.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const base =
      savedTreatments.get(workPhase) ?? previous.find((row) => !row.archived) ?? previous[0];
    const name = names.get(workPhase) ?? group.contributions[0]!.name;
    const phase = treatmentPhase(
      base ?? newPhase('treatment:' + workPhase, name, units),
      workPhase,
      name,
      group.contributions,
    );
    preserved.set(phase.id, phase);
    for (const other of previous) {
      if (other !== base)
        preserved.set(other.id, {
          ...other,
          archived: true,
          scope: '',
          scopeSource: undefined,
          quantity: undefined,
          measurement: 'missing',
          scopeReview: 'superseded',
        });
    }
  }
  for (const [id, previous] of savedTreatments) {
    if (!groups.has(id)) {
      preserved.set(previous.id, {
        ...previous,
        archived: true,
        treatment: { workPhase: id, contributions: [] },
        measurement: previous.measurement === 'ready' ? 'missing' : previous.measurement,
      });
    }
  }
  const existing = saved.flatMap(({ id }) => {
    const phase = preserved.get(id);
    preserved.delete(id);
    return phase ? [phase] : [];
  });
  return [...existing, ...preserved.values()];
}

function treatmentPhase(
  phase: Phase,
  workPhase: string,
  name: string,
  contributions: TreatmentContribution[],
): Phase {
  const area = treatmentArea(contributions);
  const previous = phase.treatment
    ? treatmentArea(phase.treatment.contributions)
    : phase.quantity?.validity === 'valid' && phase.quantity.area !== null
      ? convertArea(phase.quantity.area, phase.quantity.unit, 'm²').round(18)
      : null;
  const reviewHours =
    phase.mode === 'time' &&
    (phase.measurement === 'stale' || (previous !== null && area !== null && previous !== area));
  return {
    ...phase,
    name,
    archived: false,
    surface: '',
    scope: '',
    scopeSource: undefined,
    assessment: undefined,
    quantity: undefined,
    scopeReview: undefined,
    treatment: { workPhase, contributions },
    measurement: reviewHours ? 'stale' : area === null ? 'missing' : 'ready',
  };
}
