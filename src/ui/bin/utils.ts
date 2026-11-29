import { isBinError } from '../../platform/projects/bin/errors';
import type { HostedCatalogItem } from '../../platform/projects/bin/hosted-catalog';
import { binCapabilities } from '../../platform/projects/bin/policy';
import { canSplit } from '../../platform/projects/bin/restore-splits';
import { availability } from '../../platform/projects/bin/states';
import type {
  BinAvailability,
  BinActor,
  BinCounts,
  BinEntry,
  BinFailureCode,
} from '../../platform/projects/bin/types';
import type { BinCopy } from './bin-copy';

export type BinOrder = 'newest' | 'oldest' | 'deadline' | 'name';
type BinRowEntry = Pick<
  BinEntry,
  | 'deletionId'
  | 'scope'
  | 'state'
  | 'version'
  | 'deletedAt'
  | 'recoverUntil'
  | 'pending'
  | 'restoreFailure'
> & {
  entity: Pick<BinEntry['entity'], 'kind' | 'projectId'> & { objectId?: string };
};
export type BinRow = {
  entry: BinRowEntry;
  counts?: BinCounts;
  name: string;
  path?: string[];
  size?: number;
  localPreview?: boolean;
  metadataMissing?: boolean;
  limitedRecovery?: boolean;
  wholeRestore?: boolean;
  restoreDenied?: BinFailureCode;
  purgeDenied?: BinFailureCode;
  remotePurge?: true;
  remoteRestore?: true;
  /**
   * A whole hosted project: its head stayed on the server behind the deletion gate, so restore
   * and purge go to the server alone. Entries from before the Bin carry no recovery bundle.
   */
  hostedProject?: true;
  state: BinAvailability;
  /** Whole days left, rounded up; zero once expired. */
  days: number;
};

const day = 24 * 60 * 60 * 1000;
export const deviceBinActor: BinActor = {
  accountId: 'device',
  localVaultAccount: 'device',
  projectOwner: false,
  organisationRole: null,
  hostingEntitled: false,
  quotaAvailable: false,
  exportAllowed: false,
  online: true,
};

export function binRows(
  entries: readonly { entry: BinEntry; display: { name: string; path: string[] } }[],
  now: number,
): BinRow[] {
  return entries
    .filter(({ entry }) => entry.state === 'retained')
    .map(({ entry, display }) => ({
      entry,
      counts: entry.counts,
      name: display.name,
      path: display.path,
      localPreview: !!entry.manifest,
      limitedRecovery: entry.coverage.legacy || entry.coverage.missing.length > 0,
      wholeRestore: !canSplit(entry),
      restoreDenied:
        entry.scope === 'local' || entry.pending ? localRestoreReason(entry, now) : undefined,
      state: availability(entry, now),
      days: Math.max(0, Math.ceil((entry.recoverUntil - now) / day)),
    }));
}

/** The server owns accepted events. The vault owns local and pending events. */
export function mergeHostedRows(
  local: readonly BinRow[],
  hosted: readonly HostedCatalogItem[],
  copy: BinCopy,
  now: number,
): BinRow[] {
  const device = new Map(local.map((row) => [row.entry.deletionId, row]));
  const accepted = new Map<string, BinRow>();
  for (const { remote, display } of hosted) {
    if (remote.state !== 'retained' || !remote.capabilities.read.allowed) continue;
    const cached = device.get(remote.deletionId);
    // Keep outbox reconciliation in control while a receipt is still pending locally.
    if (cached?.entry.pending) continue;
    const matching =
      cached?.entry.scope === 'hosted' &&
      cached.entry.version === remote.version &&
      cached.entry.entity.projectId === remote.projectId &&
      cached.entry.entity.kind === remote.entityKind
        ? cached
        : undefined;
    const deletedAt = Date.parse(remote.deletedAt);
    const recoverUntil = Date.parse(remote.recoverUntil);
    if (!Number.isFinite(deletedAt) || !Number.isFinite(recoverUntil)) continue;
    const whole = remote.legacy || remote.entityKind === 'project';
    const reason = (action: 'restore' | 'purge') => {
      const capability = remote.capabilities[action];
      if (!capability.allowed) return capability.reason ?? 'forbidden';
      return undefined;
    };
    accepted.set(remote.deletionId, {
      entry: {
        deletionId: remote.deletionId,
        scope: 'hosted',
        state: remote.state,
        version: remote.version,
        entity: matching?.entry.entity ?? {
          kind: remote.entityKind,
          projectId: remote.projectId,
          objectId: remote.entityKind === 'object' ? remote.entityId : remote.objectId,
        },
        deletedAt,
        recoverUntil,
        pending: null,
        restoreFailure: matching?.entry.restoreFailure,
      },
      counts: matching?.counts,
      name: matching?.name ?? display?.name ?? copy.unnamed[remote.entityKind],
      path: matching?.path ?? display?.path,
      size: remote.manifestSchema || remote.legacy ? remote.logicalBytes : undefined,
      localPreview: matching?.localPreview,
      metadataMissing: !matching && !display,
      limitedRecovery: remote.coverageLegacy || remote.coverageMissing.length > 0,
      wholeRestore: remote.legacy || remote.coverageLegacy,
      restoreDenied: reason('restore'),
      remoteRestore: whole ? undefined : true,
      hostedProject: whole ? true : undefined,
      purgeDenied: reason('purge'),
      remotePurge: whole || !matching ? true : undefined,
      state: now >= recoverUntil ? 'expired' : 'recoverable',
      days: Math.max(0, Math.ceil((recoverUntil - now) / day)),
    });
  }
  return [
    ...local.filter(
      ({ entry }) =>
        entry.scope === 'local' ||
        entry.pending ||
        (entry.restoreFailure && !accepted.has(entry.deletionId)),
    ),
    ...accepted.values(),
  ];
}

