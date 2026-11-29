import { clipRingToConvex } from '../../../platform/projects/planar-crop';
import { project, rect } from '../../../platform/projects/planar-matrix';
import type { Point, SourceFrame } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';
import { addRing } from './paint-path';
import type { SurfaceCanvasImage } from './types';

type Vertex = { css: Point; source: Point; divisor: number };

function paintTriangle(
  context: CanvasRenderingContext2D,
  image: SurfaceCanvasImage,
  source: SourceFrame,
  a: Vertex,
  b: Vertex,
  c: Vertex,
  overlap: number,
) {
  const [x, y] = a.source;
  const [ax, ay] = a.css;
  const [u, v] = [b.source[0] - x, b.source[1] - y];
  const [s, t] = [c.source[0] - x, c.source[1] - y];
  const det = u * t - v * s;
  if (!det) return;
  const [bx, by] = [b.css[0] - ax, b.css[1] - ay];
  const [cx, cy] = [c.css[0] - ax, c.css[1] - ay];
  const m11 = (bx * t - cx * v) / det;
  const m12 = (by * t - cy * v) / det;
  const m21 = (cx * u - bx * s) / det;
  const m22 = (cy * u - by * s) / det;

  const points = [a.css, b.css, c.css];
  const midX = ax + (bx + cx) / 3;
  const midY = ay + (by + cy) / 3;
  const area = Math.abs(bx * cy - by * cx);
  const longestEdge = Math.max(
    Math.hypot(bx, by),
    Math.hypot(cx, cy),
    Math.hypot(bx - cx, by - cy),
  );
  if (area < 1e-6) return;
  // The centroid is one third of each altitude from its edge. Expand the
  // triangle by about one device pixel to close antialiasing seams.
  const expand = 1 + Math.min((3 * overlap * longestEdge) / area, (3 * overlap) / longestEdge);
  const path = new Path2D();
  addRing(
    path,
    points.map(([px, py]) => [midX + (px - midX) * expand, midY + (py - midY) * expand]),
  );
  context.save();
  context.clip(path);
  context.transform(m11, m12, m21, m22, ax - m11 * x - m21 * y, ay - m12 * x - m22 * y);
  context.drawImage(image, 0, 0, source.width, source.height);
  context.restore();
}

/**
 * For projective preparation, tessellate the visible part of the projected crop.
 * Each triangle samples the decoded photo through a local affine transform.
 * Splitting in CSS space keeps work proportional to the viewport even at 800%.
 * The crop clip is exact, and neither path needs an intermediate bitmap.
 */
export function paintImage(
  context: CanvasRenderingContext2D,
  image: SurfaceCanvasImage,
  source: SourceFrame,
  camera: Camera,
) {
  const [a, b, c, d, e, f, g, h, i] = camera.sourceToCss;
  context.save();
  if (!g && !h) {
    context.setTransform(
      (a * camera.pixelWidth) / (i * camera.width),
      (d * camera.pixelHeight) / (i * camera.height),
      (b * camera.pixelWidth) / (i * camera.width),
      (e * camera.pixelHeight) / (i * camera.height),
      (c * camera.pixelWidth) / (i * camera.width),
      (f * camera.pixelHeight) / (i * camera.height),
    );
    context.drawImage(image, 0, 0, source.width, source.height);
  } else {
    const projected = camera.frame.crop.map((point) => project(camera.sourceToCss, point));
    const visible = clipRingToConvex(projected, rect([0, 0, camera.width, camera.height]));
    function vertex(css: Point): Vertex {
      const source = project(camera.cssToSource, css);
      return { css, source, divisor: Math.abs(g * source[0] + h * source[1] + i) };
    }
    const edgeError = (a: Vertex, b: Vertex) =>
      Math.abs(a.divisor - b.divisor) * Math.hypot(a.css[0] - b.css[0], a.css[1] - b.css[1]);
    const midpoint = (a: Vertex, b: Vertex) =>
      vertex([(a.css[0] + b.css[0]) / 2, (a.css[1] + b.css[1]) / 2]);
    function draw(a: Vertex, b: Vertex, c: Vertex, depth: number) {
      // Bound projective vs affine interpolation error using the homogeneous
      // divisor variation across each edge and the minimum divisor in the face.
      const error =
        Math.max(edgeError(a, b), edgeError(b, c), edgeError(c, a)) /
        (3 * Math.min(a.divisor, b.divisor, c.divisor));
      if (error * camera.dpr <= 0.75 || depth === 5) {
        paintTriangle(context, image, source, a, b, c, 0.75 / camera.dpr);
        return;
      }
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      draw(a, ab, ca, depth + 1);
      draw(ab, b, bc, depth + 1);
      draw(ca, bc, c, depth + 1);
      draw(ab, bc, ca, depth + 1);
    }
    const vertices = visible.map(vertex);
    for (let j = 1; j + 1 < vertices.length; j++)
      draw(vertices[0]!, vertices[j]!, vertices[j + 1]!, 0);
  }
  context.restore();
}
