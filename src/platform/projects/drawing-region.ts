import clipping from 'polygon-clipping';
import { cropIntersection, cropRing, isQuadCrop } from './planar-crop';
import { photoFrame, sameSource } from './planar-state';
import { assertTransform, extent, inverse, project, rect } from './planar-transform';
import type { Matrix, PlanarSurface, Ring, SourceFrame } from './planar-types';

export function drawingFrame(
  state: PlanarSurface,
  source: SourceFrame,
): { toCanonical?: Matrix; region?: Ring; clipProjection?: true } {
  if (sameSource(source, state.source)) return { region: cropRing(state.frame.input.crop) };
  const detail = state.details.find((row) => sameSource(source, row.source)) ?? photoFrame(source);
  const alignment = state.alignments.find((row) => sameSource(source, row.source));
  if (
    !alignment?.canonical ||
    alignment.input.method === 'reference' ||
    alignment.preparationRevision !== detail.revision
  )
    return {};
  const matrix = alignment.canonical;
  const domain = cropIntersection(detail.input.crop, alignment.input.usable);
  if (!domain.length) return {};
  const clipRing = (ring: Ring): [number, number][] => ring.map(([x, y]) => [x, y]);
  assertTransform(matrix, domain);
  const [[ring] = []] = clipping.intersection(
    [clipRing(domain.map((point) => project(matrix, point)))],
    [clipRing(cropRing(state.frame.input.crop))],
  );
  const clipProjection = isQuadCrop(detail.input.crop) || isQuadCrop(state.frame.input.crop);
  return {
    toCanonical: matrix,
    region: ring?.slice(0, -1),
    ...(clipProjection && { clipProjection: true }),
  };
}

export function drawingProjection(frame: ReturnType<typeof drawingFrame>, source: SourceFrame) {
  if (!frame.toCanonical) return undefined;
  const domain = frame.clipProjection ? frame.region : rect(extent(source));
  if (!domain?.length) return;
  try {
    const matrix = inverse(frame.toCanonical);
    // Quad overlays clip to the visible region before projecting the source masks.
    assertTransform(matrix, domain);
    return matrix;
  } catch {
    return undefined;
  }
}
