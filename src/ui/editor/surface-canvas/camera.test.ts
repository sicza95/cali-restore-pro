import { describe, expect, it, vi } from 'vitest';
import { polygonBounds, project } from '../../../platform/projects/planar-matrix';
import { defaultPreparation } from '../../../platform/projects/planar-preparation';
import type { PhotoPreparation, SourceFrame } from '../../../platform/projects/planar-types';
import {
  capDpr,
  cssToDevice,
  deviceToCss,
  fitCamera,
  panBy,
  prepareFrame,
  refitCamera,
  zoomAt,
} from './camera';
import { alignCropCamera } from './createCropCanvas';
import { cropPreview } from './crop-geometry';
import { createTouchNavigation } from './touch-navigation';

const source: SourceFrame = { id: 'source', width: 1600, height: 1000, embeddedPreview: false };
const frame: PhotoPreparation = { source, input: defaultPreparation(source), revision: 0 };
const quad = prepareFrame({
  ...frame,
  input: {
    ...defaultPreparation(source),
    crop: {
      kind: 'quad',
      points: [
        [120, 70],
        [1420, 130],
        [1490, 870],
        [210, 935],
      ],
    },
    quarterTurns: 1,
    flip: true,
  },
});

describe('surface camera', () => {
  it('keeps the crop centred and visible through a quarter turn', () => {
    const input = defaultPreparation(source);
    const insets = { top: 100, right: 26, bottom: 270, left: 26 };
    const before = fitCamera(cropPreview(source, input), 1194, 834, insets);
    const next = fitCamera(cropPreview(source, { ...input, quarterTurns: 1 }), 1194, 834, insets);
    const after = alignCropCamera(next, before, [800, 500], next.frame.crop);
    const [x, y, width, height] = polygonBounds(
      after.frame.crop.map((point) => project(after.sourceToCss, point)),
    );
    expect(x + width / 2).toBeCloseTo(before.center[0]);
    expect(y + height / 2).toBeCloseTo(before.center[1]);
    expect(y).toBeCloseTo(insets.top);
    expect(y + height).toBeCloseTo(834 - insets.bottom);
  });

  it('round-trips source, CSS and device coordinates through perspective preparation', () => {
    const fit = fitCamera(quad, 834, 1194, { top: 60, right: 0, bottom: 180, left: 0 }, 1.8);
    const camera = panBy(zoomAt(fit, fit.center, 2), [120, -150]);
    const point = [663.5, 719.25] as const;
    const device = cssToDevice(camera, project(camera.sourceToCss, point));
    const [x, y] = project(camera.cssToSource, deviceToCss(camera, device));
    expect(x).toBeCloseTo(point[0], 8);
    expect(y).toBeCloseTo(point[1], 8);
  });

  it('keeps the source pixel anchored under a pointer when zooming', () => {
    const fit = fitCamera(quad, 1194, 834);
    const point = project(fit.sourceToCss, [400, 550]);
    const pinned = project(fit.cssToSource, point);
    const zoomed = zoomAt(fit, point, 1.7);
    const [x, y] = project(zoomed.sourceToCss, pinned);
    expect(Math.hypot(x - point[0], y - point[1])).toBeLessThan(1);
  });

  it('fits and centers the projected crop in the remaining CSS area', () => {
    const camera = fitCamera(quad, 1194, 834, { top: 72, right: 260, bottom: 30, left: 40 }, 2);
    const [x, y, width, height] = polygonBounds(
      quad.crop.map((point) => project(camera.sourceToCss, point)),
    );
    expect(camera.visible).toEqual([40, 72, 894, 732]);
    expect(x + width / 2).toBeCloseTo(487);
    expect(y + height / 2).toBeCloseTo(438);
    expect(Math.max(width / 894, height / 732)).toBeCloseTo(1);
    expect(camera.pixelWidth).toBe(2388);
    expect(camera.pixelHeight).toBe(1668);
  });

  it('limits zoom to fit through 800% and clamps pan to the additional image extent', () => {
    const fit = fitCamera(prepareFrame(frame), 800, 600);
    const zoomed = zoomAt(fit, fit.center, 100);
    expect(zoomed.zoom).toBe(8);
    const panned = panBy(zoomed, [1e5, -1e5]);
    expect(panned.center).toEqual([3200, -1450]);
    expect(zoomAt(panned, [550, 70], 0.01)).toEqual(fit);
  });

  it('flushes both queued touch samples before release and presents their final camera once', () => {
    const fit = fitCamera(prepareFrame(frame), 800, 600);
    const request = vi.fn(() => 23);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);
    try {
      const touches = new Map([
        [1, { x: 300, y: 300 }],
        [2, { x: 500, y: 300 }],
      ]);
      const present = vi.fn();
      const track = vi.fn();
      const navigation = createTouchNavigation({
        touches,
        camera: () => fit,
        local: ({ clientX: x, clientY: y }) => ({ x, y }),
        track,
        present,
      });

      navigation.enqueue({ pointerId: 1, clientX: 200, clientY: 300 });
      navigation.enqueue({ pointerId: 2, clientX: 600, clientY: 300 });
      expect(request).toHaveBeenCalledTimes(1);
      expect(present).not.toHaveBeenCalled();

      navigation.flush();
      touches.delete(2);
      navigation.flush();
      const first = zoomAt(fit, [400, 300], 1.5, [350, 300]);
      const final = zoomAt(first, [350, 300], 4 / 3, [400, 300]);
      expect(cancel).toHaveBeenCalledWith(23);
      expect(track.mock.calls).toEqual([
        [1, { x: 200, y: 300 }],
        [2, { x: 600, y: 300 }],
      ]);
      expect(present.mock.calls).toEqual([[final, false]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves the centered source point across an inset change at the same relative zoom', () => {
    const fit = fitCamera(quad, 1194, 834);
    const before = panBy(zoomAt(fit, fit.center, 2), [30, -25]);
    const after = refitCamera(
      fitCamera(quad, 1194, 834, { top: 50, right: 300, bottom: 0, left: 0 }),
      before,
    );
    const focus = project(before.cssToSource, fit.center);
    const [x, y] = project(after.sourceToCss, focus);
    expect(x).toBeCloseTo(447);
    expect(y).toBeCloseTo(442);
    expect(after.zoom).toBe(2);
  });

  it('caps DPR at 2, falls back to 1 and stays within the combined backing-store budget', () => {
    expect(capDpr(3)).toBe(2);
    expect(capDpr(1.5)).toBe(1.5);
    expect(capDpr()).toBe(1);
    expect(capDpr(Infinity)).toBe(1);
    const fit = fitCamera(quad, 3840, 2160, undefined, 2);
    expect(fit.pixelWidth * fit.pixelHeight * 8).toBeLessThanOrEqual(32 * 1024 ** 2);
  });
});
