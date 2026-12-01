import type { Camera } from './camera';

/** Present the previous paint until the next exact camera frame is ready. */
export function cameraPresentation(
  layer: () => HTMLElement,
  camera: () => Camera | undefined,
  show: (view: Camera) => void,
  enabled: () => boolean,
) {
  let painted: Camera | undefined;
  let paintedAt = 0;
  let base: Camera | undefined;
  let target: Camera | undefined;
  let request = 0;

  function current() {
    const view = camera();
    return base === view && target ? target : view;
  }

  function transform() {
    request = 0;
    if (!painted || !target || base !== camera()) return;
    const scale = target.zoom / painted.zoom;
    const x = target.center[0] - painted.center[0] * scale;
    const y = target.center[1] - painted.center[1] * scale;
    layer().style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    // At high zoom a pan can expose pixels beyond the last frame. Refresh at a bounded rate.
    const halfWidth = (painted.frame.bounds[2] * painted.fitScale * painted.zoom) / 2;
    const halfHeight = (painted.frame.bounds[3] * painted.fitScale * painted.zoom) / 2;
    const [centerX, centerY] = painted.center;
    const { width, height } = painted;
    const exposed =
      (x > 1 && centerX - halfWidth < 0) ||
      (y > 1 && centerY - halfHeight < 0) ||
      (x + width * scale < width - 1 && centerX + halfWidth > width) ||
      (y + height * scale < height - 1 && centerY + halfHeight > height);
    if (exposed && performance.now() - paintedAt > 180) {
      base = target;
      show(target);
    }
  }

  function move(view: Camera, inFrame = false) {
    const from = camera();
    if (!enabled() || !from || painted?.frame !== view.frame || painted.visible !== view.visible) {
      show(view);
      return;
    }
    if (view === current()) return;
    base = from;
    target = view;
    if (inFrame) {
      if (request) cancelAnimationFrame(request);
      transform();
    } else if (!request) request = requestAnimationFrame(transform);
  }

  function finish() {
    if (request) cancelAnimationFrame(request);
    request = 0;
    const view = current();
    target = undefined;
    base = undefined;
    if (view && view !== camera()) show(view);
    else if (view === painted) layer().style.removeProperty('transform');
  }

  function present(view?: Camera) {
    painted = view;
    paintedAt = performance.now();
    if (target && base === camera() && view !== target) {
      if (request) cancelAnimationFrame(request);
      transform();
    } else {
      layer().style.removeProperty('transform');
    }
  }

  return { current, move, finish, present };
}
