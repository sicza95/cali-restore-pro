import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js';
import { samePreparation } from '../../../platform/projects/planar-preparation';
import { sameSource } from '../../../platform/projects/planar-state';
import type { PhotoPreparation } from '../../../platform/projects/planar-types';
import type { BrushStroke } from '../drawing-review/brush-samples';
import { control } from '../drawing-review/constants';
import { drawingCopy } from '../drawing-review/copy';
import type { Point } from '../drawing-review/types';
import { fitCamera, prepareFrame, refitCamera } from './camera';
import type { Camera } from './camera';
import { paintImage } from './paint-image';
import { committedMasks, paintMasks, visibleMaskLayers } from './paint-masks';
import { beginFrame, cropPath } from './paint-path';
import { paintTransient, pendingFootprints, projectDrafts } from './paint-transient';
import { createSurfacePointer } from './surface-pointer';
import type { SurfaceCanvasProps } from './types';
import { createCanvasViewport } from './viewport';
import './styles.css';

function sameFrame(a?: PhotoPreparation, b?: PhotoPreparation) {
  return (
    a === b || (!!a && !!b && sameSource(a.source, b.source) && samePreparation(a.input, b.input))
  );
}

function paintNextFrame(paint: FrameRequestCallback) {
  const id = requestAnimationFrame(paint);
  onCleanup(() => cancelAnimationFrame(id));
}

export function SurfaceCanvas(props: SurfaceCanvasProps) {
  let root!: HTMLDivElement;
  let render!: HTMLCanvasElement;
  let ui!: HTMLCanvasElement;
  const resolution = createCanvasViewport(() => root);
  const frame = createMemo(() => props.state?.frame, undefined, { equals: sameFrame });
  const prepared = createMemo(() => {
    const photo = frame();
    return photo && prepareFrame(photo);
  });
  const fit = createMemo(() => {
    const photo = prepared();
    const { width, height, dpr } = resolution();
    return photo && fitCamera(photo, width, height, props.insets, dpr);
  });
  const [camera, show] = createSignal<Camera>();
  const zoomPercent = createMemo(() => (camera()?.zoom ?? 1) * 100);
  const [stroke, preview] = createSignal<BrushStroke>();
  const [cursor, setCursor] = createSignal<Point>();
  const source = () => frame()?.source;
  const ready = () => !!props.image && !!frame();
  const drawingMode = () => props.canDraw !== false && props.tools.brushing();
  const canDraw = () => ready() && drawingMode() && !props.model.blocked();
  const layers = createMemo(() => visibleMaskLayers(props.model.layers()));
  const masks = createMemo(() => {
    const state = props.state;
    return state ? committedMasks(state, layers()) : [];
  });
  const pending = createMemo(() => {
    const photo = source();
    return photo ? pendingFootprints(photo, layers(), props.model.drafts()) : [];
  });
  const draftPaths = createMemo(() => {
    const view = camera();
    return view ? projectDrafts(view, pending()) : [];
  });

  createEffect(
    on(fit, (next) => {
      show((previous) => (next && previous ? refitCamera(next, previous) : next));
    }),
  );
  createEffect(on(zoomPercent, (percent) => props.onZoom?.(percent)));

  onMount(() => {
    const input = createSurfacePointer({
      canvas: ui,
      model: () => props.model,
      tools: () => props.tools,
      camera,
      source,
      drawingMode,
      canDraw,
      ready,
      show,
      fit: () => show(fit()),
      preview,
      cursor: setCursor,
    });
    const events = {
      pointerdown: input.down,
      pointermove: input.move,
      pointerup: input.up,
      pointercancel: input.interrupted,
      lostpointercapture: input.interrupted,
      pointerleave: input.leave,
      keydown: input.key,
    };
    for (const type in events)
      ui.addEventListener(type, events[type as keyof typeof events] as EventListener);
    onCleanup(() => {
      for (const type in events)
        ui.removeEventListener(type, events[type as keyof typeof events] as EventListener);
      input.dispose();
    });
    createEffect(
      on(
        [
          fit,
          () => props.image,
          () => props.model,
          () => props.model.selected(),
          () => props.tools.tool(),
          () => props.canDraw,
        ],
        input.cancel,
      ),
    );
    createEffect(
      on([() => props.zoomRequest, () => !!fit()], ([request, hasCamera]) => {
        if (request && hasCamera) input.zoom(request.action);
      }),
    );
  });

  createEffect(() => {
    const size = resolution();
    const view = camera();
    const photo = source();
    const image = props.image;
    const committed = masks();
    paintNextFrame(() => {
      const context = beginFrame(render, size);
      if (!context || !view || !photo || !image) return;
      context.save();
      context.clip(cropPath(view));
      paintImage(context, image, photo, view);
      paintMasks(context, view, committed);
      context.restore();
    });
  });

  createEffect(() => {
    const size = resolution();
    const view = camera();
    const photo = source();
    const available = ready();
    const drafts = draftPaths();
    const erase = props.tools.tool() === 'eraser';
    const live = stroke();
    const at = cursor();
    const brush = props.tools.brush();
    const active = canDraw();
    paintNextFrame(() => {
      const context = beginFrame(ui, size);
      if (!context || !view || !photo || !available) return;
      paintTransient(
        context,
        view,
        photo,
        drafts,
        active && live ? { stroke: live, erase } : undefined,
        active && at && brush.outline
          ? { point: at, width: live?.width ?? brush.width, erase }
          : undefined,
      );
    });
  });

  return (
    <div
      ref={(node) => {
        root = node;
      }}
      class="cr-surface-canvas"
    >
      <canvas
        ref={(node) => {
          render = node;
        }}
        aria-hidden="true"
        width={1}
        height={1}
        class="cr-surface-render"
      />
      <canvas
        ref={(node) => {
          ui = node;
        }}
        width={1}
        height={1}
        class="cr-surface-input"
        classList={{
          'cr-surface-input-brush': canDraw(),
          'cr-surface-input-pan': ready() && props.tools.tool() === 'hand',
        }}
        data-control-id={control('view.canvas')}
        tabIndex={0}
        aria-label={drawingCopy(props.language ?? 'en').reference}
        aria-describedby={props.describedBy}
        aria-keyshortcuts="Plus Equal Minus 0"
      />
    </div>
  );
}
