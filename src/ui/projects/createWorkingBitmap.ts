import { createEffect, createMemo, createSignal, on, onCleanup, untrack } from 'solid-js';
import type { LocalVault } from '../../platform/vault/vault';

/**
 * Decodes the working image (its display proxy) for the canvas, keyed by image id. The bitmap is
 * closed when the id changes, the component unmounts or the vault locks.
 */
export function createWorkingBitmap(
  vault: LocalVault,
  project: string,
  id: () => string | undefined,
) {
  const [bitmap, setBitmap] = createSignal<ImageBitmap>();
  const source = createMemo(id);
  const access = untrack(() => vault.accessSignal());
  let controller: AbortController | undefined;
  const release = () => {
    controller?.abort();
    controller = undefined;
    untrack(bitmap)?.close();
    setBitmap(undefined);
  };
  access.addEventListener('abort', release, { once: true });
  onCleanup(() => {
    access.removeEventListener('abort', release);
    release();
  });
  createEffect(
    on(source, (current) => {
      release();
      if (!current || access.aborted) return;
      const request = new AbortController();
      controller = request;
      void vault
        .files()
        .workingImage({ project, id: current }, { signal: request.signal })
        .then((image) => createImageBitmap(image.proxy))
        .then(
          (decoded) => {
            if (request.signal.aborted) decoded.close();
            else setBitmap(decoded);
          },
          () => undefined,
        );
    }),
  );
  return bitmap;
}
