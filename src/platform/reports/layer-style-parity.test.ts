import { afterEach, expect, it, vi } from 'vitest';
import { restoreLayers } from '../../ui/editor/drawing-review/drawing-document';
import { fitCamera, prepareFrame } from '../../ui/editor/surface-canvas/camera';
import { committedMasks, paintMasks } from '../../ui/editor/surface-canvas/paint-masks';
import { commitDrawing } from '../projects/drawing-state';
import { defaults } from '../projects/patterns';
import type { DrawingLayer } from '../projects/planar-drawing';
import { newPlanarSurface } from '../projects/planar-state';
import { rect } from '../projects/planar-transform';
import { assessmentMap } from './assessment-map';
import { paintMap } from './map-canvas';
import { mapSvg } from './map-svg';

class TestPath {
  constructor(readonly svg = '') {}
  moveTo() {}
  lineTo() {}
  closePath() {}
}

class TestContext {
  globalAlpha = 1;
  lineWidth = 1;
  fillStyle: unknown;
  strokeStyle: unknown;
  calls: unknown[] = [];
  save() {}
  restore() {}
  scale() {}
  translate() {}
  fill() {
    this.calls.push(['fill', this.globalAlpha, this.fillStyle]);
  }
  stroke(path: TestPath) {
    this.calls.push(['stroke', this.globalAlpha, this.strokeStyle, this.lineWidth, path.svg]);
  }
  createPattern(tile: TestTile) {
    return { ...tile.describe(), setTransform() {} };
  }
}

class TestTile {
  ink = new TestContext();
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return this.ink;
  }
  describe() {
    return { width: this.width, height: this.height, calls: this.ink.calls };
  }
}

afterEach(() => vi.unstubAllGlobals());

it('paints the same fill, pattern and outline in the editor and both report formats', () => {
  vi.stubGlobal('Path2D', TestPath);
  vi.stubGlobal('OffscreenCanvas', TestTile);
  vi.stubGlobal(
    'DOMMatrix',
    class {
      scale() {}
    },
  );
  const source = { id: 'photo', width: 100, height: 100, embeddedPreview: false };
  const master: DrawingLayer = {
    id: 1,
    kind: 'master',
    name: '',
    parent: 0,
    visible: true,
    locked: false,
    expanded: true,
    opacity: 50,
    color: defaults.color,
    fill: 'solid',
    outline: false,
    marks: [],
  };
  const layer: DrawingLayer = {
    ...master,
    id: 2,
    kind: 'damage',
    base: [rect([10, 10, 75, 75])],
    style: {
      fill: { opacity: 40 },
      pattern: { visible: true, opacity: 80, type: 'grid', stroke: 3, spacing: 16 },
      outline: { visible: true, opacity: 60, stroke: 4 },
    },
  };
  const state = commitDrawing(newPlanarSurface(source), [master, layer]);
  const map = assessmentMap(state, false);
  const editor = new TestContext();
  paintMasks(
    editor as unknown as CanvasRenderingContext2D,
    fitCamera(prepareFrame(state.frame), 100, 100),
    committedMasks(state, restoreLayers(state)),
  );
  const report = new TestContext();
  paintMap(
    report as unknown as OffscreenCanvasRenderingContext2D,
    map,
    0,
    0,
    map.width,
    map.height,
  );
  const motif = 'M0 8H16M8 0V16';
  const pattern = { width: 64, height: 64, calls: [['stroke', 1, layer.color, 3, motif]] };
  expect(editor.calls).toEqual([
    ['fill', 0.2, layer.color],
    ['fill', 0.4, expect.objectContaining(pattern)],
    ['stroke', 0.3, layer.color, 4, ''],
  ]);
  expect(report.calls.slice(1)).toEqual([
    ['fill', 0.2, layer.color],
    ['fill', 0.4, expect.objectContaining(pattern)],
    ['stroke', 0.3, layer.color, 4, map.paints[0]!.path],
  ]);
  const svg = mapSvg(map, 'report', 0, 0, map.width, map.height);
  expect(svg).toContain(`fill="${layer.color}" opacity="0.2"`);
  expect(svg).toContain('width="16" height="16" patternUnits="userSpaceOnUse"');
  expect(svg).toContain(`d="${motif}" fill="none" stroke="${layer.color}" stroke-width="3"`);
  expect(svg).toContain('fill="url(#report-0)" opacity="0.4"');
  expect(svg).toContain(`stroke="${layer.color}" stroke-width="4" opacity="0.3"`);
});