function localRestoreReason(entry: BinEntry, now: number) {
  if (restoreAlreadyPending(entry.pending)) return 'pending_sync';
  const capability = binCapabilities(
    { ...entry, scope: 'local', pending: null },
    deviceBinActor,
    now,
  ).restore;
  return capability.allowed ? undefined : capability.reason;
}

export function restoreReason(copy: BinCopy, row: BinRow) {
  if (row.state === 'expired') return copy.failures.expired;
  if (restoreAlreadyPending(row.entry.pending)) return copy.failures.pending_sync;
  return commandReason(copy, row.restoreDenied);
}

const restoreAlreadyPending = (pending: BinEntry['pending']) =>
  !!pending && (pending.intent !== 'trash' || pending.cancelRequested);

export function purgeReason(copy: BinCopy, row: BinRow) {
  return row.entry.pending ? copy.failures.pending_sync : commandReason(copy, row.purgeDenied);
}

/** Find matches name and original path; ordering never drops rows. */
export function visibleRows(
  rows: readonly BinRow[],
  find: string,
  order: BinOrder,
  language: string,
) {
  const query = find.trim().toLocaleLowerCase(language);
  const matched = query
    ? rows.filter((row) =>
        [row.name, ...(row.path ?? [])].some((part) =>
          part.toLocaleLowerCase(language).includes(query),
        ),
      )
    : [...rows];
  const compare: Record<BinOrder, (a: BinRow, b: BinRow) => number> = {
    newest: (a, b) => b.entry.deletedAt - a.entry.deletedAt,
    oldest: (a, b) => a.entry.deletedAt - b.entry.deletedAt,
    deadline: (a, b) => a.entry.recoverUntil - b.entry.recoverUntil,
    name: (a, b) => a.name.localeCompare(b.name, language),
  };
  return matched.sort(
    (a, b) => compare[order](a, b) || a.entry.deletionId.localeCompare(b.entry.deletionId),
  );
}

/** Entries of one organisation; Personal also shows local entries whose organisation is gone. */
export function forOrganisation<T extends { entry: Pick<BinEntry, 'organisationId' | 'scope'> }>(
  rows: readonly T[],
  organisation: string,
  personal: boolean,
  known: ReadonlySet<string>,
) {
  return rows.filter(({ entry }) => {
    const home = entry.organisationId;
    if (personal)
      return (
        home === null || home === organisation || (entry.scope === 'local' && !known.has(home))
      );
    return home === organisation;
  });
}

/** Why a queued hosted change is not moving: sync switched off for its project, or no network. */
export function syncHold(
  row: Pick<BinRow, 'entry'>,
  paused: ReadonlySet<string>,
  online: boolean,
): 'paused' | 'offline' | undefined {
  if (row.entry.pending?.stage !== 'queued') return;
  if (paused.has(row.entry.entity.projectId)) return 'paused';
  if (!online) return 'offline';
}

export function failureText(copy: BinCopy, error: unknown) {
  return isBinError(error) ? copy.failures[error.code] : copy.unknownFailure;
}

export const pathText = (copy: BinCopy, path: readonly string[] | undefined) =>
  path ? (path.length ? path.join(' › ') : copy.topLevel) : copy.pathUnavailable;

export function commandReason(copy: BinCopy, reason: BinRow['restoreDenied']) {
  return reason && copy.failures[reason];
}
