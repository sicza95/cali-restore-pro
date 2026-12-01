import { inverse, multiply } from '../../../platform/projects/planar-matrix';
import type { Matrix, Ring } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';

export function drawingCamera(view: Camera, toCanonical: Matrix, region: Ring): Camera {
  const sourceToCss = multiply(view.sourceToCss, inverse(toCanonical));
  return {
    ...view,
    frame: { ...view.frame, crop: region },
    sourceToCss,
    cssToSource: inverse(sourceToCss),
  };
}
