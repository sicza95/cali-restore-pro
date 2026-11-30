import { masterId } from './constants';
import type { Layer, LayerMove } from './types';

export function layerNeighbor(rows: readonly Layer[], id: number, delta: number) {
  const row = rows.find((item) => item.id === id);
  if (!row || id === masterId) return;
  const siblings = rows.filter((item) => item.parent === row.parent);
  const target = siblings[siblings.indexOf(row) + delta];
  if (target?.id !== masterId) return target;
}

function includesAncestor(rows: readonly Layer[], start: number, ancestor: number) {
  for (let id = start; id; id = rows.find((row) => row.id === id)?.parent ?? 0) {
    if (id === ancestor) return true;
  }
  return false;
}

export function layerParentChoices(rows: readonly Layer[], id: number) {
  if (id === masterId || !rows.some((row) => row.id === id)) return [];
  return rows.filter((row) => row.kind === 'folder' && !includesAncestor(rows, row.id, id));
}

export function moveLayer(
  rows: readonly Layer[],
  id: number,
  move: LayerMove,
): Layer[] | undefined {
  const row = rows.find((item) => item.id === id);
  if (!row || id === masterId) return;
  const targetId = move.placement === 'out' ? row.parent : move.target;
  const target = rows.find((item) => item.id === targetId);
  if (!target || target.id === masterId || target === row) return;

  const inside = move.placement === 'inside';
  const parent = inside ? target.id : target.parent;
  if (inside && (target.kind !== 'folder' || parent === row.parent)) return;
  if (includesAncestor(rows, parent, id)) return;

  const after = move.placement !== 'before';
  if (row.parent === parent) {
    // Reorder in the existing sibling slots, preserving the order of other branches.
    const siblings = rows.filter((item) => item.parent === parent && item.id !== masterId);
    const order = siblings.filter((item) => item !== row);
    order.splice(order.indexOf(target) + Number(after), 0, row);
    if (order.every((item, index) => item === siblings[index])) return;
    let index = 0;
    return rows.map((item) =>
      item.parent === parent && item.id !== masterId ? order[index++]! : item,
    );
  }

  const ancestors = new Set<number>();
  for (let id = parent; id; id = rows.find((item) => item.id === id)?.parent ?? 0)
    ancestors.add(id);
  const next = rows
    .filter((item) => item !== row)
    .map((item) => (ancestors.has(item.id) && !item.expanded ? { ...item, expanded: true } : item));
  const anchor = inside
    ? (next.filter((item) => item.parent === parent).at(-1)?.id ?? parent)
    : target.id;
  next.splice(next.findIndex((item) => item.id === anchor) + Number(after), 0, { ...row, parent });
  return next;
}
