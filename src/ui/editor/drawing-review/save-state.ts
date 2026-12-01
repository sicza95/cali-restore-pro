import type { SurfaceJournal } from '../../../platform/projects/surface-journal';
import type { SaveState } from '../../controls/save-status/types';
import type { DrawingReview } from './createDrawingReview';

/** A recovery conflict needs the owner's action, so it reads as an error, not as saving. */
export function drawingSaveState(model: DrawingReview, journal?: SurfaceJournal): SaveState {
  if (model.failed() || journal?.conflict) return 'error';
  if (model.busy()) return 'saving';
  if (Object.values(model.drafts()).some((draft) => draft.pending.length)) return 'draft';
  return 'saved';
}
