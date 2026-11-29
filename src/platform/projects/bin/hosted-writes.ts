import { BinError } from './errors';
import { binWritesCacheMs } from './constants';
import type { HostedRemote } from './hosted-remote';

const flags = new Map<string, { writes: boolean; until: number }>();

export function rememberBinWrites(organisation: string, writes: boolean | undefined) {
  if (typeof writes === 'boolean')
    flags.set(organisation, { writes, until: Date.now() + binWritesCacheMs });
}

/** Test isolation and session teardown can discard these short-lived, advisory flags. */
export function clearBinWritesCache() {
  flags.clear();
}

export async function checkBinWrites(organisation: string, remote: HostedRemote) {
  const cached = flags.get(organisation);
  if (!cached || cached.until <= Date.now()) {
    // Availability failures still allow the existing local outbox to accept work.
    await remote.catalogPage(organisation).catch(() => undefined);
  }
  const latest = flags.get(organisation);
  if (latest && latest.until > Date.now() && !latest.writes)
    throw new BinError('bin_writes_disabled');
}

export async function refreshBinWrites(organisation: string, remote: HostedRemote) {
  // The refusal is newer than the cached catalog. Keep it even if refresh is unavailable.
  rememberBinWrites(organisation, false);
  await remote.catalogPage(organisation).catch(() => undefined);
}
