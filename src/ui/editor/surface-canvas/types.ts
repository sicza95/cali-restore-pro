import type { Language } from '../../../platform/i18n/language';
import type { PlanarSurface, Preparation } from '../../../platform/projects/planar-types';
import type { DrawingReview } from '../drawing-review/createDrawingReview';
import type { DrawingTools } from '../drawing-review/createDrawingTools';
import type { SurfaceCanvasInsets } from './camera';

export type SurfaceCanvasImage = ImageBitmap | HTMLImageElement;

/** Pass a new request object for each toolbar activation, including repeated actions. */
export type SurfaceZoomRequest = { action: 'in' | 'out' | 'fit' };

export type SurfaceCanvasProps = {
  state?: PlanarSurface;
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
  language?: Language;
  describedBy?: string;
};
