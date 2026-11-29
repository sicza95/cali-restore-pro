import { expect, it, vi } from 'vitest';
import { migrateAssessmentLayers } from '../projects/assessment-layer-migration';
import { commitDrawing } from '../projects/drawing-state';
import type { DrawingLayer } from '../projects/planar-drawing';
import { calibrate, newPlanarSurface } from '../projects/planar-state';
import { rect } from '../projects/planar-transform';
import type { Surface } from '../projects/types';
import { prepareAssessment } from './prepare-assessment';

vi.mock(import('../projects/measure-assessment'), async () => {
  const { measurePlanar } = await import('../projects/planar-measurement');
  return { measureAssessment: async (state, revision) => measurePlanar(state, revision) };
});

it('keeps condition totals and derives the map and legend from the same legacy paints', async () => {
  const source = { id: 'photo', width: 100, height: 100, embeddedPreview: false };
  const base = calibrate(newPlanarSurface(source), {
    method: 'dimensions',
    unit: 'm',
    width: 1,
    height: 1,
  });
  const row = (
    id: number,
    kind: DrawingLayer['kind'],
    name: string,
    left: number,
  ): DrawingLayer => ({
    id,
    kind,
    name,
    parent: kind === 'damage' || kind === 'phase' ? 2 : 0,
    visible: true,
    locked: false,
    expanded: true,
    opacity: 55,
    color: '#aabbcc',
    fill: 'solid',
    outline: false,
    marks: [],
    base: kind === 'folder' ? undefined : [rect([left, 0, 20, 100])],
  });
  const assessment = commitDrawing(base, [
    { ...row(1, 'master', '', 0), base: [rect([0, 0, 75, 100])] },
    row(2, 'folder', 'Survey', 0),
    row(3, 'phase', 'Clean', 15),
    { ...row(4, 'damage', 'Cracks', 30), color: '#a06541' },
    { ...row(5, 'damage', 'Hidden', 40), visible: false },
    row(6, 'phase', 'Outside', 80),
    { ...row(7, 'phase', 'Transparent', 60), opacity: 0 },
    { ...row(8, 'phase', 'No paint', 50), fill: 'none' },
    { ...row(9, 'phase', 'Outline', 0), fill: 'none', outline: true },
  ]);
  const surface: Surface = {
    id: 'surface',
    name: 'Plaster',
    units: null,
    images: [{ id: source.id, role: 'mapping' }],
    assessments: [assessment],
  };
  const content = { map: true, legend: true, table: true, detail: true };
  const prepare = (surface: Surface, map = true) =>
    prepareAssessment(
      surface,
      'current',
      1,
      { language: 'en', content: { ...content, map } },
      new AbortController().signal,
    );
  const report = await prepare(surface);
  expect(report.legend).toEqual([
    { id: '3', name: 'Clean', purpose: 'treatment' },
    { id: '4', name: 'Cracks', purpose: 'condition' },
    { id: '9', name: 'Outline', purpose: 'treatment' },
  ]);
  expect(report.map?.paints.map(({ id, purpose }) => ({ id, purpose }))).toEqual(
    report.legend.map(({ id, purpose }) => ({ id, purpose })),
  );
  expect(report.map?.paints[1]?.color).toBe('#a06541');
  expect(report.unique).toBeCloseTo(0.3);
  expect(report.categories).toEqual([{ name: 'Survey', area: expect.closeTo(0.3) }]);
  const migrated = { ...surface, assessments: [migrateAssessmentLayers(assessment, surface.id)] };
  expect(await prepare(migrated)).toEqual(report);
  expect(await prepare(migrated, false)).toMatchObject({ legend: report.legend });
  expect((await prepare(migrated, false)).map).toBeUndefined();
});
