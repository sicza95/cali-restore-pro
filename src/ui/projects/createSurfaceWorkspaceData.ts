import type { PlanarSurface } from '../../platform/projects/planar-types';
import type { Surface } from '../../platform/projects/types';
import type { JournalWrite, PendingAttachment } from '../../platform/vault/project-store';
import { createSurfaceJournal } from './createSurfaceJournal';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';

/** The canonical mapping assessment and its revision-fenced journal for both surface routes. */
export function createSurfaceWorkspaceData(props: SurfaceWorkspaceProps) {
  const reference = () => props.surface.images.find((image) => image.role === 'mapping');
  const assessment = () =>
    props.surface.assessments?.find((entry) => entry.source.id === reference()?.id);
  const saveSurface = (
    changes: Partial<Surface>,
    attachment?: PendingAttachment,
    journal?: JournalWrite | JournalWrite[],
  ) =>
    props.onSave(
      {
        ...props.project,
        objects: props.project.objects.map((object) =>
          object.id === props.object.id
            ? {
                ...object,
                surfaces: object.surfaces.map((surface) =>
                  surface.id === props.surface.id ? { ...surface, ...changes } : surface,
                ),
              }
            : object,
        ),
      },
      attachment,
      journal,
    );
  const withAssessment = (state: PlanarSurface) => ({
    assessments: [
      ...(props.surface.assessments ?? []).filter((entry) => entry.source.id !== state.source.id),
      state,
    ],
  });
  const recovery = createSurfaceJournal({
    vault: () => props.vault,
    ref: (source) => ({ project: props.project.id, surface: props.surface.id, source }),
    source: () => reference()?.id,
    assessment,
    projectRevision: () => props.project.revision,
    run: (task) => props.onRun(task),
    saveAssessment: (state, write) => saveSurface(withAssessment(state), undefined, write),
  });
  return { reference, assessment, saveSurface, withAssessment, recovery };
}
