import { createMemo, createResource, createSignal, onCleanup, untrack } from 'solid-js';
import { BinError, isBinError } from '../../platform/projects/bin/errors';
import { readHostedCatalog } from '../../platform/projects/bin/hosted-catalog';
import { reconcilePurgedProjects } from '../../platform/projects/bin/purged-projects';
import { retryHostedTransfers } from '../../platform/projects/bin/hosted-transfer';
import { localBin } from '../../platform/projects/bin/local-bin';
import type { LocalVault } from '../../platform/vault/vault';
import { useApp } from '../app-context/AppContext';
import { organisationCopy } from '../organisations/organisation-copy';
import { useOrganisations } from '../organisations/organisation-state';
import { organisationLabel } from '../organisations/OrganisationSwitcher';
import { binCopy } from './bin-copy';
import { BinView } from './BinView';
import { inspectDeviceRestore } from './inspect-restore';
import { loadBinPreview } from './previews';
import { binRows, forOrganisation, mergeHostedRows, type BinRow } from './utils';
import { preflightBinBatch } from './bin-batch';
import type { BinBulkHandler } from './use-bin-batch';

/** Local and hosted deletions for one organisation. */
export function BinPage(props: { vault: LocalVault; account: string; organisation: string }) {
  const app = useApp();
  const orgs = useOrganisations();
  const copy = () => binCopy[app.lang()];
  const bin = localBin(
    untrack(() => props.vault),
    untrack(() => props.account),
    Date.now,
    () => app.csrf(),
  );
  const loadPreview = loadBinPreview(untrack(() => props.vault));
  const lifetime = new AbortController();
  let request: AbortController | undefined;
  const [online, setOnline] = createSignal(navigator.onLine);
  const [device, setDevice] =
    createSignal<PromiseSettledResult<Awaited<ReturnType<typeof bin.list>>>>();
  const [entries, { refetch }] = createResource(async () => {
    request?.abort();
    const current = (request = new AbortController());
    const signal = AbortSignal.any([lifetime.signal, current.signal]);
    const connected = navigator.onLine;
    setOnline(connected);
    const token = app.csrf();
    await retryHostedTransfers(props.vault).catch(() => undefined);
    if (token && connected) await bin.dispatch(token).catch(() => undefined);
    signal.throwIfAborted();
    const local = (connected ? reconcilePurgedProjects(props.vault, signal) : Promise.resolve())
      .catch(() => undefined)
      .then(() => bin.expire())
      .catch(() => undefined)
      .then(() => bin.list());
    void Promise.allSettled([local]).then(([result]) => {
      if (!signal.aborted) setDevice(result);
    });
    const [hosted, checkpoints] = await Promise.allSettled([
      connected
        ? readHostedCatalog(props.organisation, props.vault, signal)
        : Promise.reject(new BinError('offline')),
      props.vault.revisions().checkpoints(),
      local,
    ]);
    const paused = new Set(
      checkpoints.status === 'fulfilled'
        ? checkpoints.value.filter((row) => row.paused).map((row) => row.project)
        : [],
    );
    return { hosted, paused };
  });
  const refresh = () => void refetch();
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  window.addEventListener('focus', refresh);
  onCleanup(() => {
    lifetime.abort();
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
    window.removeEventListener('focus', refresh);
  });
  const organisation = () => orgs.list().find(({ id }) => id === props.organisation);
  app.provideNames(() => {
    const shown = organisation();
    return shown
      ? { [shown.id]: organisationLabel(shown, organisationCopy[app.lang()].personal) }
      : {};
  });
  const rows = createMemo(() => {
    const known = new Set(orgs.list().map(({ id }) => id));
    const now = Date.now();
    const local = device();
    const scoped = forOrganisation(
      local?.status === 'fulfilled' ? local.value : [],
      props.organisation,
      organisation()?.personal ?? false,
      known,
    );
    const hosted = entries.latest?.hosted;
    return mergeHostedRows(
      binRows(scoped, now),
      online() && hosted?.status === 'fulfilled' ? hosted.value : [],
      copy(),
      now,
    );
  });
  const catalog = () => {
    if (!online()) return 'offline';
    if (entries.loading || (!orgs.loaded() && !orgs.failed())) return 'loading';
    const hosted = entries.latest?.hosted;
    if (hosted?.status === 'fulfilled') return 'ready';
    if (hosted && isBinError(hosted.reason) && hosted.reason.code === 'forbidden') return 'denied';
    return 'unavailable';
  };

  async function inspectRestore(row: BinRow) {
    if (
      row.entry.scope === 'hosted' &&
      (!row.entry.pending || row.entry.pending.stage === 'dispatched')
    )
      return;
    const local = device();
    if (local?.status !== 'fulfilled') throw new BinError('stale_revision');
    const entries = local.value.map(({ entry }) => entry);
    const entry = entries.find(
      ({ deletionId, version }) =>
        deletionId === row.entry.deletionId && version === row.entry.version,
    );
    if (!entry) throw new BinError('stale_revision');
    return inspectDeviceRestore(props.vault, entry, entries);
  }

  async function change(action: 'restore' | 'purge', row: BinRow) {
    const current = rows().find(
      ({ entry }) =>
        entry.deletionId === row.entry.deletionId && entry.version === row.entry.version,
    );
    if (!current) throw new BinError('stale_revision');
    const { deletionId, version, entity } = current.entry;
    const target = { deletionId, version };
    let message: string;
    if (action === 'restore') {
      if (current.hostedProject) {
        await bin.restoreProject(entity.projectId, target);
        message = copy().restored(row.name);
      } else {
        const plan = current.remoteRestore
          ? await bin.restoreRemote(props.organisation, entity.projectId, target)
          : await bin.restore(deletionId);
        message =
          'deferred' in plan
            ? copy().sync.restoreRequested
            : plan.group.length > 1
              ? copy().restoredToOriginalPlace(row.name)
              : copy().restored(row.name);
      }
    } else {
      if (current.remotePurge) {
        await bin.purgeRemote(entity.projectId, target, !!current.hostedProject);
      } else {
        const plan = await bin.purge([target]);
        if (plan.denied.length) throw new BinError(plan.denied[0]!.reason);
      }
      message = copy().purged(row.name);
    }
    await refetch();
    return message;
  }

  async function syncOnce(row: BinRow) {
    try {
      await bin.syncOnce(row.entry.entity.projectId);
    } finally {
      await refetch();
    }
  }

  const bulk: BinBulkHandler = {
    async preflight(action, frozen) {
      const scope = props.organisation;
      const needsHosted = !frozen || frozen.some(({ entry }) => entry.scope === 'hosted');
      if (needsHosted && !navigator.onLine) throw new BinError('offline');
      const [local, hosted] = await Promise.all([
        bin.list(),
        needsHosted ? readHostedCatalog(scope, props.vault, lifetime.signal) : [],
      ]);
      const known = new Set(orgs.list().map(({ id }) => id));
      const scoped = forOrganisation(local, scope, organisation()?.personal ?? false, known);
      const now = Date.now();
      const current = mergeHostedRows(binRows(scoped, now), hosted, copy(), now);
      if (scope !== props.organisation) throw new BinError('stale_revision');
      return preflightBinBatch(action, frozen, current, (item, whole) =>
        bin.batch.inspectRestore(scope, item, whole),
      );
    },
    executor: (action) => bin.batch.executor(props.organisation, action),
  };
  return (
    <BinView
      scope={props.organisation}
      bulk={bulk}
      language={app.lang()}
      rows={rows()}
      catalog={catalog()}
      deviceFailed={device()?.status === 'rejected'}
      online={online()}
      paused={entries.latest?.paused}
      loadPreview={loadPreview}
      inspectRestore={inspectRestore}
      onRetry={refresh}
      onChange={change}
      onSyncOnce={syncOnce}
    />
  );
}
