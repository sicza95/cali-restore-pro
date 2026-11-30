function readTokens(canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas);
  const read = (name: string) => style.getPropertyValue(name).trim();
  return {
    ink: read('--cr-mask'),
    erase: read('--cr-mask-guide'),
    label: read('--cr-photo-label'),
    labelInk: read('--cr-photo-label-ink'),
    shade: read('--cr-dialog-backdrop'),
  };
}

let colors: { theme: string; values: ReturnType<typeof readTokens> } | undefined;

/** Token colours, read once per theme instead of with a style read on every frame. */
export function tokenColors(canvas: HTMLCanvasElement) {
  const theme = `${document.documentElement.dataset.theme}|${document.body.dataset.theme}`;
  if (colors?.theme !== theme) colors = { theme, values: readTokens(canvas) };
  return colors.values;
}
