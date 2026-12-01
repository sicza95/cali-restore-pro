import type { DrawingCopy } from './copy';
import type { Layer } from './types';

export const layerName = (layer: Pick<Layer, 'name' | 'kind'>, copy: DrawingCopy) =>
  layer.name || copy[layer.kind];
