import { createResource, createSignal, Show, untrack } from 'solid-js';
import {
  changeMappingImage,
  mappingImage,
  mappingImageImpact,
} from '../../platform/projects/mapping-image';
import { emptyJournal, journalText } from '../../platform/projects/surface-journal';
import { ImageMode } from '../editor/surface-editor/image-mode/ImageMode';
import { MappingImageDialog } from '../editor/surface-editor/image-mode/MappingImageDialog';
import { imageModeCopy } from '../editor/surface-editor/image-mode/copy';
import type { createSurfaceWorkspaceData } from './createSurfaceWorkspaceData';
import { createOriginalImport, originalFileTypes } from './createOriginalImport';
import { projectCopy } from './project-copy';
import { surfaceAlignmentHref } from '../router/routes';
import type { SurfaceWorkspaceProps } from './surface-workspace-types';

type WorkspaceData = ReturnType<typeof createSurfaceWorkspaceData>;

export function SurfaceImageMode(
  props: SurfaceWorkspaceProps & {
    data: WorkspaceData;
    selected?: string;
    onView: (id?: string) => void;
    onCrop: () => void;
  },
) {
  const c = () => imageModeCopy[props.language];
  const files = untrack(() => props.vault.files());
  const importer = createOriginalImport(files);
  const [failed, setFailed] = createSignal(false);
  const snapshot = (file?: File) => ({
    file,
    surface: props.surface,
    revision: props.project.revision,
    project: props.project.id,
  });
  const [review, setReview] = createSignal<ReturnType<typeof snapshot>>();
  const [impact] = createResource(review, async (request) => {
    try {
      const ref = {
        project: request.project,
        surface: request.surface.id,
        source: mappingImage(request.surface)!.id,
      };
      const row = await props.vault.projects().readJournal(ref);
      return {
        request,
        counts: mappingImageImpact(request.surface, ref.source, row?.text),
        journal: { ref, expected: row?.revision ?? 0, text: journalText(emptyJournal()) },
      };
    } catch {
      return { request };
    }
  });
  const reviewed = () => {
    const result = impact();
    if (result?.request === review()) return result;
  };
  const mapping = () => props.data.reference()?.id;
  const references = () =>
    props.surface.images.filter(({ id }) => id !== mapping()).map(({ id }) => id);

  function startReview(file?: File) {
    importer.clearIssue();
    setFailed(false);
    setReview(snapshot(file));
  }

  async function changeMapping(request: ReturnType<typeof snapshot>, accepted = reviewed()) {
    importer.clearIssue();
    setFailed(false);
    setReview(undefined);
    let uploaded = false;
    const save = props.data.saveImages;
    const ok = await props.onRun(async () => {
      const context = { revision: request.revision, journal: accepted?.journal };
      const { file, project, surface } = request;
      if (file) {
        uploaded = await importer.upload(project, file, (attachment) => {
          const { images, checkpoints } = changeMappingImage(surface, attachment.id);
          return save(images, attachment, { ...context, checkpoints });
        });
      } else {
        const { images, checkpoints } = changeMappingImage(surface);
        await save(images, undefined, { ...context, checkpoints });
      }
    });
    if (!ok) setFailed(true);
    if (ok && uploaded) props.onCrop();
  }

  async function addReference(file: File) {
    setFailed(false);
    const { project, surface, revision } = snapshot();
    const save = props.data.saveImages;
    const ok = await props.onRun(async () => {
      await importer.upload(project, file, (attachment) =>
        save([...surface.images, { id: attachment.id, role: 'reference' }], attachment, {
          revision,
          checkpoints: surface.checkpoints,
        }),
      );
    });
    if (!ok) setFailed(true);
  }

  return (
    <>
      <ImageMode
        language={props.language}
        mapping={mapping()}
        references={references()}
        fileTypes={originalFileTypes}
        fileName={(id) =>
          files
            .metadata({ project: props.project.id, id })
            .then((info) => info?.name)
            .catch(() => undefined)
        }
        busy={props.busy}
        progress={importer.transfer() ? importer.progress() : undefined}
        error={failed() ? c().failed : projectCopy[props.language].imageImport[importer.issue()!]}
        alignHref={(id) => surfaceAlignmentHref(props.project.id, props.surface.id, id)}
        selected={props.selected}
        onView={props.onView}
        onMapping={(file) => {
          if (mapping()) startReview(file);
          else void changeMapping(snapshot(file));
        }}
        onReference={(file) => void addReference(file)}
        onDelete={() => startReview()}
        onCancelImport={importer.cancel}
      />
      <Show when={review()} keyed>
        {(request) => (
          <MappingImageDialog
            copy={c()}
            replacement={!!request.file}
            impact={reviewed()?.counts}
            failed={!!reviewed() && !reviewed()?.counts}
            onCancel={() => setReview(undefined)}
            onConfirm={() => {
              const accepted = reviewed();
              if (accepted?.counts) void changeMapping(request, accepted);
            }}
          />
        )}
      </Show>
    </>
  );
}
