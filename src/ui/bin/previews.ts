import { createResource, createSignal, onCleanup, onMount } from 'solid-js';
import { thumbnailObjectURL } from '../../platform/projects/browser/thumbnails';
import { decodedEntry } from '../../platform/projects/bin/restore-prep';
import { surfacesOf } from '../../platform/projects/bin/subtree';
import type { LocalVault } from '../../platform/vault/vault';
import type { BrowserPreview } from '../projects/browser/types';
import type { BinRow } from './utils';

export type BinPreviewLoader = (row: BinRow, signal: AbortSignal) => Promise<BrowserPreview>;

export function loadBinPreview(vault: LocalVault): BinPreviewLoader {
  return async (row, signal) => {
    if (!row.localPreview) return {};
    const { body } = await decodedEntry(vault.bin(), row.entry.deletionId);
    signal.throwIfAborted();
    const asset =
      body.captured.cover?.assetId ??
      surfacesOf(body.captured).find((surface) => surface.images.length > 0)?.images[0]?.id;
    if (!asset) return {};
    const blob = await vault
      .files()
      .thumbnail({ project: row.entry.entity.projectId, id: asset }, 'proxy-1', { signal });
    return { cover: thumbnailObjectURL(signal).set(blob) };
  };
}

/** Only near-viewport entries read recovery metadata or working proxies. */
export function useBinPreview(
  row: () => BinRow,
  loader: () => BinPreviewLoader | undefined,
  element?: () => HTMLElement,
) {
  const [visible, setVisible] = createSignal(!element);
  const lifetime = new AbortController();
  onCleanup(() => lifetime.abort());
  onMount(() => {
    if (!element) return;
    if (!('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setVisible(true);
      },
      { rootMargin: '160px' },
    );
    observer.observe(element());
    onCleanup(() => observer.disconnect());
  });
  const [preview] = createResource(
    () => visible() && loader(),
    (load) => load(row(), lifetime.signal).catch(() => undefined),
  );
  return preview;
}
