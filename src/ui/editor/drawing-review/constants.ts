import type { BrushOptions, Layer, LayerKind } from './types';

export const control = (key: string) => 'surface.draw.' + key;
export const pointLimit = 512;
export const masterId = 1;
export const brushDefaults: BrushOptions = {
  width: 2,
  pressure: false,
  stabilize: false,
  strength: 35,
  outline: true,
  finger: false,
};
export const emptySketch = { points: [], closed: false, index: 0 };

export function newLayer(id: number, kind: LayerKind, parent = 0): Layer {
  return {
    id,
    kind,
    name: '',
    parent,
    visible: true,
    locked: false,
    expanded: true,
    opacity: 55,
    color: kind === 'phase' ? '#ffc875' : '#64dae9',
    fill: 'solid',
    outline: true,
    marks: [],
  };
}
