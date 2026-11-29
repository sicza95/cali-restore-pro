import type { BinCatalog, BinDetail } from '../../api';
import { assertID } from '../../vault/file-format';
import type { RevisionHead, RevisionState, RevisionWrite } from '../revisions';
import { binWriterProtocol } from './constants';
import { canonical } from './digest';
import { BinError } from './errors';
import { rememberBinWrites } from './hosted-writes';
import { binFailureCodes, type BinFailureCode } from './types';

type Ciphertext = { salt: string; ciphertext: string };

/** Wire shape of `binTrash` (server/internal/projects/bin_commands.go). Sealed parts stay opaque. */
export type HostedTrash = {
  deletionId: string;
  entityKind: 'project' | 'object' | 'surface';
  entityId: string;
  objectId: string | null;
  manifestSchema: number;
  manifestSha256: string;
  coverageMissing: string[];
  sourceRevision: number;
  logicalBytes: number;
  chunkCount: number;
  assets: string[];
  exclusiveAssets?: string[];
  display: Ciphertext;
  manifest: Ciphertext;
};

export type HostedCommand = {
  operationId: string;
  digest: string;
  writerProtocol: number;
  intent: 'trash' | 'restore' | 'purge';
  deletionIds: string[];
  expectedVersions: Record<string, number>;
  head: RevisionWrite | null;
  trash: HostedTrash | null;
  splits?: HostedSplit[];
  expectedCascade?: Record<string, number>;
};

export type HostedSplit = Omit<HostedTrash, 'entityKind' | 'exclusiveAssets'> & {
  ancestorDeletionId: string;
  entityKind: 'object' | 'surface';
};

export type HostedOutcome = {
  versions: Record<string, number>;
  cascaded: string[];
  recoverUntil: Record<string, string>;
  head: RevisionHead | null;
};

/** A sealed chunk as staged: the base64 body and the SHA-256 of its bytes. */
export type HostedChunk = { sha256: string; body: string };

