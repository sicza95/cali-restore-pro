import { describe, expect, it } from 'vitest';
import {
  defaultScaleLine,
  preparedSpan,
  resolveCalibration,
} from '../../../platform/projects/planar-calibration';
import { polygonBounds, project } from '../../../platform/projects/planar-matrix';
import { defaultPreparation } from '../../../platform/projects/planar-preparation';
import type { PhotoPreparation, SourceFrame } from '../../../platform/projects/planar-types';
import { fitCamera, prepareFrame } from './camera';
import {
  dragLine,
  hitLine,
  insideCropOnScreen,
  keepInCrop,
  lineInSource,
  lineOnScreen,
  snapLine,
} from './measure-geometry';

const source: SourceFrame = { id: 'source', width: 1600, height: 1000, embeddedPreview: false };
const frame: PhotoPreparation = { source, input: defaultPreparation(source), revision: 0 };
const turned: PhotoPreparation = {
  ...frame,
  input: { ...defaultPreparation(source), quarterTurns: 1, rotation: 12 },
};
const camera = fitCamera(prepareFrame(frame), 1194, 834);

describe('measure geometry', () => {
  it('snaps a drag to the dominant direction', () => {
    expect(snapLine([100, 100], [300, 140])).toEqual({
      axis: 'x',
      line: [
        [100, 100],
        [300, 100],
      ],
    });
    expect(snapLine([100, 100], [130, 20]).axis).toBe('y');
    expect(snapLine([100, 100], [130, 20], 'x').line[1]).toEqual([130, 100]);
  });

  it('hits endpoints before the body and ignores the space beyond the ends', () => {
    const line = [
      [100, 100],
      [300, 100],
    ] as const;
    expect(hitLine(line, [105, 104])).toBe('start');
    expect(hitLine(line, [296, 96])).toBe('end');
    expect(hitLine(line, [200, 110])).toBe('body');
    expect(hitLine(line, [200, 130])).toBeUndefined();
    expect(hitLine(line, [360, 100])).toBeUndefined();
  });

  it('moves endpoints along the axis and the body freely', () => {
    const line = [
      [100, 100],
      [300, 100],
    ] as const;
    expect(dragLine(line, 'x', 'end', [40, 25])).toEqual([
      [100, 100],
      [340, 100],
    ]);
    expect(dragLine(line, 'x', 'body', [10, 20])).toEqual([
      [110, 120],
      [310, 120],
    ]);
  });

  it('pulls an endpoint back into the crop along the line', () => {
    const [left, top, width] = polygonBounds(
      camera.frame.crop.map((point) => project(camera.sourceToCss, point)),
    );
    const anchor: [number, number] = [left + width / 2, top + 40];
    const outside: [number, number] = [left + width + 500, top + 40];
    const inside = keepInCrop(camera, outside, anchor);
    expect(insideCropOnScreen(camera, inside)).toBe(true);
    expect(inside[1]).toBeCloseTo(anchor[1]);
    expect(inside[0]).toBeGreaterThan(anchor[0]);
  });

  it('round-trips a line between the screen and source pixels', () => {
    const line = lineInSource(camera, 'x', [
      [400, 300],
      [700, 300],
    ]);
    const screen = lineOnScreen(camera, line);
    expect(screen[0][0]).toBeCloseTo(400);
    expect(screen[1][1]).toBeCloseTo(300);
  });
});

describe('default scale lines', () => {
  it('spans the middle half of the prepared crop along each axis', () => {
    for (const photo of [frame, turned]) {
      const { width, height } = preparedSpan(photo);
      const x = resolveCalibration(photo, {
        method: 'axes',
        unit: 'cm',
        x: { method: 'line', length: 50, endpoints: defaultScaleLine(photo, 'x') },
      })!;
      const y = resolveCalibration(photo, {
        method: 'axes',
        unit: 'cm',
        y: { method: 'line', length: 50, endpoints: defaultScaleLine(photo, 'y') },
      })!;
      // Half the span is 50 cm, so the whole span is one metre.
      expect(x.scale[0] * width).toBeCloseTo(1);
      expect(y.scale[1] * height).toBeCloseTo(1);
    }
  });
});
