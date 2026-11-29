import { expect, it } from 'vitest';
import { createBinBatch, groupBatch, type BatchItem, type BatchResult } from './batch';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

const item = (projectId: string, id: string, kind: BatchItem['kind'] = 'surface'): BatchItem => ({
  projectId,
  projectName: projectId,
  deletionId: id,
  version: 1,
  kind,
  name: id,
  route: 'device',
});

it('counts a whole-project purge and every affected entry once', () => {
  const project = item('p', 'project', 'project');
  const surface = item('p', 'surface');
  const hidden = item('p', 'hidden');
  const next = item('q', 'next');
  const groups = groupBatch('purge', [surface, project, next], [project, hidden, surface, next]);
  expect(groups.map(({ targets, effects }) => [targets, effects])).toEqual([
    [[project], [project, hidden, surface]],
    [[next], [next]],
  ]);
});

it('orders dependencies first once and caps atomic groups at 100 entries', () => {
  const parent = item('p', 'parent', 'object');
  const children = Array.from({ length: 225 }, (_, i) => item('p', 'child-' + i));
  const required = new Map(children.map((child) => [child.deletionId, [parent]]));
  const groups = groupBatch('restore', children, [parent, ...children], required);
  expect(groups.map(({ targets }) => targets.length)).toEqual([100, 100, 26]);
  expect(groups.flatMap(({ targets }) => targets)).toEqual([parent, ...children]);
  expect(groups.flatMap(({ selected }) => selected)).toEqual(children);
});

it('keeps the first dependent child with its ancestor, even across the command limit', () => {
  const parents = Array.from({ length: 101 }, (_, i) => item('p', 'parent-' + i, 'object'));
  const children = parents.map((parent) => item('p', parent.deletionId + '-child'));
  const required = new Map(children.map((child, index) => [child.deletionId, [parents[index]!]]));
  const groups = groupBatch('restore', children, [...parents, ...children], required);
  expect(groups.map(({ targets }) => targets.length)).toEqual([100, 100, 2]);
  for (const { selected, targets } of groups) {
    expect(targets).toEqual(
      selected.flatMap((child) => [...required.get(child.deletionId)!, child]),
    );
  }
});

it('cancels only waiting groups, retains success, and retries the same operation', async () => {
  const items = ['a', 'b', 'c'].map((id) => item(id, id));
  const started: string[] = [];
  const gate = deferred();
  const ready = deferred();
  let lostResponse = true;
  const groups = groupBatch('restore', items, items);
  const batch = createBinBatch(groups, async ({ operationId, projectId }) => {
    started.push(operationId);
    if (started.length === 2) ready.resolve();
    await gate.promise;
    if (projectId === 'b' && lostResponse) throw new Error('connection dropped');
  });
  let results: readonly BatchResult[] = [];
  const publish = (value: readonly BatchResult[]) => {
    results = value;
  };
  const running = batch.run(publish);
  await ready.promise;
  expect(results.map(({ status }) => status)).toEqual(['running', 'running', 'waiting']);
  batch.cancel();
  gate.resolve();
  await running;
  expect(results.map(({ status }) => status)).toEqual(['succeeded', 'failed', 'skipped']);
  lostResponse = false;
  await batch.run(publish, true);
  expect(started).toEqual([groups[0]!.operationId, groups[1]!.operationId, groups[1]!.operationId]);
  expect(results.map(({ status }) => status)).toEqual(['succeeded', 'succeeded', 'skipped']);
});

it('cancels a 10,000-target batch after its first two committed groups', async () => {
  const start = performance.now();
  const items = Array.from({ length: 10_000 }, (_, index) =>
    item(index < 5_000 ? 'first' : 'second', String(index)),
  );
  const groups = groupBatch('purge', items, items);
  expect(groups).toHaveLength(100);
  expect(groups.every(({ targets }) => targets.length === 100)).toBe(true);
  const started: string[] = [];
  const committed: string[] = [];
  const ready = deferred();
  const gate = deferred();
  const batch = createBinBatch(groups, async ({ operationId }) => {
    started.push(operationId);
    if (started.length === 2) ready.resolve();
    await gate.promise;
    committed.push(operationId);
  });
  let cancelled = false;
  const running = batch.run((results) => {
    if (
      !cancelled &&
      committed.length === 2 &&
      results.some(({ status }) => status === 'succeeded')
    ) {
      cancelled = true;
      batch.cancel();
    }
  });
  await ready.promise;
  expect(batch.results().filter(({ status }) => status === 'running')).toHaveLength(2);
  gate.resolve();
  await running;
  expect(started).toEqual([groups[0]!.operationId, groups[50]!.operationId]);
  expect(new Set(started).size).toBe(2);
  for (const { group, status } of batch.results())
    expect(status).toBe(committed.includes(group.operationId) ? 'succeeded' : 'skipped');
  console.log('Synthetic Bin batch cancellation', {
    targets: items.length,
    elapsedMs: Number((performance.now() - start).toFixed(2)),
    executedRequests: started.length,
    succeededTargets: committed.length * 100,
    skippedTargets: items.length - committed.length * 100,
  });
});
