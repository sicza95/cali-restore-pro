import { hasDrafts, recordHistory } from '../../../../platform/projects/surface-journal';
import type { DrawingReview } from '../../../editor/drawing-review/createDrawingReview';
import type { SurfaceCanvasImage } from '../../../editor/surface-canvas/types';
import type { createSurfaceWorkspaceData } from '../../createSurfaceWorkspaceData';
import type { SurfaceWorkspaceProps } from '../../surface-workspace-types';
import { HistoryPanel } from './HistoryPanel';
import { ProjectCheckpointMaps } from './ProjectCheckpointMaps';

export function SurfaceHistoryPanel(props: {
  workspace: SurfaceWorkspaceProps;
  data: ReturnType<typeof createSurfaceWorkspaceData>;
  model: DrawingReview;
  state: Parameters<typeof HistoryPanel>[0]['state'];
  image?: SurfaceCanvasImage;
  pending: boolean;
  imperial: boolean;
}) {
  const workspace = () => props.workspace;
  const restoreBlocked = () => {
    const journal = props.data.recovery.journal();
    return props.pending || !journal || hasDrafts(journal) || !!journal.cropDraft;
  };
  return (
    <HistoryPanel
      model={props.model}
      language={workspace().language}
      state={props.state}
      image={props.image}
      checkpoints={workspace().surface.checkpoints ?? []}
      restoreBlocked={restoreBlocked()}
      maps={(view) => (
        <ProjectCheckpointMaps
          {...view}
          vault={workspace().vault}
          project={workspace().project.id}
          language={workspace().language}
          imperial={props.imperial}
        />
      )}
      save={(checkpoints, restored) => {
        const { saveSurface, withAssessment, recovery } = props.data;
        if (!restored) return workspace().onRun(() => saveSurface({ checkpoints }));
        const current = props.state;
        const journal = recovery.journal();
        if (!current || !journal || restoreBlocked()) return Promise.resolve(false);
        return recovery.save(
          recordHistory(journal, {
            action: 'checkpointChange',
            checkpoint: { before: current, after: restored },
          }),
          restored,
          (next, write) => saveSurface({ ...withAssessment(next), checkpoints }, undefined, write),
        );
      }}
    />
  );
}
