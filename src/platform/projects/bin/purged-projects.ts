import type { PurgedProjects } from '../../api';
import { assertID } from '../../vault/file-format';
import type { LocalVault } from '../../vault/vault';

/** The server answers at most this many project IDs per lookup. */
const page = 100;

export type PurgedReconciliation = {
  /** Purged on the server; this device's copy and cached Bin entries are gone. */
  forgotten: ReadonlySet<string>;
  /** Purged on the server, but this device still holds unsent writes, so the copy stays. */
  kept: ReadonlySet<string>;
};

/** Asks which of these project IDs the server permanently deleted. */
export async function readPurgedProjects(ids: readonly string[], signal?: AbortSignal) {
  const unique = [...new Set(ids)];
  unique.forEach(assertID);
  const purged = new Set<string>();
  for (let start = 0; start < unique.length; start += page) {
    const query = unique.slice(start, start + page).join(',');
    const response = await fetch('/api/v1/purged-projects?ids=' + query, {
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error(`Purged projects lookup failed (${response.status})`);
    for (const id of ((await response.json()) as PurgedProjects).purged) purged.add(id);
  }
  return purged;
}

/**
 * Another device may have purged a hosted project this device holds, often hidden as the Bin's
 * copy. A purge removes the server's ownership rows, so the deletion list no longer names it and
 * the copy would come back. Forgets every clean copy the server reports purged, with its cached
 * Bin entries; a copy with unsent writes is kept so that work is not lost unseen.
 */
export async function reconcilePurgedProjects(
  vault: LocalVault,
  signal?: AbortSignal,
): Promise<PurgedReconciliation> {
  const forgotten = new Set<string>();
  const kept = new Set<string>();
  // Only hosted copies carry a sync checkpoint; never-hosted project IDs stay on this device.
  const ids = (await vault.revisions().checkpoints()).map(({ project }) => project);
  if (!ids.length) return { forgotten, kept };
  const purged = await readPurgedProjects(ids, signal);
  if (!purged.size) return { forgotten, kept };
  const unsent = new Set((await vault.revisions().drafts()).map(({ project }) => project));
  for (const id of purged) {
    signal?.throwIfAborted();
    if (unsent.has(id)) {
      kept.add(id);
      continue;
    }
    await vault.bin().forgetHostedProject(id);
    forgotten.add(id);
  }
  return { forgotten, kept };
}
