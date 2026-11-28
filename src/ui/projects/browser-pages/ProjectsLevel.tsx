import { useItemOperations } from './useItemOperations';
import { createMemo, createResource, createSignal, Show, untrack } from 'solid-js';
import type { DeletionStatus, OrganisationProjectDirectory } from '../../../platform/api';
import type { BrowserItemDescriptor } from '../../../platform/projects/browser-contracts';
import { projectItems } from '../../../platform/projects/browser/browser-model';
import type { DirectoryBrowserProject } from '../../../platform/projects/browser/browser-model';
import { browserMutations } from '../../../platform/projects/browser/mutations';
import { deletionJournals } from '../../../platform/projects/browser/deletion';
import { isBinError } from '../../../platform/projects/bin/errors';
import { BinTransportError } from '../../../platform/projects/bin/hosted-remote';
import { legacyProjectDeletion } from '../../../platform/projects/bin/legacy-deletion';
import { localBin } from '../../../platform/projects/bin/local-bin';
import { reconcilePurgedProjects } from '../../../platform/projects/bin/purged-projects';
import { newProject } from '../../../platform/projects/projects';
import type { SavedProject } from '../../../platform/projects/types';
import { preserveLegacyProjectSettings } from '../../../platform/projects/settings';
import { useApp } from '../../app-context/AppContext';
import { projectOrganisation, useOrganisations } from '../../organisations/organisation-state';
import { projectHref } from '../../router/routes';
import { organisationDefaults } from '../../organisations/defaults/model';
import { browserCopy } from '../browser/browser-copy';
import { DialogShell } from '../browser/dialogs/DialogShell';
import { ProjectBackup } from '../ProjectBackup';
import { binCopy } from '../../bin/bin-copy';
import { failureText } from '../../bin/utils';
import { BrowserPage, ShownError } from './BrowserPage';
import { pageCopy } from './copy';
import { deckOf, ItemInspector } from './ItemInspector';
import { RootSettingsDialog } from './SettingsDialogs';
import type { Workspace } from './types';
import { usePreviews } from './usePreviews';
import { useNearViewport } from './useNearViewport';
import { subtreePhotos, useOriginals } from './useOriginals';

/** Directory pages are bounded; a very large organisation shows its first thousand cards. */
const directoryPages = 20;

