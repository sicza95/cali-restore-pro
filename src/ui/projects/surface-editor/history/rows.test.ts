import { describe, expect, it } from 'vitest';
import { defaultScaleLine } from '../../../../platform/projects/planar-calibration';
import { calibrate, newPlanarSurface } from '../../../../platform/projects/planar-state';
import { drawingHistory, photoHistory } from '../../../../platform/projects/surface-journal';
import { historyAction, historyIcon, historyRows } from './rows';

const surface = newPlanarSurface({
  id: 'source',
  width: 600,
  height: 400,
  embeddedPreview: false,
});

describe('surface editor history', () => {
  it('shows each transaction in order, including undone entries in redo order', () => {
    const frame = photoHistory(surface, surface, 'appliedFrame');
    const brush = drawingHistory([], [], undefined, 'stroke');
    const scale = photoHistory(surface, surface, 'appliedScale');
    const future = [scale, brush];
    expect(historyRows([frame], future)).toEqual([
      { entry: frame, number: 1, undone: false },
      { entry: brush, number: 2, undone: true },
      { entry: scale, number: 3, undone: true },
    ]);
    expect(future).toEqual([scale, brush]);
    expect(historyIcon(frame)).toBe('frame');
    expect(historyIcon(brush)).toBe('brush');
  });

  it('labels a changed scale line by axis and keeps general scale changes distinct', () => {
    const x = {
      method: 'line',
      length: 150,
      endpoints: defaultScaleLine(surface.frame, 'x'),
    } as const;
    const y = {
      method: 'line',
      length: 120,
      endpoints: defaultScaleLine(surface.frame, 'y'),
    } as const;
    const width = calibrate(surface, { method: 'axes', unit: 'cm', x });
    const both = calibrate(width, { method: 'axes', unit: 'cm', x, y });
    expect(historyAction(photoHistory(surface, width, 'appliedScale'))).toBe('widthLine');
    expect(historyAction(photoHistory(width, both, 'appliedScale'))).toBe('heightLine');
    expect(historyAction(photoHistory(surface, both, 'appliedScale'))).toBe('appliedScale');
    expect(historyAction(photoHistory(both, width, 'appliedScale'))).toBe('appliedScale');
  });
});
