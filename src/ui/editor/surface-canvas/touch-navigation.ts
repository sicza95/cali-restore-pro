import { distance } from '../drawing-review/drawing-viewport';
import type { Point } from '../drawing-review/types';
import { panBy, zoomAt } from './camera';
import type { Camera } from './camera';

type Move = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>;

export function createTouchNavigation(options: {
  touches: Map<number, Point>;
  camera: () => Camera | undefined;
  local: (move: Move) => Point;
  track: (id: number, position: Point) => void;
  present: (view: Camera, inFrame: boolean) => void;
}) {
  const { touches, local, track, present } = options;
  let pending: Move[] = [];
  let request = 0;

  function move(view: Camera, id: number, position: Point, before: Point) {
    touches.set(id, position);
    track(id, position);
    const ids = touches.keys();
    const first = ids.next().value;
    const second = ids.next().value;
    if (second === undefined) return panBy(view, [position.x - before.x, position.y - before.y]);
    if (id !== first && id !== second) return;
    const other = touches.get(id === first ? second : first!)!;
    const factor = distance(position, other) / Math.max(1, distance(before, other));
    return zoomAt(view, [(before.x + other.x) / 2, (before.y + other.y) / 2], factor, [
      (position.x + other.x) / 2,
      (position.y + other.y) / 2,
    ]);
  }

  function flush(inFrame = false) {
    if (!request) return;
    if (!inFrame) cancelAnimationFrame(request);
    request = 0;
    const moves = pending;
    pending = [];
    const original = options.camera();
    if (!original) return;
    // Keep every sample so anchors and clamping are identical to the exact input path.
    let view = original;
    for (const sample of moves) {
      const before = touches.get(sample.pointerId);
      if (before) view = move(view, sample.pointerId, local(sample), before) ?? view;
    }
    if (view !== original) present(view, inFrame);
  }

  return {
    move,
    enqueue(sample: Move) {
      pending.push(sample);
      if (!request) request = requestAnimationFrame(() => flush(true));
    },
    flush,
    cancel() {
      if (request) cancelAnimationFrame(request);
      request = 0;
      pending = [];
    },
  };
}
