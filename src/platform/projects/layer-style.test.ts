import { describe, expect, it } from 'vitest';
import { assertDrawing, commitDrawing } from './drawing-state';
import { layerPaint, layerStyle } from './layer-style';
import { defaults } from './patterns';
import type { DrawingLayer } from './planar-drawing';
import { newPlanarSurface } from './planar-state';
import {
  drawingHistory,
  emptyJournal,
  journalHead,
  openJournal,
  recordHistory,
} from './surface-journal';

const layer: DrawingLayer = {
  id: 1,
  kind: 'master',
  parent: 0,
  name: '',
  visible: true,
  locked: false,
  expanded: true,
  opacity: 50,
  color: defaults.color,
  fill: 'solid',
  outline: true,
  marks: [],
};

describe('layer styles', () => {
  it('inherits legacy visibility and opacity without altering the layer', () => {
    expect(layerPaint(layer)).toMatchObject({
      fill: 0.5,
      pattern: { opacity: 0 },
      outline: { opacity: 0.5, stroke: 1 },
    });
    expect(layerPaint({ ...layer, fill: 'hatch' })).toMatchObject({
      fill: 0,
      pattern: { opacity: 0.5, legacy: true, type: 'diagonal', spacing: 8, stroke: 1 },
    });
    expect(layerPaint({ ...layer, fill: 'none', outline: false })).toMatchObject({
      fill: 0,
      pattern: { opacity: 0 },
      outline: { opacity: 0 },
    });
    expect(layer).not.toHaveProperty('style');
  });

  it('combines the overall opacity with independent settings', () => {
    const styled = {
      ...layer,
      style: {
        fill: { opacity: 30 },
        pattern: { visible: true, opacity: 80, type: 'grid' as const, stroke: 3, spacing: 14 },
        outline: { visible: false, opacity: 60, stroke: 4 },
      },
    };
    expect(() => assertDrawing([styled])).not.toThrow();
    expect(layerStyle(styled).outline.opacity).toBe(60);
    expect(layerPaint(styled)).toMatchObject({
      fill: 0.15,
      pattern: { opacity: 0.4, legacy: false, type: 'grid', stroke: 3, spacing: 14 },
      outline: { opacity: 0, stroke: 4 },
    });
  });

  it.each([
    null,
    { fill: { opacity: NaN } },
    { fill: { opacity: 101 } },
    { pattern: { visible: 'yes' } },
    { pattern: { type: 'motif' } },
    { pattern: { spacing: 0 } },
    { outline: { stroke: Infinity } },
    { outline: null },
  ])('rejects invalid saved styles (%j)', (style) => {
    expect(() => assertDrawing([{ ...layer, style } as DrawingLayer])).toThrow(
      'Invalid drawing layer',
    );
  });

  it('keeps the journal head and history when opening layers saved without style fields', async () => {
    const source = { id: 'photo', width: 640, height: 480, embeddedPreview: false };
    const state = commitDrawing(newPlanarSurface(source), [layer]);
    const saved: typeof state = JSON.parse(JSON.stringify(state));
    const history = drawingHistory([{ ...layer, opacity: 40 }], [layer], layer, 'layerChange');
    const journal = { ...recordHistory(emptyJournal(), history), head: await journalHead(saved) };
    assertDrawing(saved.drawing!);
    layerPaint(saved.drawing![0]!);
    expect(JSON.stringify(saved)).toBe(JSON.stringify(state));
    expect(await openJournal(JSON.stringify(journal), saved)).toEqual(journal);
  });
});
