import { For, Show } from 'solid-js';
import type { JSX } from 'solid-js';
import type { CalibrationAxis, Point } from '../../../platform/projects/planar-types';
import type { Camera } from './camera';
import { lineOnScreen } from './measure-geometry';
import type { MeasureLine } from './measure-geometry';

const axes = ['x', 'y'] as const;

/**
 * The inline length field of each scale line, kept beside the line through the camera. A field
 * hides while its line is being drawn or dragged. Moving it is a transform, so pans stay cheap.
 */
export function MeasureFields(props: {
  camera: Camera | undefined;
  lines: readonly MeasureLine[];
  hidden?: CalibrationAxis;
  field: (axis: CalibrationAxis) => JSX.Element;
}) {
  const place = (axis: CalibrationAxis): Point | undefined => {
    const view = props.camera;
    const line = props.lines.find((row) => row.axis === axis);
    if (!view || !line || props.hidden === axis) return;
    const [[ax, ay], [bx, by]] = lineOnScreen(view, line);
    return [(ax + bx) / 2, (ay + by) / 2];
  };
  return (
    <>
      <For each={axes}>
        {(axis) => (
          <Show when={place(axis)}>
            {(at) => (
              <div
                class="cr-surface-measure-field"
                data-axis={axis}
                style={{ transform: `translate(${at()[0]}px, ${at()[1]}px)` }}
              >
                {props.field(axis)}
              </div>
            )}
          </Show>
        )}
      </For>
    </>
  );
}
