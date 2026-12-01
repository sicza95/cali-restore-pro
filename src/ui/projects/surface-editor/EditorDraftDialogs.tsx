import { Show, untrack } from 'solid-js';
import { CropLeaveDialog } from '../../editor/surface-editor/crop-mode/CropLeaveDialog';
import { penControl } from '../../editor/surface-editor/pen-mode/PenControls';
import { penCopy } from '../../editor/surface-editor/pen-mode/copy';
import type { PenMode } from '../../editor/surface-editor/pen-mode/createPenMode';
import type { Language } from '../../../platform/i18n/language';
import type { DrawingCopy } from '../../editor/drawing-review/copy';
import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import { ResolveDrawingDraft } from '../../editor/drawing-review/DrawingHistory';
import { layerName } from '../../editor/drawing-review/layer-name';
import type { createCropMode } from './createCropMode';

export function EditorDraftDialogs(props: {
  language: Language;
  crop: ReturnType<typeof createCropMode>;
  pen: PenMode;
  model: DrawingReview;
  copy: DrawingCopy;
}) {
  const crop = untrack(() => props.crop);
  const pen = untrack(() => props.pen);
  return (
    <>
      <CropLeaveDialog
        language={props.language}
        open={!!crop.leaving()}
        busy={crop.draft.busy()}
        failed={crop.draft.failed()}
        apply={() => void crop.finish('apply', crop.leaving()?.next)}
        discard={() => void crop.finish('discard', crop.leaving()?.next)}
        stay={crop.stay}
      />
      <CropLeaveDialog
        language={props.language}
        open={!!pen.leaving()}
        busy={props.model.busy()}
        failed={false}
        message={penCopy[props.language].leave}
        control={penControl}
        apply={() => void pen.settle('apply')}
        discard={() => void pen.settle('discard')}
        stay={pen.stay}
      />
      <Show when={pen.resolving()}>
        <ResolveDrawingDraft
          copy={props.copy}
          layer={layerName(props.model.layer(), props.copy)}
          canCommit={!!props.model.draft()?.pending.length && !props.model.blocked()}
          onChoice={(choice) => void pen.resolve(choice)}
        />
      </Show>
    </>
  );
}
