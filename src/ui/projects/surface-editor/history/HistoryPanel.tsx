import { createMemo, createSignal, createUniqueId, For, Show } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import {
  captureCheckpoint,
  checkpointLimit,
  restoreCheckpoint,
} from '../../../../platform/projects/assessment-checkpoints';
import type { AssessmentCheckpoint } from '../../../../platform/projects/assessment-checkpoints';
import { sameSource } from '../../../../platform/projects/planar-state';
import type { PlanarSurface } from '../../../../platform/projects/planar-types';
import { control } from '../../../editor/drawing-review/constants';
import { drawingCopy } from '../../../editor/drawing-review/copy';
import type { DrawingReview } from '../../../editor/drawing-review/createDrawingReview';
import type { SurfaceCanvasImage } from '../../../editor/surface-canvas/types';
import { Icon } from '../../../icon/Icon';
import { surfaceCheckpointCopy } from '../../checkpoint-copy';
import { historyControl } from './controls';
import { historyCopy } from './copy';
import { HistoryDialog } from './HistoryDialog';
import { HistoryPreview, type HistoryMaps } from './HistoryPreview';
import { HistoryThumbnail } from './HistoryThumbnail';
import { historyAction, historyIcon, historyRows } from './rows';
import './styles.css';

type Edit = { kind: 'create' } | { kind: 'rename' | 'restore' | 'delete'; id: string };

