import { LayersPanel } from './layers/LayersPanel';
import type { LayersPanelProps } from './layers/types';

export function SurfaceLayersPanel(props: LayersPanelProps) {
  return <LayersPanel {...props} />;
}

export { SurfaceHistoryPanel } from './history/SurfaceHistoryPanel';
