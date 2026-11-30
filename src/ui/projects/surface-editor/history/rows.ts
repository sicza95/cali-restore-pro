import { migrateCalibrationInput } from '../../../../platform/projects/planar-calibration';
import type { HistoryEntry } from '../../../../platform/projects/surface-journal';
import type { IconName } from '../../../icon/types';

export function historyRows(past: HistoryEntry[], future: HistoryEntry[]) {
  return [...past, ...future.slice().reverse()].map((entry, index) => ({
    entry,
    number: index + 1,
    undone: index >= past.length,
  }));
}

export function historyAction(entry: HistoryEntry) {
  if (entry.action !== 'appliedScale' || !('photo' in entry)) return entry.action;
  const { before, after } = entry.photo;
  const next = after.calibration && migrateCalibrationInput(after.calibration.input);
  const previous = before.calibration && migrateCalibrationInput(before.calibration.input);
  if (!next || (previous && previous.unit !== next.unit)) return entry.action;
  const changed = (axis: 'x' | 'y') =>
    JSON.stringify(previous?.[axis]) !== JSON.stringify(next[axis]);
  if (changed('x') && !changed('y') && next.x?.method === 'line') return 'widthLine';
  if (changed('y') && !changed('x') && next.y?.method === 'line') return 'heightLine';
  return entry.action;
}

const icons: Partial<Record<HistoryEntry['action'], IconName>> = {
  appliedFrame: 'frame',
  stroke: 'brush',
  erase: 'eraser',
  path: 'pen',
  layerChange: 'layers',
  photoChange: 'photo',
};

export const historyIcon = (entry: HistoryEntry): IconName => icons[entry.action] ?? 'undo';
