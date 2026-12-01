import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from 'solid-js';
import { cropRing } from '../../../platform/projects/planar-crop';
import { polygonBounds } from '../../../platform/projects/planar-matrix';
import { samePreparation } from '../../../platform/projects/planar-preparation';
import { photoFrame, sameSource } from '../../../platform/projects/planar-state';
import type { PhotoPreparation } from '../../../platform/projects/planar-types';
import type { BrushStroke } from '../drawing-review/brush-samples';
import { control } from '../drawing-review/constants';
import { drawingCopy } from '../drawing-review/copy';
import type { Point } from '../drawing-review/types';
import { boundsCenter, fitCamera, prepareFrame, refitCamera, rotateFrame } from './camera';
import type { Camera } from './camera';
import { cameraPresentation } from './camera-presentation';
import { alignCropCamera, animateCrop, createCropCanvas } from './createCropCanvas';
import { createMeasureCanvas } from './createMeasureCanvas';
import { createSketchCanvas } from './createSketchCanvas';
import { drawingCamera } from './drawing-camera';
import { MeasureFields } from './MeasureFields';
import { cropPreview } from './crop-geometry';
import { paintCrop } from './paint-crop';
import { paintImage } from './paint-image';
import { measureLines, paintMeasure } from './paint-measure';
import { paintSketch } from './paint-sketch';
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
  let canvasLayer!: HTMLDivElement;
  let render!: HTMLCanvasElement;
  let ui!: HTMLCanvasElement;
  let presentation: ReturnType<typeof cameraPresentation> | undefined;
  const resolution = createCanvasViewport(() => root);
  const frame = createMemo(
    () => {
      const photo = props.photo ?? props.state?.frame;
      if (!photo) return;
      return props.original ? photoFrame(photo.source) : photo;
    },
    undefined,
    { equals: sameFrame },
  );
  const cropInput = () => props.crop?.input;
  const prepared = createMemo(() => {
    const photo = frame();
    const crop = cropInput();
    if (!photo) return;
    if (crop) return cropPreview(photo.source, crop);
    const prepared = prepareFrame(photo);
    return props.viewTurns ? rotateFrame(prepared, props.viewTurns) : prepared;
  });
  const fit = createMemo(() => {
    const photo = prepared();
    const { width, height, dpr } = resolution();
    if (!photo) return;
    const insets = props.insets;
    const crop = !!cropInput();
    const margin = crop ? 26 : 0;
    return {
      ...fitCamera(
        photo,
        width,
        height,
        {
          top: (insets?.top ?? 0) + margin,
          right: (insets?.right ?? 0) + margin,
          bottom: (insets?.bottom ?? 0) + (crop ? 80 : 0),
          left: (insets?.left ?? 0) + margin,
        },
        dpr,
      ),
      freePan: crop,
    };
  });
  const [camera, show] = createSignal<Camera>();
  const zoomPercent = createMemo(() => (camera()?.zoom ?? 1) * 100);
  const [stroke, preview] = createSignal<BrushStroke>();
  const [cursor, setCursor] = createSignal<Point>();
  const source = () => frame()?.source;
  const canonicalSource = () => props.state?.source;
  const editCamera = createMemo(() => {
    const view = camera();
    if (!view || props.original) return;
    if (!props.photo) return view;
    const { toCanonical, region } = props.detailDrawing ?? {};
    if (toCanonical && region) return drawingCamera(view, toCanonical, region);
  });
  const cropCanvas = createCropCanvas({
    input: cropInput,
    source,
    camera,
    show,
    onChange: (input) => props.crop?.edit(input),
  });
  const measureCanvas = createMeasureCanvas({
    camera,
    lines: () => props.measure?.lines ?? [],
    onSelect: (axis) => props.measure?.onSelect(axis),
    onLine: (line, created) => props.measure?.onLine(line, created),
  });
  const sketchCanvas = createSketchCanvas({
    camera: editCamera,
    source: canonicalSource,
    tools: () => props.tools,
    model: () => props.model,
    editMode: () => props.sketch?.editMode ?? 'points',
    record: (sketch) => props.sketch?.record(sketch),
    created: () => props.sketch?.created(),
    editMark: (mark) => props.sketch?.editMark(mark),
  });
  const ready = () => !!props.image && !!frame();
  const drawingMode = () => props.canDraw !== false && props.tools.brushing();
  const canDraw = () => ready() && !!editCamera() && drawingMode() && !props.model.drawBlocked();
  const layers = createMemo(() => visibleMaskLayers(props.model.layers()));
  const masks = createMemo(() => {
    const state = props.state;
    return state ? committedMasks(state, layers()) : [];
  });
  const pending = createMemo(() => {
    const photo = canonicalSource();
    return photo ? pendingFootprints(photo, layers(), props.model.drafts()) : [];
  });
  const draftPaths = createMemo(() => {
    const view = editCamera();
    return view ? projectDrafts(view, pending()) : [];
  });

  createEffect(
    on([fit, cropInput, source], ([next, crop, photo], previous) => {
      const [, lastCrop, lastPhoto] = previous ?? [];
      show((view) => {
        if (!next || !view || !crop || !lastCrop || !photo || photo !== lastPhoto)
          return next && view && next.freePan === view.freePan ? refitCamera(next, view) : next;
        const sameLayout =
          next.width === view.width &&
          next.height === view.height &&
          next.visible.every((value, i) => value === view.visible[i]);
        if (sameLayout && crop !== lastCrop) {
          const ring = cropRing(crop.crop);
          const anchor = boundsCenter(polygonBounds(ring));
          const transformed = !samePreparation({ ...lastCrop, crop: crop.crop }, crop);
          return alignCropCamera(next, view, anchor, transformed ? ring : undefined);
        }
        return next;
      });
    }),
  );
  createEffect(on(zoomPercent, (percent) => props.onZoom?.(percent)));

  onMount(() => {
    const compositeNavigation = () => !cropInput() && !props.measure && !props.sketch;
    presentation = cameraPresentation(() => canvasLayer, camera, show, compositeNavigation);
    const input = createSurfacePointer({
      canvas: ui,
      surface: root,
      model: () => props.model,
      tools: () => props.tools,
      camera: presentation.current,
      drawCamera: editCamera,
      source: canonicalSource,
      drawingMode,
      canDraw,
      ready,
      show,
      moveCamera: presentation.move,
      compositeNavigation,
      finishCamera: presentation.finish,
      fit: () => show(fit()),
      preview,
      cursor: setCursor,
      crop: () => (cropInput() ? cropCanvas : undefined),
      measure: () => (props.measure ? measureCanvas : undefined),
      sketch: () => (props.sketch ? sketchCanvas : undefined),
      step: (redo) => props.sketch?.step(redo) ?? false,
    });
    const key = (event: KeyboardEvent) => {
      const measure = props.measure;
      if (event.target === ui && measure && measureCanvas.key(event, measure.selected)) return;
      input.key(event);
    };
    const events = {
      pointerdown: input.down,
      pointermove: input.move,
      pointerup: input.up,
      pointercancel: input.interrupted,
      lostpointercapture: input.interrupted,
      pointerleave: input.leave,
      keydown: key,
    };
    for (const type in events)
      root.addEventListener(type, events[type as keyof typeof events] as EventListener);
    onCleanup(() => {
      for (const type in events)
        root.removeEventListener(type, events[type as keyof typeof events] as EventListener);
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
        if (request && hasCamera) input.zoom(request);
      }),
    );
  });

  createEffect(() => {
    const size = resolution();
    const view = camera();
    const photo = source();
    const image = props.image;
    const crop = cropInput();
    const overlay = crop ? undefined : editCamera();
    const committed = overlay ? masks() : [];
    paintNextFrame(() => {
      const context = beginFrame(render, size);
      presentation?.present(view);
      if (!context || !view || !photo || !image) return;
      context.save();
      context.clip(cropPath(view));
      paintImage(context, image, photo, view);
      if (overlay) paintMasks(context, overlay, committed);
      context.restore();
    });
  });

  createEffect(
    on(cropInput, (next, previous) => {
      const view = camera();
      if (view && next && previous) animateCrop(render, view, previous, next);
    }),
  );

  createEffect(() => {
    const size = resolution();
    const view = camera();
    const photo = canonicalSource();
    const overlay = editCamera();
    const available = ready();
    const ring = cropCanvas.ring();
    const focused = props.crop?.focused;
    const drafts = ring ? [] : draftPaths();
    const erase = props.tools.tool() === 'eraser';
    const live = stroke();
    const at = cursor();
    const brush = props.tools.brush();
    const active = canDraw();
    const measure = props.measure;
    const lines =
      measure && view
        ? measureLines(view, measure.lines, measure.selected, measureCanvas.preview())
        : [];
    const sketching = props.sketch;
    const sketch = sketching && props.tools.sketch();
    const shaped = sketching && props.tools.previewMark();
    const sketchErase = shaped?.operation === 'subtract';
    paintNextFrame(() => {
      const context = beginFrame(ui, size);
      if (!context || !view || !available) return;
      if (ring) {
        paintCrop(context, view.width, view.height, ring, focused);
        return;
      }
      if (overlay && photo) {
        context.save();
        context.clip(cropPath(view));
        paintTransient(
          context,
          overlay,
          photo,
          drafts,
          active && live ? { stroke: live, erase } : undefined,
          active && at && brush.outline
            ? { point: at, width: live?.width ?? brush.width, erase }
            : undefined,
        );
        context.restore();
      }
      paintMeasure(context, lines);
      if (sketch && overlay && photo)
        paintSketch(context, overlay, photo, sketch, shaped || undefined, {
          erase: sketchErase,
          handles: sketching.editMode === 'handles' || sketching.editMode === 'single',
        });
    });
  });

  return (
    <div
      ref={(node) => {
        root = node;
      }}
      class="cr-surface-canvas"
    >
      <div
        ref={(node) => {
          canvasLayer = node;
        }}
        class="cr-surface-canvas-layer"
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
            'cr-surface-input-pan': ready() && (!!cropInput() || props.tools.tool() === 'hand'),
            'cr-surface-input-measure': ready() && (!!props.measure || !!props.sketch),
          }}
          data-control-id={control('view.canvas')}
          tabIndex={0}
          aria-label={drawingCopy(props.language ?? 'en').reference}
          aria-describedby={props.describedBy}
          aria-keyshortcuts="Plus Equal Minus 0 ArrowLeft ArrowRight ArrowUp ArrowDown"
        />
      </div>
      <Show when={ready() && props.measure}>
        {(measure) => (
          <MeasureFields
            camera={camera()}
            lines={measure().lines}
            hidden={measureCanvas.preview()?.axis}
            field={measure().field}
          />
        )}
      </Show>
    </div>
  );
}
