import type { PatternVersion } from '../../../platform/projects/patterns';
import type { Mask, Ring } from '../../../platform/projects/planar-types';
import type { LayerKind, LayerPurposeFields } from '../../../platform/projects/layer-purpose';
export type { LayerKind } from '../../../platform/projects/layer-purpose';

type At = { x: number; y: number };
/** `handle` bends the segment after the point (legacy, quadratic); `in` and `out` are cubic. */
export type Point = At & { handle?: At; in?: At; out?: At; pressure?: number };
export type Operation = 'add' | 'subtract' | 'replace';
/** `line` is an open stroke with a width, drawn between two points. */
export type Shape = 'rectangle' | 'ellipse' | 'polygon' | 'line';
export type Tool = 'select' | 'hand' | 'brush' | 'eraser' | 'pen' | 'shape' | 'nodes' | 'master';
export type MarkAction = 'stroke' | 'erase' | 'path' | 'shape' | 'points' | 'batch';

export type Mark = {
  id: number;
  action: Exclude<MarkAction, 'points' | 'batch'>;
  points: Point[];
  closed: boolean;
  operation: Operation;
  width: number;
  region?: Ring;
  /** Boundary tolerance in source pixels; set when a mark is accepted (issue 122). */
  tolerance?: number;
};

export type Layer = LayerPurposeFields & {
  id: number;
  kind: LayerKind;
  name: string;
  parent: number;
  visible: boolean;
  applies?: boolean;
  locked: boolean;
  expanded: boolean;
  opacity: number;
  color: string;
  fill: 'solid' | 'hatch' | 'none';
  outline: boolean;
  pattern?: PatternVersion;
  marks: Mark[];
  base?: Mask;
  key?: string;
};

export type LayerMove =
  { placement: 'before' | 'after' | 'inside'; target: number } | { placement: 'out' };

export type Draft = { pending: Mark[]; undone: Mark[] };
export type BrushOptions = {
  width: number;
  pressure: boolean;
  stabilize: boolean;
  strength: number;
  outline: boolean;
  finger: boolean;
};

export type Sketch = { points: Point[]; closed: boolean; index: number; mark?: Mark };
