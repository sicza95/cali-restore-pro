import type { JSX } from 'solid-js';
import type { Language } from '../../../platform/i18n/language';
import type {
  CalibrationAxis,
  Matrix,
  PhotoPreparation,
  PlanarSurface,
  Ring,
  Preparation,
} from '../../../platform/projects/planar-types';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import type { Mark, Sketch } from '../drawing-review/types';
import type { SurfaceCanvasInsets } from './camera';
import type { SketchEditMode } from './createSketchCanvas';
import type { MeasureLine } from './measure-geometry';

export type SurfaceCanvasImage = ImageBitmap | HTMLImageElement;

/** Pass a new request object for each toolbar activation, including repeated actions. */
export type SurfaceZoomRequest =
  { action: 'in' | 'out' | 'fit' } | { action: 'set'; percent: number };

export type SurfaceCanvasProps = {
  state?: PlanarSurface;
  photo?: PhotoPreparation;
  detailDrawing?: { toCanonical?: Matrix; region?: Ring };
  original?: boolean;
  viewTurns?: number;
  /** Decoded image of the whole source. Coordinates remain canonical when this is a proxy. */
  image?: SurfaceCanvasImage;
  model: DrawingReview;
  tools: DrawingTools;
  insets?: SurfaceCanvasInsets;
  zoomRequest?: SurfaceZoomRequest;
  /** Relative to fit, which is 100%. */
  onZoom?: (percent: number) => void;
  /** Set false outside the drawing mode to allow navigation without adding marks. */
  canDraw?: boolean;
  crop?: {
    input: Preparation;
    edit: (input: Preparation) => boolean;
    focused?: number;
  };
  /** Measure mode: scale lines in source pixels, drawn and edited on the canvas. */
  measure?: {
    lines: readonly MeasureLine[];
    selected?: CalibrationAxis;
    onSelect: (axis?: CalibrationAxis) => void;
    onLine: (line: MeasureLine, created: boolean) => void;
    /** The inline length field of a line, placed beside it by the canvas. */
    field: (axis: CalibrationAxis) => JSX.Element;
  };
  /** Pen/Shape mode: the drawing tools' sketch is drawn and edited on the canvas. */
  sketch?: {
    editMode: SketchEditMode;
    record: (sketch: Sketch) => void;
    created: () => void;
    editMark: (mark: Mark) => void;
    /** Undo and redo inside the sketch; false when the sketch has nothing to step. */
    step: (redo: boolean) => boolean;
  };
  language?: Language;
  describedBy?: string;
};