/** The root level: projects on this device, the account's online-only projects, and listed cards. */
export function ProjectsLevel(props: { ws: Workspace }) {
  const app = useApp();
  const orgs = useOrganisations();
  const ws = untrack(() => props.ws);
  const operations = useItemOperations(ws);
  const c = () => pageCopy[ws.language];
  const copy = () => browserCopy[ws.language];
  const mutations = browserMutations(ws.vault, app.account()?.id ?? null);
  const [dialog, setDialog] = createSignal<'settings' | 'import'>();
  const key = () => orgs.selected()?.id ?? null;
  // Missing or departed organisations count as Personal, as the project list always did.
  const inOrganisation = (organisation?: string) =>
    !orgs.selected() || projectOrganisation(organisation, orgs.list()) === orgs.selected()!.id;
  // Hosted projects in the server's deletion list stay on this device as the Bin's copy, but
  // leave the list until they are restored. Copies another device purged are forgotten here.
  // A failed read keeps what was known before.
  let known: ReadonlySet<string> = new Set();
  const forgotten = new Set<string>();
  const legacyOperations = new Map<string, string>();
  const [deleted, { mutate: markDeleted, refetch: refetchDeleted }] = createResource(
    () => app.account()?.id,
    async (): Promise<ReadonlySet<string>> => {
      try {
        const rows = await app.request<DeletionStatus[]>('/hosted-project-trash');
        const purged = await reconcilePurgedProjects(ws.vault).catch(() => undefined);
        purged?.forgotten.forEach((id) => forgotten.add(id));
        return (known = new Set([...rows.map(({ id }) => id), ...forgotten]));
      } catch {
        return known;
      }
    },
  );
  const local = createMemo(() =>
    ws
      .projects()
      .filter((project) => !deleted.latest?.has(project.id))
      .filter((project) => inOrganisation(project.organisation))
      .map((project) => ({ ...project, organisation: key() ?? undefined })),
  );
  const [remote, { refetch: refetchRemote }] = createResource(
    // Keyed by the set of local IDs: saving a project must not download the online list again.
    () =>
      ws
        .projects()
        .map(({ id }) => id)
        .sort()
        .join(' '),
    async (ids) => {
      try {
        return { rows: await ws.sync.cloud.list(new Set(ids.split(' '))) };
      } catch {
        return { rows: [], failed: true };
      }
    },
  );
  const [directory, { refetch: refetchDirectory }] = createResource(
    () => orgs.selected()?.id,
    async (org) => {
      const cards: DirectoryBrowserProject[] = [];
      let after: string | null = null;
      try {
        for (let page = 0; page < directoryPages; page++) {
          const query: string = after
            ? '?after=' + encodeURIComponent(after) + '&limit=50'
            : '?limit=50';
          const result: OrganisationProjectDirectory = await app.request(
            '/organisations/' + encodeURIComponent(org) + '/projects' + query,
          );
          cards.push(...result.projects);
          after = result.next;
          if (!after) break;
        }
        return { cards };
      } catch {
        return { cards, failed: true };
      }
    },
  );
  // Thumbnails and originals checks load only for tiles near the visible part of the list.
  const near = useNearViewport();
  const nearby = () => local().filter((project) => near(project.id));
  const originals = useOriginals(
    () => ws.vault,
    () => nearby().map((project) => ({ project: project.id, photos: subtreePhotos(project) })),
  );
  const items = createMemo(() =>
    projectItems({
      organisation: key(),
      local: local(),
      remote: (remote.latest?.rows ?? [])
        .filter((row) => inOrganisation(row.organisation))
        .map((row) => ({ ...row, organisation: key() ?? row.organisation })),
      directory: directory.latest?.cards,
      context: Object.fromEntries(
        local().map((project) => [
          project.id,
          {
            status: ws.sync.itemStatus(project),
            originals: originals(project.id, subtreePhotos(project)),
          },
        ]),
      ),
    }).map(operations.describe),
  );
  const previews = usePreviews(
    () => ws.vault,
    () => nearby().map((project) => ({ id: project.id, project: project.id, ...deckOf(project) })),
  );
  const find = (id: string) => ws.projects().find((project) => project.id === id);
  const missing = (item: BrowserItemDescriptor) => (find(item.id) ? undefined : c().remoteReason);
  const refresh = () => {
    void refetchDeleted();
    void refetchRemote();
    void refetchDirectory();
  };
  async function create(name: string) {
    const account = app.account()!.id;
    const project = newProject(
      name,
      null,
      null,
      organisationDefaults(orgs.selected() ?? { personal: true }, account).restoration.currency,
      orgs.selected()?.id,
      account,
    );
    await ws.sync.sync.hosting(project.id, false);
    await ws.save(project);
    return project.id;
  }
  async function renameItem(item: BrowserItemDescriptor, name: string) {
    const project = find(item.id);
    if (!project) throw new Error('Project not on this device');
    ws.update(
      await mutations.rename(preserveLegacyProjectSettings(project), { kind: 'project' }, name),
    );
    void ws.sync.refresh();
  }
  // Never hosted: no checkpoint once the local sync state has loaded. Unknown counts as hosted.
  const localOnly = (id: string) => {
    const project = find(id);
    return !legacyOperations.has(id) && !!project && !!ws.sync.state() && operations.localOnly(id);
  };
  /** The same draft guard as object and surface deletion, over the whole project. */
  async function draftsBlock(id: string) {
    const project = find(id);
    if (!project) return undefined;
    try {
      await deletionJournals(
        project.id,
        project.objects.flatMap((object) => object.surfaces),
        (ref) => ws.vault.projects().readJournal(ref),
      );
      return undefined;
    } catch {
      return c().blockedDelete;
    }
  }
  async function remove(item: BrowserItemDescriptor) {
    const project = find(item.id);
    if (project && localOnly(item.id)) {
      if (await draftsBlock(item.id)) throw new ShownError(c().blockedDelete);
      await ws.remove(project);
      return undefined;
    }
    const recoverUntil =
      (project && !legacyOperations.has(item.id) && (await trashWithBundle(project))) ||
      (await legacyTrash(item));
    markDeleted((known = new Set([...known, item.id])));
    void refetchDeleted();
    return recoverUntil
      ? c().trashed(
          new Intl.DateTimeFormat(ws.language, { dateStyle: 'long', timeStyle: 'short' }).format(
            new Date(recoverUntil),
          ),
        )
      : undefined;
  }
  /**
   * A synchronised device copy vouches for the hosted project: it goes to the Bin with a sealed
   * recovery bundle and name. Undefined when this device cannot vouch for the hosted copy.
   */
  async function trashWithBundle(project: SavedProject) {
    const account = app.account()?.id;
    if (!account) return;
    try {
      return await localBin(ws.vault, account, Date.now, () => app.csrf()).trashHostedProject(
        project,
      );
    } catch (error) {
      if (!isBinError(error)) throw new ShownError(c().trashFailed);
      // Keep the hosted source live when this device cannot capture its complete recovery copy.
      if (error.code === 'not_retained') return;
      throw new ShownError(failureText(binCopy[ws.language], error));
    }
  }
  /** The hosted trash from before the Bin; the hosted head stays in place until the deadline. */
  async function legacyTrash(item: BrowserItemDescriptor) {
    const operationId = legacyOperations.get(item.id) ?? crypto.randomUUID();
    legacyOperations.set(item.id, operationId);
    try {
      const status = await legacyProjectDeletion(item.id, app.csrf(), { operationId });
      if (legacyOperations.get(item.id) === operationId) legacyOperations.delete(item.id);
      return status.recoverUntil;
    } catch (error) {
      if (error instanceof BinTransportError) throw new ShownError(c().trashUnconfirmed);
      if (isBinError(error)) throw new ShownError(failureText(binCopy[ws.language], error));
      throw new ShownError(c().trashFailed);
    }
  }
  return (
    <>
      <BrowserPage
        language={ws.language}
        level="project"
        scope="root"
        title={copy().levels.project}
        items={items()}
        previews={previews()}
        actions={operations.actions}
        online={operations.online}
        archived={(item) => find(item.id)?.archived}
        creatorName={(id) => (id === app.account()?.id ? app.account()?.email : undefined)}
        remoteUnavailable={!!remote.latest?.failed || !!directory.latest?.failed}
        changeReason={(item) =>
          missing(item) ?? (find(item.id)?.archived ? c().archivedReason : undefined)
        }
        onRetry={refresh}
        onOpen={(item) => {
          if (find(item.id)) return ws.navigate(projectHref(item.id));
          void ws.run(async () => {
            const received = await ws.sync.cloud.open(item.id);
            if (received.created) ws.update(received.document);
            ws.navigate(projectHref(received.project));
            void ws.sync.refresh();
          });
        }}
        onCreate={create}
        onRename={renameItem}
        deletion={(item) => {
          const project = find(item.id);
          return {
            descendants: {
              objects: project?.objects.length ?? null,
              surfaces: project?.objects.reduce((sum, o) => sum + o.surfaces.length, 0) ?? null,
            },
            permanent: localOnly(item.id),
            check: project ? () => draftsBlock(item.id) : undefined,
          };
        }}
        onDelete={remove}
        onSettings={() => setDialog('settings')}
        onImport={() => setDialog('import')}
        inspector={(item, close) => (
          <ItemInspector
            ws={ws}
            item={item()}
            preview={previews()[item().id]}
            onClose={close}
            actions={operations.actions(item())}
            hosted={operations.hosted(item().projectId)}
          />
        )}
      />
      {operations.dialogs()}
      <Show when={dialog() === 'settings'}>
        <RootSettingsDialog ws={ws} onClose={() => setDialog(undefined)} />
      </Show>
      <Show when={dialog() === 'import'}>
        <DialogShell
          title={copy().importBackup}
          closeLabel={copy().close}
          onClose={() => setDialog(undefined)}
        >
          <ProjectBackup
            vault={ws.vault}
            language={ws.language}
            busy={ws.busy()}
            run={ws.run}
            onRestored={(project) => {
              ws.update(project);
              setDialog(undefined);
              ws.navigate(projectHref(project.id));
            }}
          />
        </DialogShell>
      </Show>
    </>
  );
}
