import { createMemo, createSignal } from 'solid-js';

export function createBrowserSelection<T>(key: (item: T) => string, initial: readonly T[] = []) {
  const [items, setItems] = createSignal<ReadonlyMap<string, T>>(
    new Map(initial.map((item) => [key(item), item])),
  );
  let anchor: string | undefined;
  function replace(next: readonly T[]) {
    setItems(new Map(next.map((item) => [key(item), item])));
    anchor = next.length === 1 ? key(next[0]!) : undefined;
  }
  function select(item: T, order: readonly T[], mode: 'single' | 'toggle' | 'range') {
    if (mode === 'single') return replace([item]);
    const id = key(item);
    const start = order.findIndex((row) => key(row) === anchor);
    const end = order.findIndex((row) => key(row) === id);
    const next = new Map(items());
    if (mode === 'range' && start >= 0 && end >= 0) {
      for (const row of order.slice(Math.min(start, end), Math.max(start, end) + 1))
        if (!next.has(key(row))) next.set(key(row), row);
    } else {
      if (next.has(id)) next.delete(id);
      else next.set(id, item);
      anchor = id;
    }
    setItems(next);
  }

  return {
    items,
    replace,
    select,
    clear: () => replace([]),
    remove(ids: ReadonlySet<string>) {
      setItems((current) => new Map([...current].filter(([id]) => !ids.has(id))));
    },
  };
}

export function createSingleBrowserSelection(initial: string | null = null) {
  const selection = createBrowserSelection((id: string) => id, initial === null ? [] : [initial]);
  return [
    createMemo(() => selection.items().keys().next().value ?? null),
    (id: string | null) => selection.replace(id === null ? [] : [id]),
  ] as const;
}

export function isSelectAllShortcut(event: KeyboardEvent) {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'a' &&
    event.target instanceof Element &&
    !event.target.closest(
      'input:not([type="checkbox"]), textarea, select, [contenteditable], [role="textbox"]',
    )
  );
}
