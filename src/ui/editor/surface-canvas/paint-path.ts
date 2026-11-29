import { clipRingToConvex } from '../../../platform/projects/planar-crop';
import { project } from '../../../platform/projects/planar-matrix';
import type { Mask, Ring } from '../../../platform/projects/planar-types';
import type { Camera, CanvasResolution } from './camera';

export function beginFrame(canvas: HTMLCanvasElement, size: CanvasResolution) {
  // Shrink the height first when rotating from portrait to landscape.
  if (canvas.height > size.pixelHeight) canvas.height = size.pixelHeight;
  if (canvas.width !== size.pixelWidth) canvas.width = size.pixelWidth;
  if (canvas.height !== size.pixelHeight) canvas.height = size.pixelHeight;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / size.width, canvas.height / size.height);
  return context;
}

export function addRing(path: Path2D, ring: Ring) {
  if (!ring.length) return;
  path.moveTo(...ring[0]!);
  for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i]!);
  path.closePath();
}

export function cropPath(camera: Camera) {
  const path = new Path2D();
  addRing(
    path,
    camera.frame.crop.map((point) => project(camera.sourceToCss, point)),
  );
  return path;
}

export function maskPath(camera: Camera, mask: Mask) {
  const path = new Path2D();
  const matrix = camera.sourceToCss;
  for (const ring of mask) {
    // For perspective, clip before projection to keep out-of-crop masks away from the horizon.
    const visible = matrix[6] || matrix[7] ? clipRingToConvex(ring, camera.frame.crop) : ring;
    addRing(
      path,
      visible.map((point) => project(matrix, point)),
    );
  }
  return path;
}
