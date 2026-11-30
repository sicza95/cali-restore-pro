import { createMemo, createSignal } from 'solid-js';
import {
  convertCalibrationUnit,
  defaultScaleLine,
  metres,
  migrateCalibrationInput,
  preparedSpan,
  resolveCalibration,
} from '../../../../platform/projects/planar-calibration';
import { calibrate } from '../../../../platform/projects/planar-state';
import type {
  CalibrationAxis,
  CalibrationAxisInput,
  CalibrationInput,
  LengthUnit,
  PlanarSurface,
} from '../../../../platform/projects/planar-types';
import { photoHistory, recordHistory } from '../../../../platform/projects/surface-journal';
import type { SurfaceJournal } from '../../../../platform/projects/surface-journal';
import type { MeasureLine } from '../../surface-canvas/measure-geometry';

const axes = ['x', 'y'] as const;

type Options = {
  state: () => PlanarSurface | undefined;
  journal: () => SurfaceJournal | undefined;
  save: (journal: SurfaceJournal, state?: PlanarSurface) => Promise<boolean>;
  busy: () => boolean;
  defaultUnit: () => LengthUnit;
};

/**
 * Measure mode's model. Each axis is calibrated by its own scale line or typed size. A new line
 * waits locally for its length; every applied change is one "Applied scale" history entry.
 */
export function createMeasureDraft(options: Options) {
  const [draft, setDraft] = createSignal<MeasureLine>();
  const [selected, select] = createSignal<CalibrationAxis>();
  const [chosenUnit, chooseUnit] = createSignal<LengthUnit>();
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<'invalid' | 'save'>();

  const input = createMemo(() => {
    const calibration = options.state()?.calibration;
    return calibration && migrateCalibrationInput(calibration.input);
  });
  const unit = () => input()?.unit ?? chosenUnit() ?? options.defaultUnit();
  const axisInput = (axis: CalibrationAxis) => input()?.[axis];
  const lines = createMemo(() =>
    axes.flatMap((axis): MeasureLine[] => {
      const local = draft();
      if (local?.axis === axis) return [local];
      const value = axisInput(axis);
      return value?.method === 'line' ? [{ axis, endpoints: value.endpoints }] : [];
    }),
  );
  /** The physical width and height of the prepared crop in the current unit. */
  const sizes = createMemo(() => {
    const state = options.state();
    const current = input();
    if (!state || !current) return {};
    try {
      const resolved = resolveCalibration(state.frame, current);
      if (!resolved) return {};
      const { width, height } = preparedSpan(state.frame);
      const per = metres[current.unit];
      return { x: (width * resolved.scale[0]) / per, y: (height * resolved.scale[1]) / per };
    } catch {
      return {};
    }
  });
  const busy = () => saving() || options.busy() || !options.journal() || !options.state();
  /** True when the axis is measured by a line, so its typed size is read-only. */
  const fromLine = (axis: CalibrationAxis) =>
    draft()?.axis === axis || axisInput(axis)?.method === 'line';

  async function commit(next: CalibrationInput) {
    const state = options.state();
    const journal = options.journal();
    if (!state || !journal || busy()) return false;
    let after: PlanarSurface;
    try {
      after = calibrate(state, next);
    } catch {
      setError('invalid');
      return false;
    }
    setSaving(true);
    setError(undefined);
    try {
      const saved = await options.save(
        recordHistory(journal, photoHistory(state, after, 'appliedScale')),
        after,
      );
      if (!saved) setError('save');
      return saved;
    } catch {
      setError('save');
      return false;
    } finally {
      setSaving(false);
    }
  }

  function withAxis(axis: CalibrationAxis, value?: CalibrationAxisInput): CalibrationInput {
    const current = input();
    const next = { x: current?.x, y: current?.y, [axis]: value };
    return {
      method: 'axes',
      unit: unit(),
      ...(next.x && { x: next.x }),
      ...(next.y && { y: next.y }),
    };
  }

  const positive = (value: number) => Number.isFinite(value) && value > 0;

  return {
    lines,
    selected,
    select,
    unit,
    sizes,
    fromLine,
    busy,
    saving,
    error,
    pending: () => !!draft(),
    /** The length typed for an axis, or undefined while its new line waits for one. */
    length: (axis: CalibrationAxis) =>
      draft()?.axis === axis ? undefined : axisInput(axis)?.length,
    /** A line drawn or moved on the canvas. A new line replaces the line of its direction. */
    line(line: MeasureLine, created: boolean) {
      setError(undefined);
      select(line.axis);
      const current = axisInput(line.axis);
      if (created || draft()?.axis === line.axis || current?.method !== 'line') {
        setDraft(line);
        return;
      }
      void commit(withAxis(line.axis, { ...current, endpoints: line.endpoints }));
    },
    /** A line added from the toolbar, across the middle of the crop. */
    add(axis: CalibrationAxis) {
      const state = options.state();
      if (!state) return;
      setError(undefined);
      select(axis);
      setDraft({ axis, endpoints: defaultScaleLine(state.frame, axis) });
    },
    async setLength(axis: CalibrationAxis, length: number) {
      if (!positive(length)) {
        setError('invalid');
        return false;
      }
      const local = draft();
      const current = axisInput(axis);
      const endpoints =
        local?.axis === axis
          ? local.endpoints
          : current?.method === 'line'
            ? current.endpoints
            : undefined;
      if (!endpoints) return false;
      const applied = await commit(withAxis(axis, { method: 'line', length, endpoints }));
      if (applied && draft()?.axis === axis) setDraft(undefined);
      return applied;
    },
    /** A typed size for an axis that has no line; an empty value removes it. */
    setSize(axis: CalibrationAxis, length?: number) {
      if (length !== undefined && !positive(length)) {
        setError('invalid');
        return Promise.resolve(false);
      }
      return commit(withAxis(axis, length ? { method: 'dimension', length } : undefined));
    },
    /** Removes the selected line: a waiting line is dropped, an applied one is a history entry. */
    async remove(axis = selected()) {
      if (!axis || busy()) return false;
      select(undefined);
      if (draft()?.axis === axis) {
        setDraft(undefined);
        return true;
      }
      if (axisInput(axis)?.method !== 'line') return false;
      return commit(withAxis(axis));
    },
    /** Changing the unit converts the stored lengths. */
    async setUnit(next: LengthUnit) {
      const current = input();
      chooseUnit(next);
      if (current && current.unit !== next) return commit(convertCalibrationUnit(current, next));
      return true;
    },
    discard() {
      setDraft(undefined);
      select(undefined);
      setError(undefined);
    },
  };
}

export type MeasureDraft = ReturnType<typeof createMeasureDraft>;
