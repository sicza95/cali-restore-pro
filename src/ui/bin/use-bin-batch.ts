import { createSignal, onCleanup } from 'solid-js';
import {
  createBinBatch,
  type BatchAction,
  type BatchExecute,
  type BatchPlan,
  type BatchResult,
  type BatchScope,
} from '../../platform/projects/bin/batch';
import type { BinRow } from './utils';

export type BinBulkHandler = {
  preflight: (action: BatchAction, rows?: readonly BinRow[]) => Promise<BatchPlan>;
  executor: (action: BatchAction) => BatchExecute;
};

export function useBinBatch(
  handlers: () => BinBulkHandler | undefined,
  onSuccess: (ids: ReadonlySet<string>) => void,
) {
  const [dialog, setDialog] = createSignal<{
    action: BatchAction | 'info';
    scope: BatchScope;
    rows: readonly BinRow[];
  }>();
  const [plan, setPlan] = createSignal<BatchPlan>();
  const [error, setError] = createSignal<unknown>();
  const [results, setResults] = createSignal<readonly BatchResult[]>();
  const [running, setRunning] = createSignal(false);
  let batch: ReturnType<typeof createBinBatch> | undefined;
  let active: Promise<void> | undefined;
  let disposed = false;
  /**
   * Closing while a batch runs skips the groups that have not started, as Cancel does. Groups
   * already sent finish in the background and still refresh the Bin; nothing committed is undone.
   */
  const close = () => {
    if (running()) batch?.cancel();
    setDialog(undefined);
    setPlan(undefined);
    setError(undefined);
    setResults(undefined);
    batch = undefined;
  };
  onCleanup(() => {
    disposed = true;
    batch?.cancel();
  });

  async function open(action: BatchAction | 'info', scope: BatchScope, rows: readonly BinRow[]) {
    const handler = handlers();
    if (dialog() || (!handler && action !== 'info')) return;
    const current = { action, scope, rows };
    setDialog(current);
    if (action === 'info' || !handler) return;
    try {
      // A closed batch may still be finishing its started groups: plan on the settled state.
      await active;
      if (disposed || dialog() !== current) return;
      const checked = await handler.preflight(action, scope === 'empty_bin' ? undefined : rows);
      if (disposed || dialog() !== current) return;
      batch = createBinBatch(checked.groups, handler.executor(action));
      setPlan(checked);
    } catch (failure) {
      if (!disposed && dialog() === current) setError(() => failure);
    }
  }

  function run(retry = false) {
    if (!batch || running()) return active;
    active = execute(batch, retry);
    return active;
  }

  async function execute(current: NonNullable<typeof batch>, retry: boolean) {
    setRunning(true);
    setResults(current.results());
    try {
      await current.run((rows) => {
        if (!disposed && batch === current) setResults(rows);
      }, retry);
      const ids = new Set(
        current
          .results()
          .flatMap(({ group, status }) =>
            status === 'succeeded' ? group.effects.map(({ deletionId }) => deletionId) : [],
          ),
      );
      if (!disposed && ids.size) onSuccess(ids);
    } finally {
      if (!disposed) setRunning(false);
      active = undefined;
    }
  }

  return { dialog, plan, error, results, running, open, close, run, cancel: () => batch?.cancel() };
}
