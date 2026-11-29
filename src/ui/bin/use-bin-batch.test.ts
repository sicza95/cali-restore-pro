import { createRoot } from 'solid-js';
import { expect, it } from 'vitest';
import type { BatchGroup, BatchPlan } from '../../platform/projects/bin/batch';
import { preflightBinBatch } from './bin-batch';
import { useBinBatch } from './use-bin-batch';
import type { BinRow } from './utils';

const group = (projectId: string, deletionId: string) =>
  ({
    projectId,
    operationId: crypto.randomUUID(),
    targets: [],
    selected: [],
    effects: [{ deletionId, version: 1 }],
  }) as unknown as BatchGroup;

it.each([false, true])(
  'keeps the project as a dependency unless selected (%s)',
  async (explicit) => {
    const row = (kind: 'project' | 'surface'): BinRow => ({
      name: kind,
      state: 'recoverable',
      days: 1,
      hostedProject: kind === 'project' ? true : undefined,
      entry: {
        entity: { kind, projectId: 'project' },
        deletionId: kind,
        scope: 'hosted',
        version: 1,
        state: 'retained',
        deletedAt: 0,
        recoverUntil: 100,
        pending: null,
      },
    });
    const project = row('project');
    const surface = row('surface');
    const { groups, blocked } = await preflightBinBatch(
      'restore',
      explicit ? [project, surface] : [surface],
      [project, surface],
      async () => [],
    );
    expect(blocked).toEqual([]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.targets.map(({ deletionId }) => deletionId)).toEqual(['project', 'surface']);
    expect(groups[0]!.selected.map(({ deletionId }) => deletionId)).toEqual(
      explicit ? ['project', 'surface'] : ['surface'],
    );
  },
);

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
