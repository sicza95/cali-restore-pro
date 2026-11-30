import { createSignal } from 'solid-js';
import { brushDefaults } from '../../drawing-review/constants';
import type { DrawingTools } from '../../drawing-review/createDrawingTools';

export type BrushTool = 'brush' | 'eraser';
export const brushSize = { min: 0.1, max: 20, step: 0.1 } as const;

const clamp = (value: number) =>
  Math.min(brushSize.max, Math.max(brushSize.min, Math.round(value * 10) / 10));

/**
 * Brush/Eraser mode on top of the drawing tools: each tool keeps its own size, and switching
 * tools needs no commit because both add marks to the same draft.
 */
export function createBrushMode(tools: DrawingTools) {
  const [sizes, setSizes] = createSignal<Record<BrushTool, number>>({
    brush: brushDefaults.width,
    eraser: brushDefaults.width * 2,
  });
  const current = (): BrushTool => (tools.tool() === 'eraser' ? 'eraser' : 'brush');
  return {
    current,
    size: () => tools.brush().width,
    select(tool: BrushTool) {
      tools.activate(tool);
      tools.setBrush({ ...tools.brush(), width: sizes()[tool] });
    },
    setSize(value: number) {
      if (!Number.isFinite(value)) return;
      const width = clamp(value);
      setSizes({ ...sizes(), [current()]: width });
      tools.setBrush({ ...tools.brush(), width });
    },
  };
}

export type BrushMode = ReturnType<typeof createBrushMode>;
