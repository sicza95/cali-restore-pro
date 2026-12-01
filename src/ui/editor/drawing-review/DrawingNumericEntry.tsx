import { For, Show, untrack } from 'solid-js';
import type { JSX } from 'solid-js';
import { control } from './constants';
import type { DrawingCopy } from './copy';
import type { DrawingReview } from './createDrawingReview';
import type { DrawingTools } from './createDrawingTools';
import type { Mark } from './types';
import { DrawNumber, DrawToggle } from './DrawingFields';

/**
 * Coordinate fields and point editing for the active tool: the keyboard and assistive-technology
 * path for placing brush dots and path points by number. Renders nothing for select and hand.
 */
export function DrawingNumericEntry(props: {
  model: DrawingReview;
  tools: DrawingTools;
  copy: DrawingCopy;
  reason: string;
  edit?: (mark: Mark) => void;
  change: (update: () => void) => void;
}) {
  const m = untrack(() => props.model);
  const t = untrack(() => props.tools);
  const c = () => props.copy;
  const nodes = () => t.tool() === 'nodes';
  const corners = () => t.tool() === 'shape' && t.shape() !== 'polygon';
  const available = () =>
    !props.reason && (t.brushing() || (t.sketching() && (!nodes() || !!t.sketch().mark)));
  const coordinates = () => (
    <div class="drawing-fields">
      <DrawNumber
        name="place.x"
        label={t.brushing() ? c().x : c().newX}
        value={t.coordinates().x}
        onValue={(x) => t.setCoordinates({ ...t.coordinates(), x })}
      />
      <DrawNumber
        name="place.y"
        label={t.brushing() ? c().y : c().newY}
        value={t.coordinates().y}
        onValue={(y) => t.setCoordinates({ ...t.coordinates(), y })}
      />
    </div>
  );
  const fields = (): JSX.Element => (
    <>
      <Show when={t.brushing()}>
        {coordinates()}
        <button
          type="button"
          data-control-id={control('brush.dot')}
          disabled={!m.contains(t.coordinates())}
          onClick={() => t.stroke([t.coordinates()])}
        >
          {c().addStroke}
        </button>
      </Show>
      <Show when={t.sketching()}>
        {coordinates()}
        <button
          type="button"
          data-control-id={control('point.add')}
          disabled={t.sketch().points.length >= t.maximum()}
          onClick={() => props.change(() => t.addPoint(t.coordinates()))}
        >
          {c().addPoint}
        </button>
        <Show when={t.node()}>
          <label>
            {c().point}
            <select
              data-control-id={control('point.select')}
              value={String(t.sketch().index)}
              onChange={(e) => t.setSketch({ ...t.sketch(), index: Number(e.currentTarget.value) })}
            >
              <For each={t.sketch().points}>
                {(_, index) => <option value={index()}>{index() + 1}</option>}
              </For>
            </select>
          </label>
          <div class="drawing-fields">
            <DrawNumber
              name="point.x"
              label={c().x}
              value={t.node()!.x}
              onValue={(x) => props.change(() => t.updatePoint({ x }))}
            />
            <DrawNumber
              name="point.y"
              label={c().y}
              value={t.node()!.y}
              onValue={(y) => props.change(() => t.updatePoint({ y }))}
            />
          </div>
          <Show when={!corners()}>
            <DrawToggle
              name="point.curve"
              label={c().curve}
              checked={!!t.node()?.handle}
              onValue={(curved) => {
                const { x, y } = t.node()!;
                props.change(() => t.updatePoint({ handle: curved ? { x, y } : undefined }));
              }}
            />
            <Show when={t.node()?.handle}>
              <div class="drawing-fields">
                <DrawNumber
                  name="point.handleX"
                  label={c().handleX}
                  value={t.node()!.handle!.x}
                  onValue={(x) =>
                    props.change(() => t.updatePoint({ handle: { ...t.node()!.handle!, x } }))
                  }
                />
                <DrawNumber
                  name="point.handleY"
                  label={c().handleY}
                  value={t.node()!.handle!.y}
                  onValue={(y) =>
                    props.change(() => t.updatePoint({ handle: { ...t.node()!.handle!, y } }))
                  }
                />
              </div>
            </Show>
          </Show>
          <button
            type="button"
            data-control-id={control('point.delete')}
            disabled={nodes() && t.sketch().points.length <= t.minimum()}
            onClick={() => props.change(t.deletePoint)}
          >
            {c().deletePoint}
          </button>
        </Show>
      </Show>
    </>
  );
  return (
    <>
      <Show when={props.edit && m.layer().marks.length}>
        <label>
          {c().mark}
          <select
            data-control-id={control('point.mark')}
            value={String(t.sketch().mark?.id ?? '')}
            onChange={(event) => {
              const mark = m
                .layer()
                .marks.find(({ id }) => id === Number(event.currentTarget.value));
              event.currentTarget.value = String(t.sketch().mark?.id ?? '');
              if (mark) props.edit?.(mark);
            }}
          >
            <option value="" selected={!t.sketch().mark}>
              —
            </option>
            <For each={m.layer().marks}>
              {(mark, index) => (
                <option value={mark.id} selected={t.sketch().mark?.id === mark.id}>
                  {index() + 1} · {c()[mark.action]}
                </option>
              )}
            </For>
          </select>
        </label>
      </Show>
      <Show when={available()}>{fields()}</Show>
    </>
  );
}
