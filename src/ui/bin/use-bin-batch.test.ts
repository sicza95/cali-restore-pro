import { createRoot } from 'solid-js';
import { expect, it } from 'vitest';
import type { BatchGroup, BatchPlan } from '../../platform/projects/bin/batch';
import { useBinBatch } from './use-bin-batch';

const group = (projectId: string, deletionId: string) =>
  ({
    projectId,
    operationId: crypto.randomUUID(),
    targets: [],
    effects: [{ deletionId, version: 1 }],
  }) as unknown as BatchGroup;

it('closes a running batch: skips groups not started and keeps the started ones', async () => {
  const groups = [group('a', 'a1'), group('a', 'a2'), group('a', 'a3')];
  const executed: string[] = [];
  let release!: () => void;
  const first = new Promise<void>((resolve) => (release = resolve));
  const succeeded: string[][] = [];
  await createRoot(async (dispose) => {
    const bulk = useBinBatch(
      () => ({
        preflight: async () => ({ groups, blocked: [] }) as unknown as BatchPlan,
        executor: () => async (row) => {
          executed.push(row.effects[0]!.deletionId);
          if (executed.length === 1) await first;
        },
      }),
      (ids) => succeeded.push([...ids]),
    );
    await bulk.open('restore', 'selection', []);
    const running = bulk.run();
    expect(bulk.running()).toBe(true);
    bulk.close();
    expect(bulk.dialog()).toBeUndefined();
    release();
    await running;
    expect(bulk.running()).toBe(false);
    dispose();
  });
  expect(executed).toEqual(['a1']);
  expect(succeeded).toEqual([['a1']]);
});
