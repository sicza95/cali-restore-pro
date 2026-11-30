import { For, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import { Icon } from '../../../icon/Icon';
import type { DrawingCopy } from '../../drawing-review/copy';
import type { DrawingReview } from '../../drawing-review/createDrawingReview';
import type { DrawingTools } from '../../drawing-review/createDrawingTools';
import { DrawNumber, DrawToggle } from '../../drawing-review/DrawingFields';
import type { BrushOptions } from '../../drawing-review/types';
import { surfaceEditorControl } from '../constants';
import { brushCopy } from './copy';
import { brushSize } from './createBrushMode';
import type { BrushMode, BrushTool } from './createBrushMode';
import './styles.css';

export const brushControl = (key: string) => surfaceEditorControl(`brush.${key}`);

const railTools = [
  { id: 'brush', icon: 'brush', key: 'B' },
  { id: 'eraser', icon: 'eraser', key: 'E' },
] as const satisfies readonly { id: BrushTool; icon: string; key: string }[];

/** Brush and Eraser on the left edge, where the tools stay in every orientation. */
export function BrushRail(props: { language: Language; brush: BrushMode; disabled: boolean }) {
  const c = () => brushCopy[props.language];
  return (
    <div
      class="brush-rail cr-glass"
      role="toolbar"
      aria-orientation="vertical"
      aria-label={c().tools}
    >
      <For each={railTools}>
        {(tool) => (
          <button
            type="button"
            data-control-id={brushControl(`tool.${tool.id}`)}
            aria-pressed={props.brush.current() === tool.id}
            aria-label={c()[tool.id]}
            aria-keyshortcuts={tool.key}
            title={`${c()[tool.id]} (${tool.key})`}
            disabled={props.disabled}
            onClick={() => props.brush.select(tool.id)}
          >
            <Icon name={tool.icon} />
          </button>
        )}
      </For>
    </div>
  );
}

/**
 * The brush's contextual bar: the active tool's size as a slider and a number, its options behind a
 * settings button, and Apply and Discard while marks wait in a manual-commit draft.
 */
export function BrushBar(props: {
  language: Language;
  brush: BrushMode;
  tools: DrawingTools;
  model: DrawingReview;
  drawCopy: DrawingCopy;
  disabled: boolean;
}) {
  const c = () => brushCopy[props.language];
  const d = () => props.drawCopy;
  const options = () => props.tools.brush();
  const setOption = (changes: Partial<BrushOptions>) =>
    props.tools.setBrush({ ...options(), ...changes });
  const pending = () => (props.model.draft()?.pending.length ?? 0) > 0;
  const label = () => `${c().size} · ${c()[props.brush.current()]}`;
  return (
    <div class="brush-bar cr-glass" role="group" aria-label={c().bar}>
      <span class="brush-size-label">{label()}</span>
      <span class="brush-size-range" aria-hidden="true">
        {brushSize.min}
      </span>
      <input
        type="range"
        class="brush-size-slider"
        data-control-id={brushControl('size.slider')}
        aria-label={label()}
        min={brushSize.min}
        max={brushSize.max}
        step={brushSize.step}
        value={props.brush.size()}
        disabled={props.disabled}
        onInput={(event) => props.brush.setSize(event.currentTarget.valueAsNumber)}
      />
      <span class="brush-size-range" aria-hidden="true">
        {brushSize.max}
      </span>
      <input
        type="number"
        class="brush-size-number"
        data-control-id={brushControl('size.number')}
        aria-label={label()}
        min={brushSize.min}
        max={brushSize.max}
        step={brushSize.step}
        value={props.brush.size()}
        disabled={props.disabled}
        onChange={(event) => {
          props.brush.setSize(event.currentTarget.valueAsNumber);
          event.currentTarget.value = String(props.brush.size());
        }}
      />
      <details class="brush-settings">
        <summary
          data-control-id={brushControl('settings')}
          aria-label={c().settings}
          title={c().settings}
        >
          <Icon name="settings" />
        </summary>
        <div class="brush-settings-panel cr-glass">
          <DrawToggle
            name="brush.pressure"
            label={d().pressure}
            checked={options().pressure}
            onValue={(pressure) => setOption({ pressure })}
          />
          <DrawToggle
            name="brush.stabilize"
            label={d().stabilize}
            checked={options().stabilize}
            onValue={(stabilize) => setOption({ stabilize })}
          />
          <Show when={options().stabilize}>
            <DrawNumber
              name="brush.strength"
              label={d().strength}
              value={options().strength}
              onValue={(strength) => setOption({ strength })}
            />
          </Show>
          <DrawToggle
            name="brush.outline"
            label={d().brushOutline}
            checked={options().outline}
            onValue={(outline) => setOption({ outline })}
          />
          <DrawToggle
            name="brush.finger"
            label={d().finger}
            checked={options().finger}
            onValue={(finger) => setOption({ finger })}
          />
        </div>
      </details>
      <Show when={pending()}>
        <div class="brush-draft-actions">
          <button
            type="button"
            data-control-id={brushControl('discard')}
            disabled={props.model.busy()}
            onClick={() => void props.model.discardDraft()}
          >
            {c().discard}
          </button>
          <button
            type="button"
            class="brush-apply"
            data-control-id={brushControl('apply')}
            disabled={props.model.busy()}
            onClick={() => void props.model.commitDraft()}
          >
            {c().apply}
          </button>
        </div>
      </Show>
    </div>
  );
}
