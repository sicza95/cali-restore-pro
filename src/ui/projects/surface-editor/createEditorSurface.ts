import { createMemo, createResource, createSignal, onCleanup } from 'solid-js';
import { newPlanarSurface } from '../../../platform/projects/planar-state';
import type { createSurfaceWorkspaceData } from '../createSurfaceWorkspaceData';
import type { SurfaceWorkspaceProps } from '../surface-workspace-types';

/**
 * The assessment the editor works on, and whether the browser is online. A newly attached mapping
 * image may not have a saved assessment until its first edit, so one is built from its manifest.
 */
export function createEditorSurface(
  props: SurfaceWorkspaceProps,
  data: Pick<ReturnType<typeof createSurfaceWorkspaceData>, 'reference' | 'assessment'>,
) {
  const [online, setOnline] = createSignal(navigator.onLine);
  const updateOnline = () => setOnline(navigator.onLine);
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  const controller = new AbortController();
  onCleanup(() => {
    controller.abort();
    window.removeEventListener('online', updateOnline);
    window.removeEventListener('offline', updateOnline);
  });

  const [initial] = createResource(
    () => !data.assessment() && data.reference()?.id,
    async (id) => {
      const image = await props.vault
        .files()
        .workingImage({ project: props.project.id, id }, { signal: controller.signal })
        .catch(() => undefined);
      if (image) {
        const { pixels, embeddedPreview } = image.manifest;
        return newPlanarSurface({ id, ...pixels, embeddedPreview });
      }
    },
  );
  const state = createMemo(() => {
    const saved = data.assessment();
    if (saved) return saved;
    const fallback = initial();
    if (fallback?.source.id === data.reference()?.id) return fallback;
  });
  return { state, loading: () => initial.loading, online };
}
