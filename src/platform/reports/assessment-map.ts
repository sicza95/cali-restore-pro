import clipping from 'polygon-clipping';
import { nonzeroPolygons } from '../projects/planar-drawing';
import { calibrationScale } from '../projects/planar-calibration';
import { cropRing } from '../projects/planar-crop';
import { preparationMatrix } from '../projects/planar-preparation';
import { polygonBounds, project } from '../projects/planar-transform';
import type { Mask, PlanarSurface, Ring } from '../projects/planar-types';
import type { Tile } from '../projects/patterns';
import { layerPurpose } from '../projects/layer-purpose';
import type { LayerPurpose } from '../projects/layer-purpose';

type PaintedLayer = {
  id: string;
  purpose: LayerPurpose;
  mask: Mask;
  color: string;
  opacity: number;
  fill: 'solid' | 'hatch' | 'none';
  outline: boolean;
  tile?: Tile;
};

export function paintedAssessment(state: PlanarSurface) {
  const crop = cropRing(state.frame.input.crop);
  const frame = nonzeroPolygons([crop]);
  const assessed = state.master
    ? clipping.intersection(frame, nonzeroPolygons(state.master))
    : frame;
  const flatten = (shape: typeof frame): Mask =>
    shape.flatMap((polygon) => polygon.map((ring) => ring.slice(0, -1)));
  const layers = new Map(state.layers.map((row) => [row.id, row]));
  const paints: PaintedLayer[] = [];
  const append = (id: string, style?: NonNullable<PlanarSurface['drawing']>[number]) => {
    const layer = layers.get(id);
    if (!layer?.mask.length || !assessed.length || (style && (!style.visible || !style.opacity)))
      return;
    if (style?.fill === 'none' && !style.outline) return;
    const clipped = clipping.intersection(assessed, nonzeroPolygons(layer.mask));
    if (!clipped.length) return;
    const purpose = layerPurpose(layer)!;
    paints.push({
      id,
      purpose,
      mask: flatten(clipped),
      color: style?.color ?? (purpose === 'condition' ? '#9c4138' : '#316783'),
      opacity: (style?.opacity ?? 80) / 100,
      fill: style?.fill ?? 'solid',
      outline: style?.outline ?? false,
      tile: style?.fill === 'hatch' ? style.pattern?.tile : undefined,
    });
  };
  const ordered = (parent: number) => {
    for (const layer of state.drawing?.filter((row) => row.parent === parent) ?? []) {
      if (layer.kind === 'folder') ordered(layer.id);
      else if (layer.kind !== 'master') append(layer.key ?? String(layer.id), layer);
    }
  };
  if (state.drawing) ordered(0);
  else state.layers.forEach(({ id }) => append(id));
  return { assessed: flatten(assessed), crop, paints };
}

export function assessmentMap(
  state: PlanarSurface,
  calibrated: boolean,
  painted = paintedAssessment(state),
) {
  const matrix = preparationMatrix(state.source, state.frame.input);
  const scale =
    calibrated && state.calibration
      ? calibrationScale(state.frame, state.calibration.input)
      : undefined;
  const [sx, sy] = scale ?? [1, 1];
  const transform = (ring: Ring) =>
    ring.map((point) => {
      const [x, y] = project(matrix, point);
      return [x * sx, y * sy] as const;
    });
  const [left, top, width, height] = polygonBounds(transform(painted.crop));
  const factor = Math.min(500 / width, 220 / height);
  if (![width, height, factor].every((value) => Number.isFinite(value) && value > 0))
    throw new Error('Map extent unavailable');
  const path = (mask: Mask) =>
    mask
      .map(
        (ring) =>
          'M' +
          transform(ring)
            .map(([x, y]) =>
              [((x - left) * factor).toFixed(4), ((y - top) * factor).toFixed(4)].join(' '),
            )
            .join('L') +
          'Z',
      )
      .join('');
  return {
    width: Math.max(0.001, width * factor),
    height: Math.max(0.001, height * factor),
    extentM: scale ? { width, height } : undefined,
    assessed: path(painted.assessed),
    paints: painted.paints.map(({ mask, ...paint }) => ({ ...paint, path: path(mask) })),
  };
}

export type AssessmentMap = ReturnType<typeof assessmentMap>;
