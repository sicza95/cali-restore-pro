import { metres, migrateCalibrationInput, resolveCalibration } from './planar-calibration';
import { clipRingToConvex, cropRing, isQuadCrop } from './planar-crop';
import { coveredAreas } from './planar-mask';
import { preparationMatrix } from './planar-preparation';
import { assertPlanarState, categoryMembership } from './planar-state';
import { assertTransform, extent, project, rect } from './planar-transform';
import type { LengthUnit, Mask, PlanarSurface } from './planar-types';
import { layerPurpose } from './layer-purpose';

export type QuantityStatus = 'valid' | 'unavailable' | 'pending' | 'stale' | 'invalid' | 'failed';
const policy = 'planar-winding-v1';
type Quantity = { status: QuantityStatus; value: number | null };
type Coverage = { pixels2: number; areaM2: Quantity; percent: Quantity };

export function measurePlanar(state: PlanarSurface, projectRevision: number) {
  assertPlanarState(state);
  const matrix = preparationMatrix(state.source, state.frame.input);
  const { crop } = state.frame.input;
  const boundary = cropRing(crop);
  const transform = (mask: Mask) =>
    mask.map((ring) => {
      assertTransform(matrix, ring);
      return ring.map((point) => project(matrix, point));
    });
  const membership = categoryMembership(state);
  const purposes = state.layers.map(layerPurpose);
  const groups = state.categories.map(({ id }) =>
    state.layers.reduce<{ condition: number[]; treatment: number[] }>(
      (members, layer, i) => {
        if (membership.get(layer.id)!.has(id)) members[purposes[i]!].push(i);
        return members;
      },
      { condition: [], treatment: [] },
    ),
  );
  const masks = [
    state.master ?? [rect(extent(state.source))],
    ...state.layers.map((layer) => layer.mask),
  ].map((mask) =>
    // The rectifying homography can have a horizon outside the selected quad.
    transform(
      isQuadCrop(crop)
        ? mask.map((ring) => clipRingToConvex(ring, boundary)).filter((ring) => ring.length)
        : mask,
    ),
  );
  const [cropArea, denominator, unique, ...areas] = coveredAreas(
    [transform([boundary]), ...masks],
    ([crop, master, ...layers]) => {
      const assessed = !!crop && !!master;
      return [
        !!crop,
        assessed,
        assessed && layers.some((filled, i) => filled && purposes[i] === 'condition'),
        ...layers.map((filled) => assessed && filled),
        ...groups.flatMap(({ condition, treatment }) => [
          assessed && condition.some((i) => layers[i]),
          assessed && treatment.some((i) => layers[i]),
        ]),
      ];
    },
  );
  const calibration = state.calibration;
  const axes = calibration && migrateCalibrationInput(calibration.input);
  const current = calibration?.frameRevision === state.frame.revision;
  const resolved = current && axes ? resolveCalibration(state.frame, axes) : undefined;
  const scale = resolved?.scale;
  const areaStatus = scale ? 'valid' : axes?.x || axes?.y ? 'invalid' : 'unavailable';
  const coverage = (pixels2: number, total = denominator!): Coverage => {
    const areaM2 = scale ? pixels2 * scale[0] * scale[1] : null;
    if (areaM2 !== null && !Number.isFinite(areaM2))
      throw new Error('Physical area exceeds numeric range');
    return {
      pixels2,
      areaM2: { status: areaStatus, value: areaM2 },
      percent: total
        ? { status: 'valid', value: (pixels2 / total) * 100 }
        : { status: 'unavailable', value: null },
    };
  };
  const folders = state.categories.map(({ id }, i) => ({
    id,
    condition: coverage(areas[state.layers.length + i * 2]!),
    treatment: coverage(areas[state.layers.length + i * 2 + 1]!),
  }));
  return {
    policy,
    projectRevision,
    surfaceRevision: state.revision,
    frameRevision: state.frame.revision,
    calibrationRevision: calibration?.revision ?? null,
    ...(resolved?.derivedAxis && { derivedCalibrationAxis: resolved.derivedAxis }),
    source: state.source,
    assessed: coverage(denominator!),
    master: coverage(state.master ? denominator! : 0, cropArea),
    damage: coverage(unique!),
    layers: state.layers.map((layer, i) => ({ id: layer.id, ...coverage(areas[i]!) })),
    categories: folders.map(({ id, condition }) => ({ id, ...condition })),
    folders,
  };
}

export const folderSubtotals = (state: PlanarSurface) => measurePlanar(state, 0).folders;

export type PlanarResult = ReturnType<typeof measurePlanar>;
export function resultStatus(
  result: PlanarResult | undefined,
  state: PlanarSurface,
  projectRevision: number,
  job: 'idle' | 'running' | 'error',
): QuantityStatus {
  if (job === 'error') return 'failed';
  if (
    result &&
    (result.projectRevision !== projectRevision ||
      result.surfaceRevision !== state.revision ||
      result.frameRevision !== state.frame.revision ||
      result.calibrationRevision !== (state.calibration?.revision ?? null) ||
      result.source.id !== state.source.id ||
      result.policy !== policy)
  )
    return 'stale';
  if (job === 'running') return 'pending';
  return result?.assessed.areaM2.status ?? 'unavailable';
}
export const displayArea = (areaM2: number, unit: LengthUnit) => areaM2 / metres[unit] ** 2;