export async function commandDigest(command: Omit<HostedCommand, 'digest'>) {
  const bytes = new TextEncoder().encode(canonical(command));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Transport failure (offline, 5xx, rate limit): the request may be retried unchanged. */
export class BinTransportError extends Error {
  constructor(readonly status: number) {
    super(`Bin request failed (${status})`);
    this.name = 'BinTransportError';
  }
}

const known = new Set<string>(binFailureCodes);

async function failure(response: Response) {
  if (response.status === 503) {
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as { error?: string } | null;
    if (body?.error === 'bin_writes_disabled')
      return new BinError('bin_writes_disabled', { status: response.status });
  }
  if (response.status === 429 || response.status >= 500)
    return new BinTransportError(response.status);
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  const code = body?.error;
  if (code && known.has(code))
    return new BinError(code as BinFailureCode, { status: response.status });
  if ([401, 403, 404].includes(response.status))
    return new BinError('forbidden', { status: response.status });
  if (response.status >= 400 && response.status < 500)
    return new BinError('incomplete_recovery', { status: response.status, code });
  return new BinTransportError(response.status);
}

export async function sendHostedBinRequest(
  path: string,
  signal?: AbortSignal,
  write?: { method: string; csrf: string; body: unknown },
) {
  let response: Response;
  try {
    response = await fetch(path, {
      method: write?.method ?? 'GET',
      body: write && JSON.stringify(write.body),
      cache: 'no-store',
      redirect: 'error',
      headers: write && { 'Content-Type': 'application/json', 'X-CSRF-Token': write.csrf },
      signal,
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw Object.assign(new BinTransportError(0), { cause: error });
  }
  if (!response.ok) throw await failure(response);
  return response;
}

/** Hosted Bin endpoints. Writes carry the session CSRF token; every response is no-store. */
export function hostedRemote(signal: AbortSignal) {
  const send = (path: string, write?: { method: string; csrf: string; body: unknown }) =>
    sendHostedBinRequest(path, signal, write);
  async function catalogPage(organisation: string, before: string | null = null) {
    assertID(organisation);
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    const response = await send(`/api/v1/organisations/${organisation}/bin${query}`);
    const page = (await response.json()) as BinCatalog;
    rememberBinWrites(organisation, page.writes);
    return page;
  }

  return {
    catalogPage,
    async lookup(project: string, command: Pick<HostedCommand, 'operationId' | 'digest'>) {
      assertID(project);
      assertID(command.operationId);
      const query = new URLSearchParams({ digest: command.digest });
      const response = await send(
        `/api/v1/hosted-projects/${project}/bin/operations/${command.operationId}?${query}`,
      );
      return response.status === 204 ? undefined : ((await response.json()) as HostedOutcome);
    },
    async restoreHead(deletion: string) {
      assertID(deletion);
      const response = await send(`/api/v1/bin/${deletion}/revision`);
      return (await response.json()) as RevisionState;
    },
    async detail(deletion: string) {
      assertID(deletion);
      return (await (await send(`/api/v1/bin/${deletion}`)).json()) as BinDetail;
    },
    async chunk(deletion: string, index: number) {
      assertID(deletion);
      return (await send(`/api/v1/bin/${deletion}/chunks/${index}`)).text();
    },
    async catalog(organisation: string) {
      const entries: BinCatalog['entries'] = [];
      const cursors = new Set<string>();
      let before: string | null = null;
      do {
        const page = await catalogPage(organisation, before);
        entries.push(...page.entries);
        before = page.next;
        if (before && cursors.has(before)) throw new Error('Repeated Bin catalog cursor');
        if (before) cursors.add(before);
      } while (before);
      return entries;
    },
    /** Staging is idempotent until commit; a committed chunk answers `not_retained`. */
    async stage(
      project: string,
      deletion: string,
      index: number,
      chunk: HostedChunk,
      csrf: string,
    ) {
      assertID(project);
      assertID(deletion);
      await send(`/api/v1/hosted-projects/${project}/bin/staging/${deletion}/${index}`, {
        method: 'PUT',
        csrf,
        body: chunk,
      });
    },
    /** An identical retry of a committed operation returns its stored receipt. */
    async execute(project: string, command: HostedCommand, csrf: string) {
      assertID(project);
      const response = await send(`/api/v1/hosted-projects/${project}/bin/operations`, {
        method: 'POST',
        csrf,
        body: command,
      });
      return (await response.json()) as HostedOutcome;
    },
  };
}

export type HostedRemote = ReturnType<typeof hostedRemote>;

/**
 * A restore or purge that carries no graph head: hosted entries purged without a device copy,
 * and whole projects deleted before the Bin, whose hosted head stayed in place.
 */
export async function finishHostedEntries(
  remote: HostedRemote,
  project: string,
  entries: readonly { deletionId: string; version: number }[],
  csrf: string,
  intent: 'restore' | 'purge' = 'purge',
  group?: { operationId: string; cascade?: readonly { deletionId: string; version: number }[] },
) {
  const command = {
    writerProtocol: binWriterProtocol,
    intent,
    deletionIds: entries.map(({ deletionId }) => deletionId).sort(),
    expectedVersions: Object.fromEntries(
      entries.map(({ deletionId, version }) => [deletionId, version]),
    ),
    head: null,
    trash: null,
    ...(group?.cascade && {
      expectedCascade: Object.fromEntries(
        group.cascade.map(({ deletionId, version }) => [deletionId, version]),
      ),
    }),
  } satisfies Omit<HostedCommand, 'digest' | 'operationId'>;
  // The same command for the same event versions retries one operation even after a reload.
  const hash = await commandDigest({ ...command, operationId: project });
  const operationId =
    group?.operationId ??
    `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const payload = { ...command, operationId };
  const sealed = { ...payload, digest: await commandDigest(payload) };
  return (await remote.lookup(project, sealed)) ?? remote.execute(project, sealed, csrf);
}
