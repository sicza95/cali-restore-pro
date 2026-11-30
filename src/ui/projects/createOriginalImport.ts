import { createSignal, onCleanup } from 'solid-js';
import { ImageImportError, type ImportIssue } from '../../platform/images/types';
import type { LocalVault } from '../../platform/vault/vault';
import type { PendingAttachment } from '../../platform/vault/project-store';

export const originalFileTypes =
  '.jpg,.jpeg,.png,.tif,.tiff,.heic,.heif,.dng,.cr2,.cr3,.webp,.avif';

/** Import stages the original and publishes it in the same transaction as the attachment. */
export function createOriginalImport(files: ReturnType<LocalVault['files']>) {
  const [transfer, setTransfer] = createSignal<AbortController>();
  const [progress, setProgress] = createSignal(0);
  const [issue, setIssue] = createSignal<ImportIssue>();
  const cancel = () => transfer()?.abort();
  onCleanup(cancel);

  async function upload(
    project: string,
    file: File,
    save: (attachment: PendingAttachment) => Promise<void>,
  ) {
    const controller = new AbortController();
    setIssue(undefined);
    setProgress(0);
    setTransfer(controller);
    try {
      await files.importImage(project, file, (ref, signal) => save({ id: ref.id, signal }), {
        signal: controller.signal,
        progress: setProgress,
      });
      return true;
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ImageImportError) setIssue(error.code);
        else throw error;
      }
      return false;
    } finally {
      setTransfer(undefined);
    }
  }

  return { transfer, progress, issue, clearIssue: () => setIssue(undefined), cancel, upload };
}
