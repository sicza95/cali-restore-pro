import { Show } from 'solid-js';
import type { DrawingCopy } from '../../drawing-review/copy';
import type { DrawingReview } from '../../drawing-review/createDrawingReview';
import type { DrawingTools } from '../../drawing-review/createDrawingTools';
import { DrawingNumericEntry } from '../../drawing-review/DrawingNumericEntry';
import type { Mark, Sketch } from '../../drawing-review/types';
import { surfaceEditorControl } from '../constants';

export function NumericDrawing(props: {
  model: DrawingReview;
  tools: DrawingTools;
  copy: DrawingCopy;
  reason: string;
  pen?: { edit: (mark: Mark) => void; record: (sketch: Sketch) => void; created: () => void };
}) {
  return (
    <details class="brush-settings numeric-drawing">
      <summary data-control-id={surfaceEditorControl('draw.numeric')}>
        {props.copy.numericEntry}
      </summary>
      <div class="brush-settings-panel cr-glass">
        <Show when={!props.reason} fallback={<p role="status">{props.reason}</p>}>
          <DrawingNumericEntry
            model={props.model}
            tools={props.tools}
            copy={props.copy}
            reason={props.reason}
            edit={props.pen?.edit}
            change={(update) => {
              props.pen?.record(props.tools.sketch());
              update();
              if (props.tools.sketch().points.length === props.tools.maximum())
                props.pen?.created();
            }}
          />
        </Show>
      </div>
    </details>
  );
}
