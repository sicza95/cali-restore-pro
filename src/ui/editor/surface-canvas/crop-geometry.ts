import { cropRing, isQuadCrop } from '../../../platform/projects/planar-crop';
import { extent, polygonBounds, project, rect } from '../../../platform/projects/planar-matrix';
import { preparationMatrix } from '../../../platform/projects/planar-preparation';
import type {
  Bounds,
  Point,
  Preparation,
  Quad,
  Ring,
  SourceFrame,
} from '../../../platform/projects/planar-types';
import { clamp } from '../drawing-review/geometry';
import type { Camera, PreparedFrame } from './camera';

export function cropPreview(source: SourceFrame, input: Preparation): PreparedFrame {
  const preparation = preparationMatrix(source, input, false);
  const crop = rect(extent(source));
  return { preparation, crop, bounds: polygonBounds(crop.map((p) => project(preparation, p))) };
}

export const projectCrop = (view: Camera, input: Preparation) =>
  cropRing(input.crop).map((point) => project(view.sourceToCss, point));

const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

export function cropHandles(ring: Ring) {
  return [...ring, ...ring.map((point, i) => midpoint(point, ring[(i + 1) % 4]!))];
}

export function hitCropHandle(ring: Ring, point: Point) {
  let hit: number | undefined;
  let nearest = 22;
  cropHandles(ring).forEach(([x, y], index) => {
    const distance = Math.hypot(x - point[0], y - point[1]);
    if (distance <= nearest) {
      nearest = distance;
      hit = index;
    }
  });
  return hit;
}

export function moveCropHandle(
  input: Preparation,
  source: SourceFrame,
  index: number,
  [dx, dy]: Point,
): Preparation {
  const shift = ([x, y]: Point): Point => [
    clamp(x + dx, 0, source.width),
    clamp(y + dy, 0, source.height),
  ];
  const { crop } = input;
  if (isQuadCrop(crop)) {
    const points = crop.points.map((point, i) =>
      i === index || (index >= 4 && (i === index - 4 || i === (index - 3) % 4))
        ? shift(point)
        : point,
    ) as unknown as Quad;
    return { ...input, crop: { kind: 'quad', points } };
  }

  const [x, y, width, height] = crop;
  const minimumWidth = Math.min(1, source.width);
  const minimumHeight = Math.min(1, source.height);
  const left = index === 0 || index === 3 || index === 7;
  const right = index === 1 || index === 2 || index === 5;
  const top = index === 0 || index === 1 || index === 4;
  const bottom = index === 2 || index === 3 || index === 6;
  const u = left ? clamp(x + dx, 0, x + width - minimumWidth) : x;
  const v = top ? clamp(y + dy, 0, y + height - minimumHeight) : y;
  const r = right ? clamp(x + width + dx, x + minimumWidth, source.width) : x + width;
  const b = bottom ? clamp(y + height + dy, y + minimumHeight, source.height) : y + height;
  return { ...input, crop: [u, v, r - u, b - v] };
}

export function cropUnderFrame(
  view: Camera,
  input: Preparation,
  source: SourceFrame,
  ring: Ring,
): Preparation | undefined {
  const points = ring.map((p) => project(view.cssToSource, p)) as unknown as Quad;
  const [x, y, width, height] = polygonBounds(points);
  if (
    x < -1e-6 ||
    y < -1e-6 ||
    x + width > source.width + 1e-6 ||
    y + height > source.height + 1e-6
  )
    return;
  const within = ([u, v]: Point): Point => [clamp(u, 0, source.width), clamp(v, 0, source.height)];
  const bounded = points.map(within) as unknown as Quad;
  let rectangle: Bounds = polygonBounds(bounded);
  if (!isQuadCrop(input.crop)) {
    // A perspective pan can map a screen rectangle to a source quad. Use the
    // inner source rectangle so the saved frame stays within the aperture.
    const [a, b, c, d] = bounded;
    const left = Math.max(a[0], d[0]);
    const top = Math.max(a[1], b[1]);
    rectangle = [left, top, Math.min(b[0], c[0]) - left, Math.min(c[1], d[1]) - top];
  }
  return {
    ...input,
    crop: isQuadCrop(input.crop) ? { kind: 'quad', points: bounded } : rectangle,
  };
}
