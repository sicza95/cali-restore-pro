import { cropRing } from '../../../platform/projects/planar-crop';
import {
  inverse,
  multiply,
  polygonBounds,
  project,
} from '../../../platform/projects/planar-matrix';
import { preparationMatrix } from '../../../platform/projects/planar-preparation';
import type {
  Bounds,
  Matrix,
  PhotoPreparation,
  Point,
  Ring,
} from '../../../platform/projects/planar-types';
import { maxZoom, minZoom } from '../drawing-review/canvas-zoom';
import { clamp } from '../drawing-review/geometry';

export type SurfaceCanvasInsets = { top: number; right: number; bottom: number; left: number };

export type PreparedFrame = {
  preparation: Matrix;
  crop: Ring;
  bounds: Bounds;
};

export type CanvasResolution = {
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  dpr: number;
};

export type Camera = CanvasResolution & {
  frame: PreparedFrame;
  visible: Bounds;
  fitScale: number;
  zoom: number;
  center: Point;
  sourceToCss: Matrix;
  cssToSource: Matrix;
  freePan?: boolean;
};

const emptyInsets: SurfaceCanvasInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const maxPixels = (32 * 1024 ** 2) / (2 * 4); // Two RGBA backing stores.
export const boundsCenter = ([x, y, width, height]: Bounds): Point => [
  x + width / 2,
  y + height / 2,
];

export function prepareFrame(frame: PhotoPreparation): PreparedFrame {
  const preparation = preparationMatrix(frame.source, frame.input);
  const crop = cropRing(frame.input.crop);
  return {
    preparation,
    crop,
    bounds: polygonBounds(crop.map((point) => project(preparation, point))),
  };
}

export function rotateFrame(frame: PreparedFrame, turns: number): PreparedFrame {
  const x = [1, 0, -1, 0][turns]!;
  const y = [0, -1, 0, 1][turns]!;
  const preparation = multiply([x, -y, 0, y, x, 0, 0, 0, 1], frame.preparation);
  return {
    ...frame,
    preparation,
    bounds: polygonBounds(frame.crop.map((point) => project(preparation, point))),
  };
}

export function capDpr(dpr?: number) {
  return dpr && Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, 2) : 1;
}

export function canvasResolution(
  width: number,
  height: number,
  devicePixelRatio?: number,
): CanvasResolution {
  const dpr = Math.min(capDpr(devicePixelRatio), Math.sqrt(maxPixels / (width * height)));
  return {
    width,
    height,
    dpr,
    pixelWidth: Math.max(1, Math.floor(width * dpr)),
    pixelHeight: Math.max(1, Math.floor(height * dpr)),
  };
}

type CameraLayout = Omit<Camera, 'center' | 'zoom' | 'sourceToCss' | 'cssToSource'>;

function position(layout: CameraLayout, zoom: number, center: Point): Camera {
  const [x, y] = boundsCenter(layout.visible);
  const [, , width, height] = layout.frame.bounds;
  // Limit each axis to the extra image extent gained since fit. This preserves the
  // centered fit even on the letterboxed axis and keeps the photo within reach.
  const dx = ((zoom - 1) * layout.fitScale * width) / 2;
  const dy = ((zoom - 1) * layout.fitScale * height) / 2;
  const next: Point = layout.freePan
    ? center
    : [clamp(center[0], x - dx, x + dx), clamp(center[1], y - dy, y + dy)];
  const scale = zoom * layout.fitScale;
  const [u, v] = boundsCenter(layout.frame.bounds);
  const sourceToCss = multiply(
    [scale, 0, next[0] - u * scale, 0, scale, next[1] - v * scale, 0, 0, 1],
    layout.frame.preparation,
  );
  return { ...layout, zoom, center: next, sourceToCss, cssToSource: inverse(sourceToCss) };
}

export function fitCamera(
  frame: PreparedFrame,
  width: number,
  height: number,
  insets = emptyInsets,
  devicePixelRatio?: number,
): Camera {
  const left = clamp(insets.left, 0, width - 1);
  const top = clamp(insets.top, 0, height - 1);
  const visible: Bounds = [
    left,
    top,
    Math.max(1, width - left - Math.max(0, insets.right)),
    Math.max(1, height - top - Math.max(0, insets.bottom)),
  ];
  const layout: CameraLayout = {
    ...canvasResolution(width, height, devicePixelRatio),
    frame,
    visible,
    fitScale: Math.min(visible[2] / frame.bounds[2], visible[3] / frame.bounds[3]),
  };
  return position(layout, minZoom, boundsCenter(visible));
}

/** Keeps the anchor under the pointer until the fit or pan bounds intervene. */
export function zoomAt(camera: Camera, point: Point, factor: number, to = point) {
  const zoom = clamp(camera.zoom * factor, minZoom, maxZoom);
  if (camera.zoom === zoom && to === point) return camera;
  const ratio = zoom / camera.zoom;
  const next = position(camera, zoom, [
    to[0] + (camera.center[0] - point[0]) * ratio,
    to[1] + (camera.center[1] - point[1]) * ratio,
  ]);
  return zoom === camera.zoom &&
    next.center[0] === camera.center[0] &&
    next.center[1] === camera.center[1]
    ? camera
    : next;
}

export function panBy(camera: Camera, [dx, dy]: Point) {
  return zoomAt(camera, camera.center, 1, [camera.center[0] + dx, camera.center[1] + dy]);
}

export function refitCamera(fit: Camera, previous: Camera) {
  if (fit.frame !== previous.frame || previous.zoom === minZoom) return fit;
  const [x, y] = boundsCenter(fit.visible);
  const [u, v] = boundsCenter(previous.visible);
  const ratio = fit.fitScale / previous.fitScale;
  return position(fit, previous.zoom, [
    x + (previous.center[0] - u) * ratio,
    y + (previous.center[1] - v) * ratio,
  ]);
}

export function cssToDevice(camera: CanvasResolution, [x, y]: Point): Point {
  return [(x * camera.pixelWidth) / camera.width, (y * camera.pixelHeight) / camera.height];
}

export function deviceToCss(camera: CanvasResolution, [x, y]: Point): Point {
  return [(x * camera.width) / camera.pixelWidth, (y * camera.height) / camera.pixelHeight];
}
