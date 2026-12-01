import { Match, Switch } from 'solid-js';
import type { Language } from '../../../platform/i18n/language';
import type { Units } from '../../../platform/projects/types';
import type { DrawingCopy } from '../../editor/drawing-review/copy';
import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import type { DrawingTools } from '../../editor/drawing-review/createDrawingTools';
import { BrushBar, BrushRail } from '../../editor/surface-editor/brush-mode/BrushControls';
import type { BrushMode } from '../../editor/surface-editor/brush-mode/createBrushMode';
import { CropActions } from '../../editor/surface-editor/crop-mode/CropControls';
import type { MeasureDraft } from '../../editor/surface-editor/measure-mode/createMeasureDraft';
import { MeasureBar } from '../../editor/surface-editor/measure-mode/MeasureControls';
import type { PenMode } from '../../editor/surface-editor/pen-mode/createPenMode';
import { NumericDrawing } from '../../editor/surface-editor/pen-mode/NumericDrawing';
import { PenBar, PenRail } from '../../editor/surface-editor/pen-mode/PenControls';
import type { SurfaceEditorMode } from '../../editor/surface-editor/types';
import type { createCropMode } from './createCropMode';

type Shared = {
  language: Language;
  mode: SurfaceEditorMode;
  /** False until the surface has an assessment to edit. */
  ready: boolean;
  tools: DrawingTools;
  model: DrawingReview;
  brush: BrushMode;
  pen: PenMode;
};

/** The active mode's tools at the left edge. */
export function ModeRail(props: Shared) {
  return (
    <Switch>
      <Match when={props.ready && props.mode === 'brush'}>
        <BrushRail language={props.language} brush={props.brush} disabled={props.model.busy()} />
      </Match>
      <Match when={props.ready && props.mode === 'pen'}>
        <PenRail language={props.language} pen={props.pen} disabled={props.model.busy()} />
      </Match>
    </Switch>
  );
}

/** The active mode's contextual bar under the top bar. */
export function ModeBar(
  props: Shared & {
    drawCopy: DrawingCopy;
    drawReason: string;
    crop: ReturnType<typeof createCropMode>;
    measure: MeasureDraft;
    system: Units | null;
    inherited: Units;
    onSystem: (system: Units | null) => void;
    measureHelp: string;
    penHelp: string;
  },
) {
  const crop = () => props.crop;
  return (
    <Switch>
      <Match when={props.ready && props.mode === 'measure'}>
        <MeasureBar
          language={props.language}
          draft={props.measure}
          system={props.system}
          inherited={props.inherited}
          onSystem={props.onSystem}
          helpId={props.measureHelp}
        />
      </Match>
      <Match when={props.ready && props.mode === 'brush'}>
        <div class="surface-drawing-mode-bar">
          <BrushBar
            language={props.language}
            brush={props.brush}
            tools={props.tools}
            model={props.model}
            drawCopy={props.drawCopy}
            disabled={props.model.busy()}
          />
          <NumericDrawing
            model={props.model}
            tools={props.tools}
            copy={props.drawCopy}
            reason={props.drawReason}
          />
        </div>
      </Match>
      <Match when={props.ready && props.mode === 'pen'}>
        <div class="surface-drawing-mode-bar">
          <PenBar
            language={props.language}
            pen={props.pen}
            tools={props.tools}
            disabled={props.model.busy()}
            helpId={props.penHelp}
          />
          <NumericDrawing
            model={props.model}
            tools={props.tools}
            copy={props.drawCopy}
            reason={props.drawReason}
            pen={props.pen}
          />
        </div>
      </Match>
      <Match when={crop().source()}>
        {(source) => (
          <CropActions
            language={props.language}
            input={crop().input()!}
            source={source()}
            edit={crop().draft.edit}
            busy={crop().draft.busy()}
            panelOpen={crop().adjustments()}
            togglePanel={() => crop().setAdjustments(true)}
            apply={() => void crop().finish('apply')}
            discard={() => void crop().finish('discard')}
          />
        )}
      </Match>
    </Switch>
  );
}
