import { onCleanup, onMount } from 'solid-js';
import { portraitQuery } from './constants';
import type { Insets } from './types';

export function editorInsets(
  top: number,
  right: number,
  bottom: number,
  portrait: boolean,
): Insets {
  return { top, right: portrait ? 0 : right, bottom: portrait ? bottom : 0, left: 0 };
}

export function observeEditorInsets(
  elements: () => {
    bar: HTMLElement;
    panel: HTMLElement;
    contextual: HTMLElement;
    bottom: HTMLElement;
  },
  report: (insets: Insets) => void,
) {
  onMount(() => {
    const { bar, panel, contextual, bottom } = elements();
    const portrait = matchMedia(portraitQuery);
    let previous: Insets | undefined;
    const measure = () => {
      const box = panel.getBoundingClientRect();
      const next = editorInsets(
        bar.offsetHeight + contextual.offsetHeight,
        panel.hasAttribute('data-empty-image') ? 0 : box.width,
        panel.hasAttribute('data-empty-image') ? 0 : box.height,
        portrait.matches,
      );
      next.bottom += bottom.offsetHeight;
      if (
        previous?.top === next.top &&
        previous.right === next.right &&
        previous.bottom === next.bottom
      )
        return;
      previous = next;
      report(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(panel);
    observer.observe(contextual);
    observer.observe(bottom);
    portrait.addEventListener('change', measure);
    measure();
    onCleanup(() => {
      observer.disconnect();
      portrait.removeEventListener('change', measure);
    });
  });
}
