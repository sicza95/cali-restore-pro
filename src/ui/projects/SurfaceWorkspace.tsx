import { createMemo, For, Show } from 'solid-js';
import { hasDrafts, photoHistory, recordHistory } from '../../platform/projects/surface-journal';
import { resolveSettings } from '../../platform/projects/settings';
import { drawingCopy } from '../editor/drawing-review/copy';
import { surfaceEditorControl } from '../editor/surface-editor/constants';
import { surfaceEditorCopy } from '../editor/surface-editor/copy';
import { useProjectDefaults } from '../organisations/defaults/useProjectDefaults';
import { projectHref, surfaceAlignmentHref, surfaceEditorHref } from '../router/routes';
import { createDraftPhotos } from './createDraftPhotos';
import { createSurfaceWorkspaceData } from './createSurfaceWorkspaceData';
import { ProjectOriginals } from './ProjectOriginals';
import { projectCopy } from './project-copy';
import { SurfaceAlignment } from './SurfaceAlignment';
import { SurfaceMeasurements } from './SurfaceMeasurements';
import { SurfaceRecoveryNotice } from './SurfaceRecoveryNotice';
import { surfaceCopy } from './surface-copy';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';
import './surface-styles.css';

export function SurfaceWorkspace(props: SurfaceWorkspaceProps & { align?: string }) {
  const accountDefaults = useProjectDefaults(() => props.project);
  const c = () => projectCopy[props.language];
  const view = () => surfaceCopy[props.language];
  const imperial = () =>
    resolveSettings(accountDefaults(), props.project, {
      objectId: props.object.id,
      surfaceId: props.surface.id,
    }).restoration.units.value === 'imperial';
  const data = createSurfaceWorkspaceData(props);
  const { reference, assessment, saveSurface, withAssessment, recovery, saveImages } = data;
  const alignmentPhoto = createMemo(
    () => props.surface.images.find(({ id }) => id === props.align && id !== reference()?.id)?.id,
  );
  const href = () => projectHref(props.project.id, props.surface.id);
  const drafts = createDraftPhotos({
    vault: () => props.vault,
    project: () => props.project,
    surface: () => props.surface,
    open: () => reference()?.id,
    openDrafts: () => {
      const journal = recovery.journal();
      return !!journal && hasDrafts(journal);
    },
  });
  const recoveryBlocked = () =>
    !!reference() && (!recovery.journal() || !!recovery.journal()?.conflict);
  return (
    <>
      <div class="surface-navigation">
        <label>
          {view().surface}
          <select
            data-control-id="surface.view.surface"
            value={props.surface.id}
            disabled={props.project.objects.flatMap((object) => object.surfaces).length < 2}
            onChange={(e) => props.onNavigate(projectHref(props.project.id, e.currentTarget.value))}
          >
            <For each={props.project.objects}>
              {(object) => (
                <optgroup label={object.name}>
                  <For each={object.surfaces}>
                    {(surface) => (
                      <option value={surface.id} selected={surface.id === props.surface.id}>
                        {surface.name}
                      </option>
                    )}
                  </For>
                </optgroup>
              )}
            </For>
          </select>
        </label>
        <a
          class="surface-editor-entry"
          href={surfaceEditorHref(props.project.id, props.surface.id)}
          data-control-id={surfaceEditorControl('open')}
        >
          {surfaceEditorCopy[props.language].openEditor}
        </a>
      </div>
      <Show when={reference() && (recovery.failed() || recovery.journal()?.conflict)}>
        <SurfaceRecoveryNotice
          failed={recovery.failed()}
          copy={drawingCopy(props.language)}
          busy={props.busy}
          onRetry={recovery.refetch}
          onDiscard={recovery.discardConflict}
        />
      </Show>
      <Show when={alignmentPhoto()} keyed>
        {(id) => (
          <section aria-label={view().align}>
            <a href={href()}>{view().cancel}</a>
            <SurfaceAlignment
              vault={props.vault}
              project={props.project.id}
              photo={id}
              reference={reference()?.id}
              copy={view()}
              state={
                assessment() ??
                (!reference()
                  ? props.surface.assessments?.find(({ source }) => source.id === id)
                  : undefined)
              }
              busy={props.busy || recoveryBlocked()}
              onSave={(next, previous) => {
                if (next === previous) return Promise.resolve(true);
                if (!reference()) return props.onRun(() => saveSurface(withAssessment(next)));
                const journal = recovery.journal();
                if (!journal || journal.conflict) return Promise.resolve(false);
                return recovery.save(recordHistory(journal, photoHistory(previous, next)), next);
              }}
            />
          </section>
        )}
      </Show>
      <Show when={assessment()} fallback={<p role="status">{view().unavailable}</p>}>
        {(state) => (
          <SurfaceMeasurements
            state={state()}
            revision={props.project.revision}
            copy={view()}
            language={props.language}
            imperial={imperial()}
          />
        )}
      </Show>
      <ProjectOriginals
        language={props.language}
        project={props.project.id}
        surface={props.surface}
        copy={c()}
        vault={props.vault}
        busy={props.busy || drafts.loading()}
        drafts={drafts.drafts()}
        editDetail={(id) =>
          id === reference()?.id
            ? undefined
            : {
                href: surfaceAlignmentHref(props.project.id, props.surface.id, id),
                label: view().align,
              }
        }
        onRun={props.onRun}
        onSave={saveImages}
      />
    </>
  );
}
