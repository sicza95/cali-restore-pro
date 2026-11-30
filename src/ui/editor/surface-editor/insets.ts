import { onCleanup, onMount } from 'solid-js';
import { portraitQuery } from './constants';
import type { Insets } from './types';

const railMargin = 12;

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
    rail: HTMLElement;
  },
  report: (insets: Insets) => void,
) {
  let remeasure = () => {};
  onMount(() => {
    const { bar, panel, contextual, bottom, rail } = elements();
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
      // The tool rail floats at the left edge with a margin on each side.
      next.left = rail.hidden ? 0 : rail.offsetWidth + 2 * railMargin;
      if (
        previous?.top === next.top &&
        previous.right === next.right &&
        previous.bottom === next.bottom &&
        previous.left === next.left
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
    observer.observe(rail);
    portrait.addEventListener('change', measure);
    measure();
    remeasure = measure;
    onCleanup(() => {
      observer.disconnect();
      portrait.removeEventListener('change', measure);
    });
  });
  /** Mode and panel changes can move the insets before ResizeObserver reports (issue 175). */
  return () => remeasure();
}
