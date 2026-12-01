import { createMemo, createResource, createSignal, onCleanup, untrack } from 'solid-js';
import { drawingFrame, drawingProjection } from '../../../platform/projects/drawing-region';
import { photoFrame, sameSource } from '../../../platform/projects/planar-state';
import type { PlanarSurface } from '../../../platform/projects/planar-types';
import type { SurfaceZoomRequest } from '../../editor/surface-canvas/types';
import type { SurfaceEditorMode } from '../../editor/surface-editor/types';
import { createWorkingBitmap } from '../createWorkingBitmap';
import type { SurfaceWorkspaceProps } from '../surface-workspace-types';

export function createEditorImage(
  props: SurfaceWorkspaceProps,
  mapping: () => string | undefined,
  state: () => PlanarSurface | undefined,
) {
  const [picked, select] = createSignal<string>();
  const [original, setOriginal] = createSignal(false);
  const [panning, setPanning] = createSignal(false);
  const [turns, setTurns] = createSignal(0);
  const detail = () => props.surface.images.find(({ id }) => id === picked() && id !== mapping());
  const vault = untrack(() => props.vault);
  const project = untrack(() => props.project.id);
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const [manifest] = createResource(
    () => detail()?.id,
    async (id) => {
      const image = await vault
        .files()
        .workingImage({ project, id }, { signal: controller.signal })
        .catch(() => undefined);
      if (image)
        return { id, ...image.manifest.pixels, embeddedPreview: image.manifest.embeddedPreview };
    },
  );
  const source = () => {
    const row = manifest();
    return row?.id === detail()?.id ? row : undefined;
  };
  const frame = createMemo(() => {
    const detail = source();
    if (!detail) return;
    return state()?.details.find((row) => sameSource(row.source, detail)) ?? photoFrame(detail);
  });
  const drawing = createMemo(() => {
    const canonical = state();
    const photo = source();
    if (!canonical) return;
    if (!detail()) return drawingFrame(canonical, canonical.source);
    if (!photo || detail()?.role === 'reference') return;
    const frame = drawingFrame(canonical, photo);
    if (drawingProjection(frame, canonical.source)) return frame;
  });
  const bitmap = createWorkingBitmap(vault, project, () => detail()?.id);
  const rotate = () => setTurns((value) => (value + 1) % 4);
  return {
    detail,
    frame,
    drawing,
    bitmap,
    original,
    turns,
    panning,
    setPanning,
    zoomControl(
      percent: number,
      request: (next: SurfaceZoomRequest) => void,
      mode: SurfaceEditorMode,
    ) {
      const editable = mode !== 'crop' && mode !== 'measure';
      return {
        percent,
        onZoomIn: () => request({ action: 'in' }),
        onZoomOut: () => request({ action: 'out' }),
        onFit: () => request({ action: 'fit' }),
        onValue: (percent: number) => request({ action: 'set', percent }),
        original: editable
          ? { active: original(), toggle: () => setOriginal(!original()) }
          : undefined,
        rotate: editable ? rotate : undefined,
        pan: editable ? { active: panning(), toggle: () => setPanning(!panning()) } : undefined,
      };
    },
    select(id?: string) {
      select(id);
      setOriginal(false);
      setTurns(0);
      setPanning(false);
    },
  };
}
