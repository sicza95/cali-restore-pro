import { createEffect, createSignal, onCleanup } from 'solid-js';
import type { PlanarResult } from '../../../../platform/projects/planar-measurement';
import type { PlanarSurface } from '../../../../platform/projects/planar-types';

export function createLayerMeasurements(state: () => PlanarSurface | undefined) {
  const [measured, setMeasured] = createSignal<{ state: PlanarSurface; result: PlanarResult }>();
  createEffect(() => {
    const current = state();
    if (!current || current === measured()?.state) return;
    let worker: Worker;
    try {
      worker = new Worker(
        new URL('../../../../platform/projects/planar.worker.ts', import.meta.url),
        {
          type: 'module',
        },
      );
    } catch {
      return;
    }
    onCleanup(() => worker.terminate());
    worker.onmessage = (event: MessageEvent<PlanarResult | null>) => {
      if (event.data) setMeasured({ state: current, result: event.data });
      worker.terminate();
    };
    worker.onerror = () => worker.terminate();
    worker.postMessage({ state: current, revision: 0 });
  });
  return () => {
    const current = measured();
    return current && current.state === state() ? current.result : undefined;
  };
}
