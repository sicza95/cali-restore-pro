import { describe, expect, it } from 'vitest';
import { restoreMark, storedMark } from '../../ui/editor/drawing-review/drawing-document';
import type { Mark } from '../../ui/editor/drawing-review/types';
import { markFootprint } from './planar-drawing';
import type { DrawingMark } from './planar-drawing';
import type { Mask } from './planar-types';

const source = { id: 'source', width: 200, height: 100, embeddedPreview: false };
const region = [
  [0, 0],
  [200, 0],
  [200, 100],
  [0, 100],
] as const;

const area = (mask: Mask) =>
  mask.reduce(
    (sum, ring) =>
      sum +
      ring.reduce((total, [x, y], i) => {
        const [u, v] = ring[(i + 1) % ring.length]!;
        return total + x * v - u * y;
      }, 0) /
        2,
    0,
  );

const square = (controls?: { out: [number, number]; in: [number, number] }): DrawingMark => ({
  id: 1,
  action: 'path',
  closed: true,
  operation: 'add',
  width: 1,
  region: region.map(([x, y]) => [x, y]),
  points: [
    { at: [50, 20], ...(controls && { out: controls.out }) },
    { at: [150, 20], ...(controls && { in: controls.in }) },
    { at: [150, 80] },
    { at: [50, 80] },
  ],
});

describe('independent path handles', () => {
  it('bulge a segment with cubic controls and leave straight paths unchanged', () => {
    const straight = Math.abs(area(markFootprint(square())));
    const curved = Math.abs(area(markFootprint(square({ out: [80, 0], in: [120, 0] }))));
    expect(straight).toBeCloseTo(100 * 60, 0);
    // The top edge bows up towards y = 0, adding area above it.
    expect(curved).toBeGreaterThan(straight + 400);
  });

  it('round-trip through saved marks, and legacy marks gain no new fields', () => {
    const mark: Mark = {
      id: 3,
      action: 'path',
      closed: true,
      operation: 'add',
      width: 0.65,
      region: region.map(([x, y]) => [x, y]),
      points: [
        { x: 10, y: 10, out: { x: 20, y: 5 } },
        { x: 40, y: 10, in: { x: 30, y: 5 } },
        { x: 40, y: 40, handle: { x: 45, y: 25 } },
      ],
    };
    const restored = restoreMark(storedMark(mark, source), source);
    expect(restored.points[0]!.out).toEqual({ x: 20, y: 5 });
    expect(restored.points[1]!.in).toEqual({ x: 30, y: 5 });
    expect(restored.points[2]!.handle).toEqual({ x: 45, y: 25 });
    const legacy = storedMark({ ...mark, points: [mark.points[2]!] }, source);
    expect(JSON.stringify(legacy)).not.toMatch(/"(in|out)"/);
  });
});
