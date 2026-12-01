import type { Language } from '../../../../platform/i18n/language';
import type { LengthUnit, PlanarSurface } from '../../../../platform/projects/planar-types';
import type { ProjectWorkPhase } from '../../../../platform/projects/work-phases';
import type { LocalVault } from '../../../../platform/vault/vault';
import type { DrawingCopy } from '../../../editor/drawing-review/copy';
import type { DrawingReview } from '../../../editor/drawing-review/createDrawingReview';

export type LayersPanelProps = {
  model: DrawingReview;
  copy: DrawingCopy;
  language: Language;
  state: PlanarSurface | undefined;
  workPhases?: readonly ProjectWorkPhase[];
  unit: LengthUnit;
  vault?: LocalVault;
};
