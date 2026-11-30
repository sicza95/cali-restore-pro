import { createSignal, onCleanup } from 'solid-js';
import {
  inverse,
  multiply,
  polygonBounds,
  project,
  shift,
} from '../../../platform/projects/planar-matrix';
import { preparationMatrix } from '../../../platform/projects/planar-preparation';
import type {
  Point,
  Preparation,
  Ring,
  SourceFrame,
} from '../../../platform/projects/planar-types';
import { boundsCenter } from './camera';
import type { Camera } from './camera';
import {
  cropHandles,
  cropUnderFrame,
  hitCropHandle,
  moveCropHandle,
  projectCrop,
} from './crop-geometry';

type Options = {
  input: () => Preparation | undefined;
  source: () => SourceFrame | undefined;
  camera: () => Camera | undefined;
  show: (camera: Camera) => void;
  onChange: (input: Preparation) => boolean | undefined;
};

export function alignCropCamera(
  next: Camera,
  previous: Camera,
  anchor: Point,
  transformCrop?: Ring,
): Camera {
  const screen = project(previous.sourceToCss, anchor);
  const [x, y] = project(next.frame.preparation, anchor);
  let scale = previous.zoom * previous.fitScale;
  let fitScale = previous.fitScale;
  if (transformCrop) {
    const [left, top, width, height] = next.visible;
    const [u, v, w, h] = polygonBounds(
      transformCrop.map((p) => project(next.frame.preparation, p)),
    );
    // Keep the frame centre anchored when a turn or skew needs more room.
    const room = [
      screen[0] - left,
      screen[1] - top,
      left + width - screen[0],
      top + height - screen[1],
    ];
    const radius = [x - u, y - v, u + w - x, v + h - y];
    if (room.some((distance) => distance <= 0)) return next;
    scale = Math.min(scale, ...radius.map((distance, i) => room[i]! / distance));
    fitScale = Math.min(next.fitScale, scale);
  }
  const transform = multiply(
    multiply(shift(...screen), [scale, 0, 0, 0, scale, 0, 0, 0, 1]),
    shift(-x, -y),
  );
  const sourceToCss = multiply(transform, next.frame.preparation);
  return {
    ...next,
    fitScale,
    zoom: scale / fitScale,
    center: project(transform, boundsCenter(next.frame.bounds)),
    sourceToCss,
    cssToSource: inverse(sourceToCss),
  };
}

export function createCropCanvas(options: Options) {
  const { input, camera, source, show } = options;
  const [preview, setPreview] = createSignal<Ring>();
  let active:
    | {
        input: Preparation;
        source: SourceFrame;
        camera: Camera;
        ring: Ring;
        candidate?: Preparation;
        handle?: { index: number; at: Point };
      }
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function valid(photo: SourceFrame, next?: Preparation) {
    if (!next) return false;
    try {
      preparationMatrix(photo, next);
      return true;
    } catch {
      return false;
    }
  }

  function cancel() {
    const view = camera();
    if (active && view?.frame === active.camera.frame && view !== active.camera)
      show(active.camera);
    active = undefined;
    setPreview(undefined);
    clearTimeout(timer);
  }

  function finish() {
    const current = active;
    active = undefined;
    setPreview(undefined);
    clearTimeout(timer);
    if (current?.candidate && !options.onChange(current.candidate)) show(current.camera);
  }

  function begin() {
    const view = camera();
    const initial = input();
    const photo = source();
    if (view && initial && photo)
      active = { input: initial, source: photo, camera: view, ring: projectCrop(view, initial) };
  }

  function grab(position: Point) {
    finish();
    begin();
    if (!active) return false;
    const index = hitCropHandle(active.ring, position);
    if (index === undefined) return false;
    active.handle = { index, at: position };
    return true;
  }

  function move(position: Point) {
    const gesture = active;
    if (!gesture?.handle) return;
    const { handle, camera: view, source: photo, input: start } = gesture;
    const target = cropHandles(gesture.ring)[handle.index]!;
    try {
      const reference = project(view.cssToSource, target);
      const point = project(view.cssToSource, [
        target[0] + position[0] - handle.at[0],
        target[1] + position[1] - handle.at[1],
      ]);
      const next = moveCropHandle(start, photo, handle.index, [
        point[0] - reference[0],
        point[1] - reference[1],
      ]);
      if (!valid(photo, next)) return;
      gesture.candidate = next;
      setPreview(projectCrop(view, next));
    } catch {
      // A handle dragged far outside the image can cross the projective horizon.
    }
  }

  function navigate(view: Camera) {
    if (!active) begin();
    const gesture = active;
    if (!gesture) return;
    try {
      const next = cropUnderFrame(view, gesture.input, gesture.source, gesture.ring);
      if (!valid(gesture.source, next)) return;
      gesture.candidate = next;
      show(view);
      setPreview(gesture.ring);
    } catch {
      // A proposed move may cross the projective horizon outside the image.
    }
  }

  onCleanup(() => clearTimeout(timer));

  return {
    grab,
    move,
    cancel,
    finish,
    navigate,
    wheel(view: Camera) {
      navigate(view);
      clearTimeout(timer);
      timer = setTimeout(finish, 160);
    },
    ring: () => {
      const view = camera();
      const crop = input();
      return preview() ?? (view && crop ? projectCrop(view, crop) : undefined);
    },
  };
}

export function animateCrop(
  render: HTMLCanvasElement,
  view: Camera,
  before: Preparation,
  next: Preparation,
) {
  const flip = before.flip !== next.flip;
  if (!flip && before.quarterTurns === next.quarterTurns) return;
  const [x, y] = boundsCenter(polygonBounds(projectCrop(view, next)));
  render.getAnimations().forEach((animation) => animation.cancel());
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  render.animate(
    reduced
      ? [{ opacity: 0.3 }, { opacity: 1 }]
      : [
          { transformOrigin: `${x}px ${y}px`, transform: flip ? 'scaleX(-1)' : 'rotate(90deg)' },
          { transformOrigin: `${x}px ${y}px`, transform: flip ? 'scaleX(1)' : 'rotate(0deg)' },
        ],
    { duration: reduced ? 100 : 210, easing: 'ease-out' },
  );
}
