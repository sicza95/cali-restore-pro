import { createSignal, For, Show, type Component } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import type { Language } from '../../../../platform/i18n/language';
import type { AssessmentCheckpoint } from '../../../../platform/projects/assessment-checkpoints';
import { migrateCalibrationInput } from '../../../../platform/projects/planar-calibration';
import { samePreparation } from '../../../../platform/projects/planar-preparation';
import { sameSource } from '../../../../platform/projects/planar-state';
import type { PlanarSurface } from '../../../../platform/projects/planar-types';
import type { SurfaceCanvasImage } from '../../../editor/surface-canvas/types';
import { surfaceCheckpointCopy } from '../../checkpoint-copy';
import { historyCopy } from './copy';
import { HistoryDialog } from './HistoryDialog';
import { HistoryThumbnail } from './HistoryThumbnail';
import { historyControl } from './controls';

export type HistoryMaps = Component<{
  primary: PlanarSurface;
  other?: PlanarSurface;
  label: string;
  otherLabel?: string;
}>;

const calibration = ({ calibration, frame }: PlanarSurface) =>
  calibration && {
    input: migrateCalibrationInput(calibration.input),
    current: calibration.frameRevision === frame.revision,
  };

export function HistoryPreview(props: {
  checkpoint: AssessmentCheckpoint;
  checkpoints: AssessmentCheckpoint[];
  state?: PlanarSurface;
  image?: SurfaceCanvasImage;
  maps?: HistoryMaps;
  language: Language;
  onClose: () => void;
}) {
  const c = () => surfaceCheckpointCopy[props.language];
  const copy = () => historyCopy[props.language];
  const [compare, setCompare] = createSignal('');
  const primary = () => props.checkpoint.assessment;
  const entries = () => [
    ...(props.state ? [{ id: 'current', name: c().current, assessment: props.state }] : []),
    ...props.checkpoints.filter(({ id }) => id !== props.checkpoint.id),
  ];
  const other = () => entries().find(({ id }) => id === compare());
  const comparable = () => {
    const state = other()?.assessment;
    return state && sameSource(primary().source, state.source) ? state : undefined;
  };
  const sourceImage = (state: PlanarSurface) =>
    props.state && sameSource(props.state.source, state.source) ? props.image : undefined;

  return (
    <HistoryDialog title={copy().preview} onClose={props.onClose} wide>
      <div class="history-preview-header">
        <label>
          {c().compare}
          <select
            data-control-id={historyControl('compare')}
            onChange={(e) => setCompare(e.currentTarget.value)}
          >
            <option value="">—</option>
            <For each={entries()}>{(entry) => <option value={entry.id}>{entry.name}</option>}</For>
          </select>
        </label>
        <button
          type="button"
          data-control-id={historyControl('close')}
          onClick={() => props.onClose()}
        >
          {copy().close}
        </button>
      </div>
      <Show when={other() && !comparable()}>
        <p role="status">{c().incompatible}</p>
      </Show>
      <Show
        when={props.maps}
        fallback={
          <div class="checkpoint-maps">
            <figure class="checkpoint-figure">
              <figcaption>{props.checkpoint.name}</figcaption>
              <HistoryThumbnail state={primary()} image={sourceImage(primary())} large />
            </figure>
            <Show when={comparable()}>
              {(state) => (
                <figure class="checkpoint-figure">
                  <figcaption>{other()?.name}</figcaption>
                  <HistoryThumbnail state={state()} image={sourceImage(state())} large />
                </figure>
              )}
            </Show>
          </div>
        }
      >
        {(maps) => (
          <Dynamic
            component={maps()}
            primary={primary()}
            other={comparable()}
            label={props.checkpoint.name}
            otherLabel={other()?.name}
          />
        )}
      </Show>
      <Show when={comparable()}>
        {(state) => (
          <div class="history-preview-differences">
            <Show when={!samePreparation(primary().frame.input, state().frame.input)}>
              <p>{c().cropChanged}</p>
            </Show>
            <Show
              when={JSON.stringify(calibration(primary())) !== JSON.stringify(calibration(state()))}
            >
              <p>{c().calibrationChanged}</p>
            </Show>
          </div>
        )}
      </Show>
    </HistoryDialog>
  );
}
