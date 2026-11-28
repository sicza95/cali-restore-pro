import { BinError } from '../../platform/projects/bin/errors';
import { planRestore } from '../../platform/projects/bin/plan-restore';
import { decodedEntry } from '../../platform/projects/bin/restore-prep';
import type { BinEntity } from '../../platform/projects/bin/subtree';
import type { BinEntry } from '../../platform/projects/bin/types';
import { validateProject } from '../../platform/projects/projects';
import type { LocalVault } from '../../platform/vault/vault';
import { deviceBinActor } from './utils';

/** Uses the platform's read-only restore planner for a locally available deletion. */
export async function inspectDeviceRestore(
  vault: LocalVault,
  entry: BinEntry,
  entries: readonly BinEntry[],
) {
  const { projectId } = entry.entity;
  const saved = await vault.projects().changed(projectId, 0);
  const project = saved
    ? { ...validateProject(JSON.parse(saved.text), projectId), revision: saved.revision }
    : null;
  const catalog = entries.filter(
    (row) => row.state === 'retained' && row.entity.projectId === projectId,
  );
  const objectId = entry.entity.kind === 'surface' ? entry.entity.objectId : undefined;
  const payloads = new Map<string, BinEntity>();
  for (const row of catalog) {
    const entity = row.entity;
    const ancestor =
      (!project && entity.kind === 'project') ||
      (objectId &&
        entity.kind === 'object' &&
        entity.objectId === objectId &&
        !project?.objects.some(({ id }) => id === objectId));
    if (row.deletionId !== entry.deletionId && !ancestor) continue;
    try {
      payloads.set(row.deletionId, (await decodedEntry(vault.bin(), row.deletionId)).body.captured);
    } catch {
      // The planner checks capabilities before reporting a missing recovery payload.
    }
  }
  const plan = planRestore(
    { project, entry: { ...entry, scope: 'local', pending: null }, catalog, payloads },
    {
      actor: deviceBinActor,
      scope: 'local',
      organisationId: entry.organisationId,
      now: Date.now(),
      operationId: entry.operationId,
      epoch: null,
    },
  );
  if (entry.pending && plan.group.length > 1) throw new BinError('pending_sync');
  return plan.group.slice(0, -1).map(({ deletionId }) => deletionId);
}
