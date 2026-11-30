import { expect, it } from 'vitest';
import { newLayer } from './constants';
import { layerParentChoices, moveLayer } from './moveLayer';
import type { Layer } from './types';

const rows = [
  newLayer(1, 'master'),
  newLayer(2, 'damage'),
  { ...newLayer(3, 'folder'), expanded: false },
  newLayer(4, 'damage', 3),
  newLayer(5, 'phase'),
  newLayer(6, 'folder', 3),
  newLayer(7, 'folder', 6),
];
const order = (items?: Layer[]) => items?.map(({ id }) => id);

it('reorders siblings while preserving other branches and the master slot', () => {
  const moved = moveLayer(rows, 2, { placement: 'after', target: 5 });
  expect(order(moved)).toEqual([1, 3, 5, 4, 2, 6, 7]);
  expect(order(moveLayer(rows, 5, { placement: 'before', target: 2 }))).toEqual([
    1, 5, 2, 4, 3, 6, 7,
  ]);
  expect(moveLayer(rows, 2, { placement: 'before', target: 3 })).toBeUndefined();
  expect(moved?.[0]).toBe(rows[0]);
  expect(rows[1]?.id).toBe(2);
});

it('moves a layer into a folder above its existing children and opens the folder', () => {
  const moved = moveLayer(rows, 2, { placement: 'inside', target: 3 });
  expect(order(moved)).toEqual([1, 3, 4, 5, 6, 2, 7]);
  expect(moved?.find(({ id }) => id === 2)?.parent).toBe(3);
  expect(moved?.find(({ id }) => id === 3)?.expanded).toBe(true);
  expect(rows[2]?.expanded).toBe(false);
  const nested = moveLayer(rows, 2, { placement: 'inside', target: 7 });
  expect(nested?.find(({ id }) => id === 2)?.parent).toBe(7);
  expect(nested?.find(({ id }) => id === 3)?.expanded).toBe(true);
  expect(moveLayer(rows, 2, { placement: 'inside', target: 5 })).toBeUndefined();
  expect(moveLayer(rows, 4, { placement: 'inside', target: 3 })).toBeUndefined();
});

it('moves a layer out one level and places it above its former folder', () => {
  const moved = moveLayer(rows, 7, { placement: 'out' });
  expect(order(moved)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(moved?.at(-1)?.parent).toBe(3);
  expect(moved?.find(({ id }) => id === 3)?.expanded).toBe(true);
  expect(moveLayer(rows, 2, { placement: 'out' })).toBeUndefined();
});

it('rejects moving the master or using it as a destination', () => {
  expect(moveLayer(rows, 1, { placement: 'after', target: 5 })).toBeUndefined();
  expect(moveLayer(rows, 2, { placement: 'before', target: 1 })).toBeUndefined();
  expect(layerParentChoices(rows, 1)).toEqual([]);
});

it('keeps descendants with their folder and prevents cycles', () => {
  const moved = moveLayer(rows, 6, { placement: 'after', target: 5 });
  expect(moved?.find(({ id }) => id === 6)?.parent).toBe(0);
  expect(moved?.find(({ id }) => id === 7)).toBe(rows[6]);
  expect(moveLayer(rows, 3, { placement: 'inside', target: 3 })).toBeUndefined();
  expect(moveLayer(rows, 3, { placement: 'inside', target: 7 })).toBeUndefined();
  expect(moveLayer(rows, 3, { placement: 'before', target: 7 })).toBeUndefined();
  expect(layerParentChoices(rows, 3)).toEqual([]);
});
