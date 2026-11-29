import { binBatchConcurrency, binBatchSize } from './constants';
import { BinError } from './errors';
import type { BinTarget } from './selection';

export type BatchAction = 'restore' | 'purge';
export type BatchScope = 'selection' | 'matching' | 'empty_bin';
export type BatchItem = BinTarget & {
  name: string;
  projectId: string;
  projectName: string;
  kind: 'project' | 'object' | 'surface';
  route: 'device' | 'hosted' | 'hosted-project' | 'queued';
};
export type BatchGroup = {
  operationId: string;
  projectId: string;
  targets: BatchItem[];
  selected: BatchItem[];
  effects: BatchItem[];
};
export type BatchBlocked = { item: BatchItem; error: unknown };
export type BatchPlan = { groups: BatchGroup[]; blocked: BatchBlocked[] };
export type BatchResult = {
  group: BatchGroup;
  status: 'waiting' | 'running' | 'succeeded' | 'failed' | 'skipped';
  error?: unknown;
};
export type BatchExecute = (group: BatchGroup) => Promise<void>;

const kindOrder = { project: 0, object: 1, surface: 2 };
const unique = (items: readonly BatchItem[]) => [
  ...new Map(items.map((item) => [item.deletionId, item])).values(),
];

function restoreGroups(
  targets: BatchItem[],
  explicit: ReadonlySet<string>,
  dependencies: ReadonlyMap<string, readonly BatchItem[]>,
  limit: number,
  add: (targets: BatchItem[]) => void,
) {
  const route = new Map(targets.map((item) => [item.deletionId, item]));
  const scheduled = new Set<string>();
  const splitProject = targets.some(
    (item) => item.kind === 'project' && !explicit.has(item.deletionId),
  );
  let group: BatchItem[] = [];
  for (const item of targets) {
    if (!explicit.has(item.deletionId) || scheduled.has(item.deletionId)) continue;
    const required = unique(dependencies.get(item.deletionId) ?? []).flatMap(({ deletionId }) => {
      const ancestor = route.get(deletionId);
      return ancestor && !scheduled.has(deletionId) ? [ancestor] : [];
    });
    if (group.length && group.length + required.length + 1 > limit) {
      add(group);
      group = [];
      // After a project split, a later surface can need its newly retained object.
      if (splitProject && limit === binBatchSize) limit = Math.floor(limit / 2);
    }
    group.push(...required, item);
    for (const row of [...required, item]) scheduled.add(row.deletionId);
  }
  if (group.length) add(group);
}

/** Dependencies enter the schedule once, ahead of their children. Project purge is one command. */
export function groupBatch(
  action: BatchAction,
  eligible: readonly BatchItem[],
  catalog: readonly BatchItem[],
  dependencies: ReadonlyMap<string, readonly BatchItem[]> = new Map(),
): BatchGroup[] {
  const projects = new Map<string, BatchItem[]>();
  const explicit = new Set(eligible.map(({ deletionId }) => deletionId));
  for (const item of eligible) {
    const rows = projects.get(item.projectId) ?? [];
    rows.push(item, ...(dependencies.get(item.deletionId) ?? []));
    projects.set(item.projectId, rows);
  }
  const groups: BatchGroup[] = [];
  for (const [projectId, rows] of projects) {
    const add = (targets: BatchItem[], effects = targets) =>
      groups.push({
        projectId,
        operationId: crypto.randomUUID(),
        targets,
        selected: targets.filter(({ deletionId }) => explicit.has(deletionId)),
        effects,
      });
    const whole = rows.find((item) => item.kind === 'project');
    const covered = new Set<string>();
    if (action === 'purge' && whole) {
      const effects = catalog.filter(
        (item) =>
          item.projectId === projectId &&
          (whole.route === 'device' || item.route === 'hosted' || item.route === 'hosted-project'),
      );
      add([whole], effects);
      for (const item of effects) covered.add(item.deletionId);
    }
    const routes = new Map<BatchItem['route'], BatchItem[]>();
    const restoreHostedTree =
      action === 'restore' &&
      whole?.route === 'hosted-project' &&
      rows.some((item) => item.route === 'hosted');
    for (const item of unique(rows).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind])) {
      if (covered.has(item.deletionId)) continue;
      const route =
        restoreHostedTree && item.deletionId === whole?.deletionId ? 'hosted' : item.route;
      const targets = routes.get(route) ?? [];
      targets.push(item);
      routes.set(route, targets);
    }
    for (const [route, targets] of routes) {
      const size = route === 'hosted-project' || route === 'queued' ? 1 : binBatchSize;
      if (action === 'restore') {
        restoreGroups(targets, explicit, dependencies, size, add);
        continue;
      }
      for (let start = 0; start < targets.length; start += size)
        add(targets.slice(start, start + size));
    }
  }
  return groups;
}

export function checkBatchVersions(
  expected: readonly BinTarget[],
  current: readonly BinTarget[],
  exact = false,
) {
  const versions = new Map(current.map(({ deletionId, version }) => [deletionId, version]));
  if (
    (exact && expected.length !== versions.size) ||
    expected.some(({ deletionId, version }) => versions.get(deletionId) !== version)
  )
    throw new BinError('stale_revision');
}

/** Run projects concurrently and preserve command order within each project. */
export function createBinBatch(groups: readonly BatchGroup[], execute: BatchExecute) {
  let results: BatchResult[] = groups.map((group) => ({ group, status: 'waiting' }));
  let running = false;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };

  async function run(publish: (results: readonly BatchResult[]) => void, retry = false) {
    if (running) return;
    running = true;
    cancelled = false;
    const projects = new Map<string, number[]>();
    for (const [index, result] of results.entries()) {
      if (retry ? result.status !== 'failed' : result.status !== 'waiting') continue;
      const indices = projects.get(result.group.projectId) ?? [];
      indices.push(index);
      projects.set(result.group.projectId, indices);
    }
    const queue = projects.values();
    const update = (index: number, status: BatchResult['status'], error?: unknown) => {
      results = results.map((row, i) => (i === index ? { group: row.group, status, error } : row));
      publish(results);
    };
    function cancelWaiting() {
      cancel();
      results = results.map((row) =>
        row.status === 'waiting' ? { ...row, status: 'skipped' } : row,
      );
      publish(results);
    }
    cancelRun = cancelWaiting;
    for (const indices of projects.values()) for (const index of indices) update(index, 'waiting');
    try {
      await Promise.all(
        Array.from({ length: binBatchConcurrency }, async () => {
          for (const indices of queue) {
            for (const index of indices) {
              if (cancelled) return;
              update(index, 'running');
              try {
                await execute(results[index]!.group);
                update(index, 'succeeded');
              } catch (error) {
                update(index, 'failed', error);
              }
            }
          }
        }),
      );
    } finally {
      running = false;
      cancelRun = cancel;
    }
  }

  let cancelRun = cancel;
  return { run, cancel: () => cancelRun(), results: () => results };
}
