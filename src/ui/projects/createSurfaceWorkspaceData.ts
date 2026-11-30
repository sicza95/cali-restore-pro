import type { PlanarSurface } from '../../platform/projects/planar-types';
import { coverAssetIds } from '../../platform/projects/browser/assets';
import { mappingImage } from '../../platform/projects/mapping-image';
import { changeSurfaceImages } from '../../platform/projects/surface-attachments';
import type {
  Attachment,
  Project,
  RestorationObject,
  Surface,
} from '../../platform/projects/types';
import type { JournalWrite, PendingAttachment } from '../../platform/vault/project-store';
import { createSurfaceJournal } from './createSurfaceJournal';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';

function clearOrphanedCover(project: Project, entity: Project | RestorationObject | Surface) {
  if (entity.cover && !coverAssetIds(project, entity).has(entity.cover.assetId))
    delete entity.cover;
}

/** The canonical mapping assessment and its revision-fenced journal for both surface routes. */
export function createSurfaceWorkspaceData(props: SurfaceWorkspaceProps) {
  const reference = () => mappingImage(props.surface);
  const assessment = () =>
    props.surface.assessments?.find((entry) => entry.source.id === reference()?.id);
  const saveSurface = (
    changes: Partial<Surface>,
    attachment?: PendingAttachment,
    journal?: JournalWrite | JournalWrite[],
  ) => {
    const surface = { ...props.surface, ...changes };
    const object = {
      ...props.object,
      surfaces: props.object.surfaces.map((row) => (row.id === surface.id ? surface : row)),
    };
    const project = {
      ...props.project,
      objects: props.project.objects.map((row) => (row.id === object.id ? object : row)),
    };
    if (changes.images) {
      clearOrphanedCover(project, surface);
      clearOrphanedCover(project, object);
      clearOrphanedCover(project, project);
    }
    return props.onSave(project, attachment, journal);
  };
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
  // The caller holds the project save guard. Carry journals for assessments that retain their source.
  const saveImages = async (
    images: Attachment[],
    attachment?: PendingAttachment,
    mapping?: { revision: number; checkpoints: Surface['checkpoints']; journal?: JournalWrite },
  ) => {
    const surface = props.surface;
    const revision = mapping?.revision ?? props.project.revision;
    const documents = props.vault.projects();
    const { changes, journals } = await changeSurfaceImages(
      (ref) => documents.readJournal(ref),
      { project: props.project.id, surface: surface.id },
      surface,
      images,
    );
    if (props.project.revision !== revision) throw new Error('The project changed');
    const writes = journals.map(({ write }) => write);
    if (mapping) {
      changes.checkpoints = mapping.checkpoints;
      if (mapping.journal) writes.push(mapping.journal);
    }
    await saveSurface(changes, attachment, writes);
    for (const { write, journal } of journals)
      recovery.carried(write.ref.source, write.expected + 1, journal);
  };
  return { reference, assessment, saveSurface, withAssessment, recovery, saveImages };
}
