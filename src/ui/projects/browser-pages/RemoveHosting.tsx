import { createResource, createSignal, Show } from 'solid-js';
import { BinError, isBinError } from '../../../platform/projects/bin/errors';
import { finishHostedTransfer, hasHostedBin } from '../../../platform/projects/bin/hosted-transfer';
import { prepareHostingRemoval } from '../../../platform/projects/remove-hosting';
import type { SavedProject } from '../../../platform/projects/types';
import { useApp } from '../../app-context/AppContext';
import { useOrganisations } from '../../organisations/organisation-state';
import { itemActionCopy } from '../browser/item-actions/copy';
import type { Workspace } from './types';

export function RemoveHosting(props: {
  ws: Workspace;
  project: SavedProject;
  onChanged: () => void;
  onClose: () => void;
}) {
  const app = useApp();
  const orgs = useOrganisations();
  const c = () => itemActionCopy[props.ws.language];
  const organisation = () =>
    props.project.organisation ?? orgs.list().find((org) => org.personal)?.id;
  const [hasHistory] = createResource(organisation, (id) =>
    hasHostedBin(props.ws.vault, id, props.project.id).catch(() => false),
  );
  const [failed, setFailed] = createSignal<string>();
  const [removed, setRemoved] = createSignal(false);

  function failure(error: unknown) {
    if (!navigator.onLine || (isBinError(error) && error.code === 'offline'))
      return c().hostingOffline;
    if (isBinError(error) && error.code === 'quota_exceeded' && error.detail?.device === true)
      return c().hostingDeviceFull;
    const code = isBinError(error) ? error.code : error instanceof Error ? error.message : '';
    if (code === 'incomplete_recovery' || code === 'expired' || code === 'not_retained')
      return c().hostingIncomplete;
    if (code === 'pending_sync' || code === 'stale_revision') return c().hostingOutdated;
    if (code === 'forbidden' || (isBinError(error) && error.detail?.action))
      return c().hostingBinUnreadable;
    return undefined;
  }

  async function remove() {
    setFailed(undefined);
    const ok = await props.ws.run(async () => {
      const { vault } = props.ws;
      const { id } = props.project;
      let capture;
      try {
        if (!navigator.onLine) throw new BinError('offline');
        if (!organisation()) await orgs.refresh();
        const home = organisation();
        if (!home) throw new BinError('incomplete_recovery');
        const { deletionIds, cachedRows, ...request } = await prepareHostingRemoval(
          vault,
          home,
          id,
        );
        await app.request('/hosted-projects/' + id + '/hosting', request, 'DELETE');
        capture = { deletionIds, cachedRows };
      } catch (error) {
        const explained = failure(error);
        setFailed(explained ?? c().failed);
        if (explained) return;
        throw error;
      }
      setRemoved(true);
      try {
        await finishHostedTransfer(vault, capture.deletionIds, capture.cachedRows);
      } catch {
        // The server already accepted removal. Leave the cached recovery data in the vault.
        setFailed(c().hostingTransferUnfinished);
        return;
      }
      try {
        await props.ws.sync.sync.forget(id);
      } catch {
        setFailed(c().hostingSyncUnfinished);
        return;
      }
    });
    if (ok && !failed()) {
      props.onChanged();
      props.onClose();
    } else if (!failed()) setFailed(c().failed);
  }

  return (
    <>
      <Show when={!removed()}>
        <p>{c().hostingConfirm}</p>
        <Show when={hasHistory()}>
          <p>{c().hostingBinTransfer}</p>
        </Show>
        <button
          type="button"
          class="cr-button cr-button--danger"
          disabled={props.ws.busy() || hasHistory.loading}
          data-control-id="browser.hosting.remove"
          onClick={() => void remove()}
        >
          {c().removeHosting}
        </button>
      </Show>
      <Show when={failed()}>
        <p role="alert">{failed()}</p>
      </Show>
    </>
  );
}
