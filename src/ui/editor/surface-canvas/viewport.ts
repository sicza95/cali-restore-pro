import { createSignal, onCleanup, onMount } from 'solid-js';
import { canvasResolution } from './camera';

export function createCanvasViewport(element: () => HTMLElement) {
  const [viewport, setViewport] = createSignal({
    width: 1,
    height: 1,
    dpr: 1,
  });
  onMount(() => {
    const node = element();
    let query: MediaQueryList | undefined;
    function resize() {
      const { width, height } = node.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      setViewport((previous) =>
        previous.width === width && previous.height === height && previous.dpr === dpr
          ? previous
          : { width, height, dpr },
      );
    }
    function watchDpr() {
      query?.removeEventListener('change', watchDpr);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      query.addEventListener('change', watchDpr);
      resize();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    watchDpr();
    onCleanup(() => {
      observer.disconnect();
      query?.removeEventListener('change', watchDpr);
    });
  });
  return () => {
    const { width, height, dpr } = viewport();
    return canvasResolution(Math.max(1, width), Math.max(1, height), dpr);
  };
}
