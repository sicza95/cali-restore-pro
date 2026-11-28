import { validateProject } from './projects';
import { openRevision } from './revisions';
import type { Project, SavedProject } from './types';
import type { LocalVault } from '../vault/vault';
import { holdsOrdinarySync } from '../vault/bin-outbox-state';

function snapshot({ revision, ...project }: SavedProject) {
  return { revision, text: JSON.stringify(project) };
}

export function editorSync(vault: LocalVault) {
  const queue = vault.revisions();

  async function enable(project: string) {
    const state = await queue.readRemote(project);
    if (state.head) throw new Error('An existing cloud revision requires its project key');
    await queue.projectKey(project, state.epoch, true);
    await queue.enableEditor(project, state.epoch);
  }

  async function status() {
    const checkpoints = await queue.checkpoints();
    const drafts = await queue.drafts();
    return { checkpoints, drafts };
  }

  async function stagePending() {
    const { checkpoints, drafts } = await status();
    // A deletion needs its recoverable entry on the server before ordinary sync resumes.
    const held = new Set(
      (await vault.binOutbox().list()).filter(holdsOrdinarySync).map((row) => row.projectId),
    );
    const available = checkpoints.filter(
      (base) =>
        !base.paused &&
        !held.has(base.project) &&
        !drafts.some((row) => row.project === base.project),
    );
    const errors: string[] = [];
    for (const base of available) {
      try {
        const changed = await vault.projects().changed(base.project, base.localRevision);
        if (!changed) continue;
        await queue.stageEditor(
          base,
          changed.revision,
          await queue.projectKey(base.project, base.epoch),
          changed.text,
        );
      } catch {
        errors.push(base.project);
      }
    }
    return errors;
  }

  async function review(project: SavedProject) {
    const draft = await queue.review(project.id);
    if (!draft) throw new Error('No blocked draft');
    const state = await queue.readRemote(project.id);
    const remote = state.head
      ? validateProject(
          JSON.parse(
            await openRevision(
              project.id,
              state.head,
              await queue.projectKey(project.id, state.head.epoch),
            ),
          ) as Project,
          project.id,
        )
      : undefined;
    const base = (await queue.checkpoints()).find((row) => row.project === project.id);
    if (!base) throw new Error('Sync is not enabled');
    const canPublishLocal = base.revision >= (state.binRevisionFloor ?? 0);
    return { id: draft.id, state, base, remote, local: project, canPublishLocal };
  }

  async function resolve(
    reviewed: Awaited<ReturnType<typeof review>>,
    project: SavedProject,
    useRemote: boolean,
  ) {
    if (project.revision !== reviewed.local.revision || project.id !== reviewed.local.id)
      throw new Error('The local copy changed. Review it again.');
    // An existing head in the current epoch must already have a known key.
    const key = await queue.projectKey(
      project.id,
      reviewed.state.epoch,
      reviewed.state.head?.epoch !== reviewed.state.epoch,
    );
    if (useRemote && !reviewed.remote) throw new Error('No cloud copy');
    const next = useRemote
      ? { ...reviewed.remote!, updatedAt: Date.now(), revision: project.revision + 1 }
      : project;
    await queue.resolveEditor(
      reviewed.base,
      reviewed,
      key,
      snapshot(next).text,
      project.revision,
      useRemote,
    );
    return next;
  }

  return {
    enable,
    status,
    stagePending,
    review,
    resolve,
    hosting: queue.hosting,
    setPaused: queue.setPaused,
    forget: queue.forgetEditor,
    start: queue.start,
  };
}

export type EditorSync = ReturnType<typeof editorSync>;
