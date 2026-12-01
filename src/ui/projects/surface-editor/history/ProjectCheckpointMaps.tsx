import { createEffect, createSignal, onCleanup } from 'solid-js';
import type { Language } from '../../../../platform/i18n/language';
import type { CheckpointComparison } from '../../../../platform/projects/checkpoint.worker';
import type { LocalVault } from '../../../../platform/vault/vault';
import { CheckpointMaps } from '../../CheckpointMaps';
import { surfaceCheckpointCopy } from '../../checkpoint-copy';
import { surfaceCopy } from '../../surface-copy';
import { CheckpointQuantities } from './CheckpointQuantities';
import type { HistoryMaps } from './HistoryPreview';
import '../../checkpoint-maps.css';

export function ProjectCheckpointMaps(
  props: Parameters<HistoryMaps>[0] & {
    language: Language;
    vault: LocalVault;
    project: string;
    imperial: boolean;
  },
) {
  const c = () => surfaceCheckpointCopy[props.language];
  const [result, setResult] = createSignal<CheckpointComparison | null>();
  createEffect(() => {
    const primary = props.primary;
    const other = props.other;
    setResult(undefined);
    let worker: Worker;
    try {
      worker = new Worker(
        new URL('../../../../platform/projects/checkpoint.worker.ts', import.meta.url),
        { type: 'module' },
      );
    } catch {
      setResult(null);
      return;
    }
    const finish = (value: CheckpointComparison | null) => {
      worker.terminate();
      clearTimeout(timer);
      setResult(value);
    };
    const timer = setTimeout(() => finish(null), 10_000);
    worker.onmessage = (event: MessageEvent<CheckpointComparison | null>) => finish(event.data);
    worker.onerror = () => finish(null);
    onCleanup(() => {
      clearTimeout(timer);
      worker.terminate();
    });
    worker.postMessage({ primary, other });
  });

  return (
    <>
      <CheckpointMaps
        primary={props.primary}
        other={props.other}
        label={props.label}
        otherLabel={props.otherLabel}
        copy={c()}
        photoCopy={surfaceCopy[props.language]}
        vault={props.vault}
        project={props.project}
        result={result() ?? undefined}
      />
      <CheckpointQuantities
        primary={props.primary}
        other={props.other}
        result={result()}
        language={props.language}
        imperial={props.imperial}
      />
    </>
  );
}
