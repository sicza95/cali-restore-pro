import { mapChanged, migrateAssessmentLayers } from './assessment-layer-migration';
import { validPhaseId } from './layer-purpose';
import type { PlanarSurface } from './planar-types';
import type { Project } from './types';

export type ProjectWorkPhase = {
  id: string;
  name: string;
  preset?: { id: string; version: number };
};

export function assertWorkPhases(phases: ProjectWorkPhase[] | undefined) {
  if (phases === undefined) return;
  if (!Array.isArray(phases)) throw new Error('Invalid project work phases');
  const ids = new Set<string>();
  for (const row of phases) {
    if (
      !row ||
      !validPhaseId(row.id) ||
      ids.has(row.id) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 120 ||
      (row.preset !== undefined &&
        (!row.preset ||
          !validPhaseId(row.preset.id) ||
          !Number.isSafeInteger(row.preset.version) ||
          row.preset.version < 1))
    )
      throw new Error('Invalid project work phase');
    ids.add(row.id);
  }
}

export function drawingNames(state: PlanarSurface): ReadonlyMap<string, string> {
  return new Map(state.drawing?.map((row) => [row.key ?? String(row.id), row.name.trim()]));
}

/** Materialize legacy phases in the project document, retaining records for undo and restore. */
export function migrateProjectWorkPhases<T extends Project>(project: T): T {
  const phases = new Map(project.workPhases?.map((row) => [row.id, row]));
  const migrate = (state: PlanarSurface, surface: string) => {
    const next = migrateAssessmentLayers(state, surface);
    const names = drawingNames(next);
    for (const layer of next.layers) {
      if (layer.workPhase && !phases.has(layer.workPhase))
        phases.set(layer.workPhase, {
          id: layer.workPhase,
          name: names.get(layer.id) || 'Treatment',
        });
    }
    return next;
  };
  const objects = mapChanged(project.objects, (object) => {
    const surfaces = mapChanged(object.surfaces, (surface) => {
      const assessments =
        surface.assessments &&
        mapChanged(surface.assessments, (state) => migrate(state, surface.id));
      const checkpoints =
        surface.checkpoints &&
        mapChanged(surface.checkpoints, (checkpoint) => {
          const assessment = migrate(checkpoint.assessment, surface.id);
          return assessment === checkpoint.assessment ? checkpoint : { ...checkpoint, assessment };
        });
      return assessments === surface.assessments && checkpoints === surface.checkpoints
        ? surface
        : { ...surface, assessments, checkpoints };
    });
    return surfaces === object.surfaces ? object : { ...object, surfaces };
  });
  return objects === project.objects && phases.size === (project.workPhases?.length ?? 0)
    ? project
    : { ...project, objects, workPhases: [...phases.values()] };
}
