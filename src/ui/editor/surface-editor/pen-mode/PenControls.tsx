import { For, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import { Icon } from '../../../icon/Icon';
import type { DrawingTools } from '../../drawing-review/createDrawingTools';
import type { SketchEditMode } from '../../surface-canvas/createSketchCanvas';
import { brushSize } from '../brush-mode/createBrushMode';
import { surfaceEditorControl } from '../constants';
import { penCopy } from './copy';
import type { PenKind, PenMode } from './createPenMode';
import '../brush-mode/styles.css';
import './styles.css';

export const penControl = (key: string) => surfaceEditorControl(`pen.${key}`);

const railTools = [
  { id: 'pen', icon: 'pen', key: 'P' },
  { id: 'rectangle', icon: 'square' },
  { id: 'ellipse', icon: 'circle' },
  { id: 'line', icon: 'line' },
] as const satisfies readonly { id: PenKind; icon: string; key?: string }[];
const editModes = [
  'points',
  'move',
  'handles',
  'single',
] as const satisfies readonly SketchEditMode[];

/** Pen, rectangle, ellipse and line on the left edge. */
export function PenRail(props: { language: Language; pen: PenMode; disabled: boolean }) {
  const c = () => penCopy[props.language];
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
            data-control-id={penControl(`tool.${tool.id}`)}
            aria-pressed={props.pen.kind() === tool.id}
            aria-label={c()[tool.id]}
            aria-keyshortcuts={'key' in tool ? tool.key : undefined}
            title={'key' in tool ? `${c()[tool.id]} (${tool.key})` : c()[tool.id]}
            disabled={props.disabled}
            onClick={() => props.pen.select(tool.id)}
          >
            <Icon name={tool.icon} />
          </button>
        )}
      </For>
    </div>
  );
}

/**
 * The path bar: Add or Remove, the edit mode, the line width for lines, point actions, and Apply
 * and Discard while a sketch exists.
 */
export function PenBar(props: {
  language: Language;
  pen: PenMode;
  tools: DrawingTools;
  disabled: boolean;
  helpId: string;
}) {
  const c = () => penCopy[props.language];
  const t = () => props.tools;
  const sketch = () => t().sketch();
  const pathTool = () => t().tool() === 'pen' || t().tool() === 'nodes';
  const toggle = (pressed: boolean) => (pressed ? 'true' : 'false');
  return (
    <div class="brush-bar pen-bar cr-glass" role="group" aria-label={c().bar}>
      <div class="pen-group" role="group" aria-label={c().operation}>
        <For each={['add', 'subtract', 'replace'] as const}>
          {(operation) => (
            <button
              type="button"
              data-control-id={penControl(`operation.${operation}`)}
              aria-pressed={toggle(t().operation() === operation)}
              disabled={props.disabled || t().tool() === 'nodes'}
              onClick={() => t().setOperation(operation)}
            >
              {c()[operation]}
            </button>
          )}
        </For>
      </div>
      <div class="pen-group" role="group" aria-label={c().edit}>
        <For each={editModes}>
          {(mode) => (
            <button
              type="button"
              data-control-id={penControl(`edit.${mode}`)}
              aria-pressed={toggle(props.pen.editMode() === mode)}
              aria-describedby={props.helpId}
              disabled={props.disabled}
              onClick={() => props.pen.setEditMode(mode)}
            >
              {c()[mode]}
            </button>
          )}
        </For>
      </div>
      <Show when={props.pen.kind() === 'line'}>
        <label class="pen-line-width">
          <span>{c().lineWidth}</span>
          <input
            type="number"
            class="brush-size-number"
            data-control-id={penControl('line.width')}
            min={brushSize.min}
            max={brushSize.max}
            step={brushSize.step}
            value={t().lineWidth()}
            disabled={props.disabled}
            onChange={(event) => {
              const value = event.currentTarget.valueAsNumber;
              if (Number.isFinite(value))
                t().setLineWidth(Math.min(brushSize.max, Math.max(brushSize.min, value)));
              event.currentTarget.value = String(t().lineWidth());
            }}
          />
        </label>
      </Show>
      <Show when={sketch().points.length}>
        <button
          type="button"
          data-control-id={penControl('point.delete')}
          disabled={props.disabled}
          onClick={() => props.pen.deletePoint()}
        >
          {c().deletePoint}
        </button>
        <Show when={pathTool() && sketch().points.length >= 3}>
          <button
            type="button"
            data-control-id={penControl('path.close')}
            aria-pressed={toggle(sketch().closed)}
            disabled={props.disabled}
            onClick={() => props.pen.toggleClosed()}
          >
            {sketch().closed ? c().open : c().close}
          </button>
        </Show>
        <div class="brush-draft-actions">
          <button
            type="button"
            data-control-id={penControl('discard')}
            disabled={props.disabled}
            onClick={() => props.pen.discard()}
          >
            {c().discard}
          </button>
          <button
            type="button"
            class="brush-apply"
            data-control-id={penControl('apply')}
            disabled={props.disabled || !t().valid()}
            onClick={() => void props.pen.apply()}
          >
            {c().apply}
          </button>
        </div>
      </Show>
    </div>
  );
}
