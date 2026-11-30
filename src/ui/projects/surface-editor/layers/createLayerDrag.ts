import { createSignal, onCleanup } from 'solid-js';
import { masterId } from '../../../editor/drawing-review/constants';
import type { DrawingReview } from '../../../editor/drawing-review/createDrawingReview';
import { moveLayer } from '../../../editor/drawing-review/moveLayer';
import type { LayerMove } from '../../../editor/drawing-review/types';

type Drop = Exclude<LayerMove, { placement: 'out' }>;
type Gesture = {
  id: number;
  pointerId: number;
  startX: number;
  startY: number;
  handle: HTMLElement;
  panel: HTMLElement;
  touch: boolean;
  active: boolean;
};

const dragSlop = 5;
const longPressSlop = 8;
const longPressDelay = 450;
const folderOpenDelay = 550;

export function createLayerDrag(model: DrawingReview, closeMenu: () => void) {
  const [source, setSource] = createSignal<number>();
  const [drop, setDrop] = createSignal<Drop>();
  const [openFolders, setOpenFolders] = createSignal<readonly number[]>([]);
  let gesture: Gesture | undefined;
  let ignoreClick = false;
  let pressTimer: number | undefined;
  let folderTimer: number | undefined;

  function reset() {
    const current = gesture;
    gesture = undefined;
    if (!current) return;
    window.clearTimeout(pressTimer);
    window.clearTimeout(folderTimer);
    if (current.handle.hasPointerCapture(current.pointerId))
      current.handle.releasePointerCapture(current.pointerId);
    setSource(undefined);
    setDrop(undefined);
    setOpenFolders([]);
  }

  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !gesture) return;
    event.preventDefault();
    event.stopPropagation();
    reset();
  }
  document.addEventListener('keydown', escape, true);
  onCleanup(() => {
    document.removeEventListener('keydown', escape, true);
    reset();
  });

  function hit(current: Gesture, x: number, y: number): Drop | undefined {
    const row = document.elementFromPoint(x, y)?.closest('.surface-layer-row');
    if (!row || !current.panel.contains(row)) return;
    const target = Number(row.parentElement?.dataset.layerId);
    const layers = model.layers();
    const layer = layers.find((item) => item.id === target);
    if (!layer || target === current.id || target === masterId) return;
    const rect = row.getBoundingClientRect();
    const fraction = (y - rect.top) / rect.height;
    // The panel displays layers in reverse drawing order.
    const placement =
      layer.kind === 'folder' && fraction > 0.2 && fraction < 0.8
        ? 'inside'
        : fraction < 0.5
          ? 'after'
          : 'before';
    const candidate = { target, placement } as const;
    if (moveLayer(layers, current.id, candidate)) return candidate;
  }

  function start(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (gesture || event.button !== 0 || !event.isPrimary || model.busy()) return;
    ignoreClick = false;
    if (!(event.target instanceof Element)) return;
    const touch = event.pointerType === 'touch';
    const handle = event.target.closest<HTMLElement>(
      touch ? '.surface-layer-grip, .surface-layer-select' : '.surface-layer-grip',
    );
    const id = Number(handle?.closest('.surface-layer')?.getAttribute('data-layer-id'));
    if (!handle || !id || id === masterId) return;
    handle.setPointerCapture(event.pointerId);
    gesture = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      handle,
      panel: event.currentTarget,
      touch,
      active: false,
    };
    if (touch) {
      const current = gesture;
      pressTimer = window.setTimeout(() => {
        if (gesture === current && !model.busy()) activate(current);
      }, longPressDelay);
    }
  }

  function activate(current: Gesture) {
    current.active = true;
    ignoreClick = true;
    closeMenu();
    setSource(current.id);
  }

  function hover(current: Gesture, destination?: Drop) {
    const previous = drop();
    if (previous?.target === destination?.target && previous?.placement === destination?.placement)
      return;
    setDrop(destination);
    window.clearTimeout(folderTimer);
    if (
      destination?.placement !== 'inside' ||
      openFolders().includes(destination.target) ||
      model.layers().find((row) => row.id === destination.target)?.expanded
    )
      return;
    folderTimer = window.setTimeout(() => {
      if (gesture === current) setOpenFolders((folders) => [...folders, destination.target]);
    }, folderOpenDelay);
  }

  function track(event: PointerEvent) {
    const current = gesture;
    if (!current || event.pointerId !== current.pointerId) return;
    if (!current.active) {
      const distance = Math.hypot(event.clientX - current.startX, event.clientY - current.startY);
      if (current.touch) {
        if (distance >= longPressSlop) reset();
        return;
      }
      if (distance < dragSlop) return;
      activate(current);
    }
    hover(current, hit(current, event.clientX, event.clientY));
  }

  function finish(event: PointerEvent) {
    const current = gesture;
    if (!current || event.pointerId !== current.pointerId) return;
    const destination = current.active && hit(current, event.clientX, event.clientY);
    reset();
    if (destination) void model.move(current.id, destination);
  }

  function cancel(event: PointerEvent) {
    if (gesture?.pointerId === event.pointerId) reset();
  }

  function click(event: MouseEvent) {
    if (!ignoreClick || event.detail === 0) return;
    ignoreClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function touchMove(event: TouchEvent) {
    // Keep native pan available until the long press has actually activated the drag.
    if (gesture?.touch && gesture.active && event.cancelable) event.preventDefault();
  }

  function contextMenu(event: MouseEvent) {
    if (gesture?.touch) event.preventDefault();
  }

  return { source, drop, openFolders, start, track, finish, cancel, click, touchMove, contextMenu };
}
