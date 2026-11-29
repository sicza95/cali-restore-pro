import type { BinOutboxRow } from '../../vault/bin-outbox';
import type { LocalVault } from '../../vault/vault';
import type { SavedProject } from '../types';
import { checkBatchVersions, type BatchGroup, type BatchItem } from './batch';
import { BinError } from './errors';
import type { HostedBin } from './hosted-bin';
import { finishHostedEntries, hostedRemote } from './hosted-remote';
import { prepareHostedRestore } from './hosted-restore';
import type { BinCommandContext } from './plan-trash';
import { prepareRestore, requireUnsplitRestore } from './restore-prep';
import type { BinEntry } from './types';

export function binBatchCommands(deps: {
  vault: LocalVault;
  clock: () => number;
  context: (entry: BinEntry) => BinCommandContext;
  live: (project: string) => Promise<SavedProject | null>;
  hosted: () => HostedBin;
  token: () => string;
  purgeDevice: (group: BatchGroup) => Promise<void>;
  purgeHostedCache: (group: BatchGroup) => Promise<void>;
}) {
  const { vault, live, context, clock } = deps;
  const remote = () => hostedRemote(vault.revisions().signal);

  async function inspectRestore(organisation: string, item: BatchItem, whole?: BatchItem) {
    if (item.route === 'hosted-project') return [];
    if (item.route === 'hosted') {
      const group = await prepareHostedRestore(vault, organisation, item.projectId, item, {
        inspect: context,
        throughProject: !!whole,
      });
      return group?.filter(({ deletionId }) => deletionId !== item.deletionId) ?? [];
    }
    const prep = await prepareRestore(
      vault.bin(),
      await live(item.projectId),
      item.deletionId,
      {},
      context,
      clock(),
      vault,
    );
    checkBatchVersions([item], prep.plan.group);
    if (item.route === 'queued' && prep.plan.group.length > 1) throw new BinError('pending_sync');
    return prep.plan.group.filter(({ deletionId }) => deletionId !== item.deletionId);
  }

  async function restore(
    organisation: string,
    group: BatchGroup,
    remembered: Map<string, BinOutboxRow>,
  ) {
    const { projectId, operationId, targets, effects } = group;
    const whole = targets.find(({ route }) => route === 'hosted-project');
    const children = targets.filter(({ route }) => route !== 'hosted-project');
    const first = children[0] ?? whole!;
    if (!children.length && whole) {
      await finishHostedEntries(remote(), projectId, targets, deps.token(), 'restore', group);
      return;
    }
    if (first.route === 'hosted') {
      const previous = remembered.get(operationId);
      if (previous) return deps.hosted().retryRestore(previous, deps.token());
      await prepareHostedRestore(vault, organisation, projectId, first, {
        targets: children,
        throughProject: !!whole,
      });
    }
    const options = {
      batch: {
        operationId,
        targets: children,
        effects: effects.filter((item) => item !== whole),
        whole,
      },
    };
    const prep = await prepareRestore(
      vault.bin(),
      await live(projectId),
      first.deletionId,
      options,
      context,
      clock(),
      vault,
    );
    if (first.route === 'hosted') {
      await deps
        .hosted()
        .restore(prep, options, deps.token(), (command) => remembered.set(operationId, command));
    } else if (first.route === 'queued') {
      const row = (await vault.binOutbox().list()).find(
        ({ operationId }) => operationId === prep.entry.pending?.operationId,
      );
      if (!row || row.stage === 'dispatched' || row.intent !== 'trash')
        throw new BinError('pending_sync');
      requireUnsplitRestore(prep.plan);
      await vault.bin().finish({ ...prep.change, cancel: row });
    } else {
      if (prep.plan.group.some((entry) => entry.scope !== 'local' || entry.pending))
        throw new BinError('pending_sync');
      await vault.bin().finish(prep.change);
    }
  }

  async function purge(group: BatchGroup) {
    const { projectId, operationId, targets, effects } = group;
    const first = targets[0]!;
    if (first.route === 'device') return deps.purgeDevice(group);
    const whole = first.kind === 'project';
    await finishHostedEntries(remote(), projectId, targets, deps.token(), 'purge', {
      operationId,
      cascade: whole ? effects.filter((item) => item.deletionId !== first.deletionId) : undefined,
    });
    if (whole) await vault.bin().forgetCleanHostedProject(projectId);
    else await deps.purgeHostedCache(group);
  }

  return {
    inspectRestore,
    executor(organisation: string, action: 'restore' | 'purge') {
      const remembered = new Map<string, BinOutboxRow>();
      return (group: BatchGroup) =>
        action === 'restore' ? restore(organisation, group, remembered) : purge(group);
    },
  };
}
