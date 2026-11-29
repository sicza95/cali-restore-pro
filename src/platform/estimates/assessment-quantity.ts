import { resultStatus } from '../projects/planar-measurement';
import type { PlanarResult } from '../projects/planar-measurement';
import type { PlanarSurface } from '../projects/planar-types';
import type { Measurement, Phase } from './types';
import { receiveMeasurement } from './units';
import { layerPurpose } from '../projects/layer-purpose';

export function assessmentLayerQuantity(
  layerId: string,
  state: PlanarSurface,
  result: PlanarResult | null,
  projectRevision: number,
): Pick<Measurement, 'validity' | 'area' | 'unit' | 'revision' | 'calibration'> {
  const status = resultStatus(
    result ?? undefined,
    state,
    projectRevision,
    result ? 'idle' : 'error',
  );
  const layer = state.layers.find((row) => row.id === layerId && layerPurpose(row) === 'treatment');
  const value =
    layer?.mask.length && result?.assessed.pixels2
      ? result.layers.find(({ id }) => id === layerId)?.areaM2.value
      : null;
  // Fixed-point decimal uses the calculator's existing 18-place input contract.
  const area =
    status === 'valid' && value != null && value >= 0 && value < 1e21 ? value.toFixed(18) : null;
  return {
    revision: [projectRevision, state.source.id, state.revision, state.frame.revision].join('/'),
    calibration: area === null ? null : String(state.calibration!.revision),
    validity:
      area !== null ? 'valid' : status === 'failed' || status === 'stale' ? status : 'missing',
    area,
    unit: 'm²',
  };
}

export function measuredQuantity(
  project: string,
  object: string,
  projectRevision: number,
  phase: Pick<Phase, 'id' | 'scope' | 'surface' | 'assessment'>,
  state: PlanarSurface,
  result: PlanarResult | null,
): Measurement {
  return {
    version: 1,
    project,
    object,
    surface: phase.surface,
    phase: phase.id,
    scope: phase.scope,
    assessment: phase.assessment ?? 'current',
    source: 'committed',
    ...assessmentLayerQuantity(phase.scope, state, result, projectRevision),
  };
}

export function updateMeasuredPhase(phase: Phase, next: Measurement | undefined): Partial<Phase> {
  const previous = phase.quantity?.source === 'committed' ? phase.quantity : undefined;
  if (!next || next.validity !== 'valid') {
    return {
      quantity:
        previous?.validity === 'valid' || previous?.validity === 'stale'
          ? { ...previous, validity: 'stale' }
          : next,
      measurement: phase.measurement === 'stale' ? 'stale' : 'missing',
    };
  }
  const update = receiveMeasurement(
    {
      ...phase,
      quantity:
        previous?.validity === 'stale' && previous.area !== null
          ? { ...previous, validity: 'valid' }
          : previous,
    },
    next,
  );
  if (phase.mode === 'time' && phase.measurement === 'stale' && previous)
    update.measurement = 'stale';
  return update;
}
