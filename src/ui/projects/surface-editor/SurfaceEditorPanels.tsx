import type { DrawingCopy } from '../../editor/drawing-review/copy';
import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import { DrawingHistory } from '../../editor/drawing-review/DrawingHistory';
import { LayersPanel } from './layers/LayersPanel';
import type { LayersPanelProps } from './layers/types';

type PanelProps = {
  model: DrawingReview;
  copy: DrawingCopy;
  /** False until the surface has an assessment to show. */
  ready: boolean;
};

export function SurfaceLayersPanel(props: LayersPanelProps) {
  return <LayersPanel {...props} />;
}

export function SurfaceHistoryPanel(props: PanelProps) {
  return (
    <fieldset disabled={props.model.busy() || !props.ready} class="drawing-layer-controls">
      <DrawingHistory model={props.model} copy={props.copy} />
    </fieldset>
  );
}
