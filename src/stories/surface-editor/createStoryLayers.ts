import { createSignal } from 'solid-js';
import { commitDrawing } from '../../platform/projects/drawing-state';
import { defaultPhaseId } from '../../platform/projects/layer-purpose';
import { calibrate, newPlanarSurface } from '../../platform/projects/planar-state';
import { rect } from '../../platform/projects/planar-transform';
import { emptyJournal } from '../../platform/projects/surface-journal';
import { migrateLayer } from '../../platform/projects/layer-purpose';
import type { ProjectWorkPhase } from '../../platform/projects/work-phases';
import { newLayer } from '../../ui/editor/drawing-review/constants';
import { createDrawingReview } from '../../ui/editor/drawing-review/createDrawingReview';
import { storedLayers } from '../../ui/editor/drawing-review/drawing-document';

export function createStoryLayers() {
  const source = { id: 'story-photo', width: 1200, height: 800, embeddedPreview: false };
  const surface = 'story-surface';
  const phase = defaultPhaseId(surface, source.id, '2');
  const [workPhases, setWorkPhases] = createSignal<ProjectWorkPhase[]>([
    { id: phase, name: 'Cleaning' },
    { id: 'consolidation', name: 'Consolidation' },
  ]);
  const base = calibrate(newPlanarSurface(source), {
    method: 'dimensions',
    unit: 'm',
    width: 3,
    height: 2,
  });
  const [state, setState] = createSignal(
    commitDrawing(
      base,
      storedLayers(
        [
          newLayer(1, 'master'),
          {
            ...newLayer(2, 'phase'),
            name: 'Cleaning',
            purpose: 'treatment',
            workPhase: phase,
            base: [rect([0, 0, 600, 500])],
          },
          {
            ...newLayer(3, 'damage'),
            name: 'Pigment loss',
            purpose: 'condition',
            base: [rect([300, 200, 450, 300])],
          },
        ],
        source,
      ),
    ),
  );
  const [journal, setJournal] = createSignal(emptyJournal());
  const model = createDrawingReview({
    state,
    journal,
    save: async (next, assessment) => {
      setJournal(next);
      if (assessment?.drawing) {
        const drawing = assessment.drawing.map((row) =>
          migrateLayer(row, surface, source.id, row.key ?? String(row.id)),
        );
        const phases = new Map(workPhases().map((row) => [row.id, row]));
        for (const row of drawing) {
          if (row.workPhase && !phases.has(row.workPhase))
            phases.set(row.workPhase, { id: row.workPhase, name: row.name });
        }
        setWorkPhases([...phases.values()]);
        setState(commitDrawing(assessment, drawing));
      }
      return true;
    },
    busy: () => false,
    region: () => undefined,
  });
  return { model, state, workPhases };
}
