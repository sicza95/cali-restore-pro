import type { LocalVault } from '../vault/vault';
import { BinError } from './bin/errors';

/** Prepare removal against the same cloud head as the device copy checked by backup export. */
export async function prepareHostingRemoval(vault: LocalVault, project: string) {
  const queue = vault.revisions();
  if ((await vault.binOutbox().list()).some((row) => row.projectId === project))
    throw new BinError('pending_sync');
  const base = (await queue.checkpoints()).find((row) => row.project === project);
  if (base) {
    const remote = await queue.readRemote(project);
    if (base.epoch !== remote.epoch || base.revision !== (remote.head?.revision ?? 0))
      throw new BinError('stale_revision');
  }
  await vault
    .projectBackups()
    .export(project)
    .catch((cause: unknown) => {
      throw Object.assign(new BinError('incomplete_recovery'), { cause });
    });
  return {
    confirm: true,
    expectedHead: base?.revision ? { epoch: base.epoch, revision: base.revision } : undefined,
  };
}