export function HistoryPanel(props: {
  model: DrawingReview;
  language: Language;
  state?: PlanarSurface;
  image?: SurfaceCanvasImage;
  checkpoints: AssessmentCheckpoint[];
  restoreBlocked: boolean;
  maps?: HistoryMaps;
  save: (checkpoints: AssessmentCheckpoint[], restored?: PlanarSurface) => Promise<boolean>;
}) {
  const c = () => historyCopy[props.language];
  const cp = () => surfaceCheckpointCopy[props.language];
  const draw = () => drawingCopy(props.language);
  const [menu, setMenu] = createSignal<string>();
  const [preview, setPreview] = createSignal<string>();
  const [edit, setEdit] = createSignal<Edit>();
  const [name, setName] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let create!: HTMLButtonElement;
  let panel!: HTMLDivElement;
  const sections = { checkpoints: createUniqueId(), transactions: createUniqueId() };
  const dateFormat = createMemo(
    () => new Intl.DateTimeFormat(props.language, { dateStyle: 'medium', timeStyle: 'short' }),
  );
  const rows = createMemo(() => historyRows(props.model.past(), props.model.future()));
  const full = () => props.checkpoints.length >= checkpointLimit;
  const busy = () => saving() || props.model.busy();
  const find = (id?: string) => props.checkpoints.find((item) => item.id === id);
  const mayRestore = (checkpoint: AssessmentCheckpoint) =>
    !!props.state &&
    sameSource(props.state.source, checkpoint.assessment.source) &&
    !props.restoreBlocked &&
    !full() &&
    !busy();
  const maySubmit = (action: Edit) => {
    if (busy()) return false;
    if (action.kind === 'create') return !!props.state && !full() && !!name().trim();
    const target = find(action.id);
    if (!target) return false;
    if (action.kind === 'restore') return mayRestore(target);
    return action.kind === 'delete' || !!name().trim();
  };
  function open(action: Edit) {
    setName(action.kind === 'rename' ? (find(action.id)?.name ?? '') : '');
    setFailed(false);
    setEdit(action);
  }
  function close() {
    if (!saving()) setEdit(undefined);
  }
  async function submit(action: Edit) {
    if (!maySubmit(action)) return;
    setSaving(true);
    setFailed(false);
    try {
      const checkpoints = props.checkpoints;
      let saved: boolean;
      switch (action.kind) {
        case 'create':
          saved = await props.save([...checkpoints, captureCheckpoint(name(), props.state!)]);
          break;
        case 'rename':
          saved = await props.save(
            checkpoints.map((item) =>
              item.id === action.id ? { ...item, name: name().trim() } : item,
            ),
          );
          break;
        case 'delete':
          saved = await props.save(checkpoints.filter(({ id }) => id !== action.id));
          break;
        case 'restore': {
          const current = props.state!;
          const snapshot = captureCheckpoint(cp().previous, current);
          saved = await props.save(
            [...checkpoints, snapshot],
            restoreCheckpoint(current, find(action.id)!),
          );
          break;
        }
      }
      if (saved) {
        setEdit(undefined);
        setMenu(undefined);
        queueMicrotask(() => {
          const button =
            action.kind === 'create'
              ? create
              : panel.querySelector<HTMLButtonElement>(
                  `[data-checkpoint-actions="${CSS.escape(action.id)}"]`,
                );
          (button ?? create).focus();
        });
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={(element) => (panel = element)} class="surface-history">
      <details open>
        <summary id={sections.checkpoints} data-control-id={historyControl('checkpoints')}>
          {cp().mode}
        </summary>
        <div class="history-section">
          <button
            ref={(element) => (create = element)}
            type="button"
            data-control-id={historyControl('create')}
            disabled={!props.state || full() || busy()}
            onClick={() => open({ kind: 'create' })}
          >
            <Icon name="plus" size={14} /> {c().create}
          </button>
          <Show when={full()}>
            <p role="status">{cp().full}</p>
          </Show>
          <Show when={props.restoreBlocked && props.checkpoints.length}>
            <p>{c().pending}</p>
          </Show>
          <Show when={props.checkpoints.length} fallback={<p>{c().empty}</p>}>
            <ul class="history-list history-checkpoints" aria-labelledby={sections.checkpoints}>
              <For each={props.checkpoints.slice().reverse()}>
                {(item) => (
                  <li>
                    <div class="history-checkpoint">
                      <button
                        type="button"
                        class="history-checkpoint-open"
                        data-control-id={historyControl('preview')}
                        onClick={() => setPreview(item.id)}
                      >
                        <HistoryThumbnail
                          state={item.assessment}
                          image={
                            props.state && sameSource(props.state.source, item.assessment.source)
                              ? props.image
                              : undefined
                          }
                        />
                        <span>
                          <strong>{item.name}</strong>
                          <small>{dateFormat().format(item.createdAt)}</small>
                        </span>
                      </button>
                      <button
                        data-checkpoint-actions={item.id}
                        type="button"
                        class="history-more"
                        aria-label={`${c().actions} · ${item.name}`}
                        aria-expanded={menu() === item.id}
                        data-control-id={historyControl('more')}
                        onClick={() => setMenu(menu() === item.id ? undefined : item.id)}
                      >
                        <Icon name="more" size={16} />
                      </button>
                    </div>
                    <Show when={menu() === item.id}>
                      <div class="history-actions">
                        <For each={['restore', 'rename', 'delete'] as const}>
                          {(kind) => (
                            <button
                              type="button"
                              data-control-id={historyControl(kind)}
                              disabled={kind === 'restore' ? !mayRestore(item) : busy()}
                              onClick={() => open({ kind, id: item.id })}
                            >
                              {c()[kind]}
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </details>
      <details open>
        <summary id={sections.transactions} data-control-id={historyControl('transactions')}>
          {draw().history}
        </summary>
        <div class="history-section">
          <Show when={rows().length} fallback={<p>{c().emptyHistory}</p>}>
            <ol class="history-list history-transactions" aria-labelledby={sections.transactions}>
              <For each={rows()}>
                {(row) => (
                  <li class="history-transaction">
                    <Icon name={historyIcon(row.entry)} size={16} />
                    <span>
                      {{ ...draw(), ...c() }[historyAction(row.entry)]}
                      <Show when={row.undone}>
                        <small> · {c().undone}</small>
                      </Show>
                    </span>
                    <small aria-hidden="true">{row.number}</small>
                  </li>
                )}
              </For>
            </ol>
          </Show>
        </div>
      </details>
      <label class="history-save-mode">
        {draw().modeLabel}
        <select
          data-control-id={control('history.mode')}
          disabled={!props.state || busy()}
          value={props.model.manual() ? 'manual' : 'stroke'}
          onChange={(e) => props.model.setManual(e.currentTarget.value === 'manual')}
        >
          <option value="stroke" selected={!props.model.manual()}>
            {draw().perStroke}
          </option>
          <option value="manual" selected={props.model.manual()}>
            {draw().manual}
          </option>
        </select>
      </label>
      <Show when={find(preview())} keyed>
        {(checkpoint) => (
          <HistoryPreview
            checkpoint={checkpoint}
            checkpoints={props.checkpoints}
            state={props.state}
            image={props.image}
            maps={props.maps}
            language={props.language}
            onClose={() => setPreview(undefined)}
          />
        )}
      </Show>
      <Show when={edit()} keyed>
        {(action) => (
          <HistoryDialog title={c()[action.kind]} onClose={close}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(action);
              }}
            >
              <Show
                when={action.kind === 'create' || action.kind === 'rename'}
                fallback={<p>{action.kind === 'restore' ? cp().restoreHelp : c().deleteHelp}</p>}
              >
                <label>
                  {cp().name}
                  <input
                    data-control-id={historyControl('name')}
                    required
                    maxLength={80}
                    value={name()}
                    disabled={saving()}
                    onInput={(e) => setName(e.currentTarget.value)}
                  />
                </label>
              </Show>
              <Show when={action.kind === 'delete' || action.kind === 'restore'}>
                {action.kind !== 'create' && (
                  <p>
                    <strong>{find(action.id)?.name}</strong>
                  </p>
                )}
              </Show>
              <Show when={failed()}>
                <p role="alert">{c().failed}</p>
              </Show>
              <div class="history-actions">
                <button
                  type="button"
                  data-control-id={historyControl('cancel')}
                  disabled={saving()}
                  onClick={close}
                >
                  {cp().cancel}
                </button>
                <button
                  type="submit"
                  data-control-id={historyControl('confirm')}
                  disabled={!maySubmit(action)}
                >
                  {action.kind === 'restore'
                    ? cp().confirm
                    : action.kind === 'delete'
                      ? c().delete
                      : c().save}
                </button>
              </div>
            </form>
          </HistoryDialog>
        )}
      </Show>
    </div>
  );
}
