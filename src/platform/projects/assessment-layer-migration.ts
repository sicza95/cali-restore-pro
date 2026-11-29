import { defaultPhaseId, legacyLayer, migrateLayer } from './layer-purpose';
import type { PlanarSurface } from './planar-types';

export function mapChanged<T>(rows: T[], update: (row: T) => T): T[] {
  const next = rows.map(update);
  return next.some((row, index) => row !== rows[index]) ? next : rows;
}

export function migrateAssessmentLayers(state: PlanarSurface, surface: string): PlanarSurface {
  const source = state.source.id;
  const layers = mapChanged(state.layers, (row) => migrateLayer(row, surface, source, row.id));
  const drawing =
    state.drawing &&
    mapChanged(state.drawing, (row) =>
      migrateLayer(row, surface, source, row.key ?? String(row.id)),
    );
  return layers === state.layers && drawing === state.drawing
    ? state
    : { ...state, layers, drawing };
}

/** Reconstruct the pre-migration JSON for journal heads written against legacy assessments. */
export function legacyAssessmentLayers(state: PlanarSurface, surface: string): PlanarSurface {
  const phaseId = (key: string) => defaultPhaseId(surface, state.source.id, key);
  const layers = mapChanged(state.layers, (row) => legacyLayer(row, phaseId(row.id)));
  const drawing =
    state.drawing &&
    mapChanged(state.drawing, (row) => legacyLayer(row, phaseId(row.key ?? String(row.id))));
  return layers === state.layers && drawing === state.drawing
    ? state
    : { ...state, layers, drawing };
}
