import {
  checkBatchVersions,
  groupBatch,
  type BatchAction,
  type BatchItem,
  type BatchPlan,
} from '../../platform/projects/bin/batch';
import { BinError } from '../../platform/projects/bin/errors';
import type { localBin } from '../../platform/projects/bin/local-bin';
import type { BinFailureCode } from '../../platform/projects/bin/types';
import type { BinRow } from './utils';

export class DeviceRecoveryBlocksPurge extends Error {}

export type BinBatchCommands = ReturnType<typeof localBin>['batch'];

export function batchItem(row: BinRow): BatchItem {
  const { deletionId, version, scope, pending, entity } = row.entry;
  return {
    deletionId,
    version,
    name: row.name,
    projectId: entity.projectId,
    projectName: row.path?.[0] ?? row.name,
    kind: entity.kind,
    route: pending
      ? 'queued'
      : row.hostedProject
        ? 'hosted-project'
        : scope === 'hosted'
          ? 'hosted'
          : 'device',
  };
}

function reason(action: BatchAction, row: BinRow): BinFailureCode | undefined {
  const pending = row.entry.pending;
  if (
    pending &&
    (action === 'purge' || pending.stage === 'dispatched' || pending.intent !== 'trash')
  )
    return 'pending_sync';
  if (action === 'restore' && row.state === 'expired') return 'expired';
  return action === 'restore' ? row.restoreDenied : row.purgeDenied;
}

export async function preflightBinBatch(
  action: BatchAction,
  frozen: readonly BinRow[] | undefined,
  catalog: readonly BinRow[],
  inspectRestore: (
    item: BatchItem,
    whole?: BatchItem,
  ) => ReturnType<BinBatchCommands['inspectRestore']>,
): Promise<BatchPlan> {
  const indexed = new Map(catalog.map((row) => [row.entry.deletionId, row]));
  const blocked: BatchPlan['blocked'] = [];
  const eligible: BatchItem[] = [];
  const dependencies = new Map<string, BatchItem[]>();
  const selected = (frozen ?? catalog).map(batchItem);
  const candidates = catalog.map(batchItem);
  const selectedById = new Map(selected.map((item) => [item.deletionId, item]));
  for (const item of selected) {
    try {
      const row = indexed.get(item.deletionId);
      if (!row) throw new BinError('not_retained');
      checkBatchVersions([item], [row.entry]);
      const denied = reason(action, row);
      if (denied) throw new BinError(denied);
      if (action === 'purge' && item.kind === 'project') {
        const descendants = candidates.filter((other) => other.projectId === item.projectId);
        if (descendants.some((other) => other.route === 'queued'))
          throw new BinError('pending_sync');
        if (
          item.route === 'hosted-project' &&
          descendants.some((other) => other.route === 'device')
        )
          throw new DeviceRecoveryBlocksPurge();
        checkBatchVersions(
          descendants.flatMap((other) => selectedById.get(other.deletionId) ?? []),
          descendants,
        );
      }
      if (action === 'restore') {
        const whole =
          item.route === 'hosted'
            ? candidates.find(
                (candidate) =>
                  candidate.projectId === item.projectId && candidate.route === 'hosted-project',
              )
            : undefined;
        if (whole) {
          const frozenWhole = selectedById.get(whole.deletionId);
          if (frozenWhole) checkBatchVersions([frozenWhole], [whole]);
          const parent = indexed.get(whole.deletionId)!;
          const blocked = reason('restore', parent);
          if (blocked) throw new BinError(blocked);
        }
        const required = (await inspectRestore(item, whole)).map((entry) => {
          const ancestor = indexed.get(entry.deletionId);
          if (!ancestor || ancestor.entry.version !== entry.version)
            throw new BinError('stale_revision');
          const frozenAncestor = selectedById.get(entry.deletionId);
          if (frozenAncestor) checkBatchVersions([frozenAncestor], [entry]);
          return batchItem(ancestor);
        });
        dependencies.set(item.deletionId, whole ? [whole, ...required] : required);
      }
      eligible.push(item);
    } catch (error) {
      blocked.push({ item, error });
    }
  }
  const groups = groupBatch(action, eligible, candidates, dependencies);
  const covered = new Set(groups.flatMap((group) => group.effects.map((item) => item.deletionId)));
  return { groups, blocked: blocked.filter(({ item }) => !covered.has(item.deletionId)) };
}
