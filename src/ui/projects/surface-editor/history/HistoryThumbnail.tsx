import { createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import type { PlanarSurface } from '../../../../platform/projects/planar-types';
import { restoreLayers } from '../../../editor/drawing-review/drawing-document';
import { fitCamera, prepareFrame } from '../../../editor/surface-canvas/camera';
import { paintImage } from '../../../editor/surface-canvas/paint-image';
import {
  committedMasks,
  paintMasks,
  visibleMaskLayers,
} from '../../../editor/surface-canvas/paint-masks';
import { beginFrame, cropPath } from '../../../editor/surface-canvas/paint-path';
import type { SurfaceCanvasImage } from '../../../editor/surface-canvas/types';

export function HistoryThumbnail(props: {
  state: PlanarSurface;
  image?: SurfaceCanvasImage;
  large?: boolean;
}) {
  let canvas!: HTMLCanvasElement;
  const [visible, setVisible] = createSignal(false);
  onMount(() => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    });
    observer.observe(canvas);
    onCleanup(() => observer.disconnect());
  });
  // The canvas backing store is the only thumbnail copy and is released with its row.
  createEffect(() => {
    if (!visible()) return;
    const state = props.state;
    const size = props.large ? 320 : 96;
    const camera = fitCamera(prepareFrame(state.frame), size, (size * 2) / 3);
    const context = beginFrame(canvas, camera);
    if (!context || !props.image) return;
    context.save();
    context.clip(cropPath(camera));
    paintImage(context, props.image, state.source, camera);
    paintMasks(context, camera, committedMasks(state, visibleMaskLayers(restoreLayers(state))));
    context.restore();
  });
  return (
    <canvas
      ref={(element) => (canvas = element)}
      width="96"
      height="64"
      aria-hidden="true"
      class="history-thumbnail"
    />
  );
}
