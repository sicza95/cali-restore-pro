import type { Preparation } from '../../../../platform/projects/planar-types';
import { surfaceEditorControl } from '../constants';

export const cropControl = (key: string) => surfaceEditorControl(`crop.${key}`);

export const cropAdjustments = [
  { key: 'rotation', max: 45, unit: '°', factor: 1 },
  { key: 'skewX', max: 60, unit: '°', factor: 1 },
  { key: 'skewY', max: 60, unit: '°', factor: 1 },
  { key: 'perspectiveX', max: 100, unit: '%', factor: 100 },
  { key: 'perspectiveY', max: 100, unit: '%', factor: 100 },
] as const satisfies readonly {
  key: keyof Preparation;
  max: number;
  unit: string;
  factor: number;
}[];
