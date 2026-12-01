import type { SourceFrame } from '../../../platform/projects/planar-types';
import type { BrushStroke } from '../drawing-review/brush-samples';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import type { Point } from '../drawing-review/types';
import type { Camera } from './camera';

export type Gesture =
  | { kind: 'ink'; id: number; stroke: BrushStroke }
  | { kind: 'pan'; id: number; last: Point }
  | { kind: 'crop'; id: number }
  | { kind: 'measure'; id: number }
  | { kind: 'sketch'; id: number };

export type PointerOptions = {
  canvas: HTMLCanvasElement;
  surface: HTMLDivElement;
  model: () => DrawingReview;
  tools: () => DrawingTools;
  camera: () => Camera | undefined;
  drawCamera: () => Camera | undefined;
  source: () => SourceFrame | undefined;
  drawingMode: () => boolean;
  canDraw: () => boolean;
  ready: () => boolean;
  show: (camera: Camera) => void;
  moveCamera: (camera: Camera, inFrame?: boolean) => void;
  compositeNavigation: () => boolean;
  finishCamera: () => void;
  fit: () => void;
  preview: (stroke?: BrushStroke) => void;
  cursor: (point?: Point) => void;
  crop?: () =>
    | Pick<
        ReturnType<typeof import('./createCropCanvas').createCropCanvas>,
        'grab' | 'move' | 'cancel' | 'finish' | 'navigate' | 'wheel'
      >
    | undefined;
  measure?: () =>
    | Pick<
        ReturnType<typeof import('./createMeasureCanvas').createMeasureCanvas>,
        'grab' | 'move' | 'cancel' | 'finish'
      >
    | undefined;
  sketch?: () =>
    | Pick<
        ReturnType<typeof import('./createSketchCanvas').createSketchCanvas>,
        'grab' | 'move' | 'cancel' | 'finish'
      >
    | undefined;
  /** Steps a draft the canvas does not own, such as a sketch; true when it handled the step. */
  step?: (redo: boolean) => boolean;
};
