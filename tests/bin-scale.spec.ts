import { expect, test } from '@playwright/test';

const scale = '/iframe.html?id=projects-bin--scale';

test('10,000 synthetic Bin entries keep rendering and preview loading bounded', async ({
  page,
  context,
  browser,
}) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  const rows = page.locator('[data-bin-entry]');
  const story = page.locator('[data-preview-calls]');
  const selected = (count: number) => page.getByText(`${count} selected`, { exact: true });
  const selectAll = page.locator('[data-control-id="bin.select-all"]');
  const started = performance.now();
  await page.goto(scale, { waitUntil: 'commit' });
  await expect(rows.first()).toBeVisible();
  const firstRowsMs = performance.now() - started;
  const initialRows = await rows.count();
  expect(initialRows).toBe(120);
  await expect(story).toHaveAttribute('data-preview-calls', /^[1-9]\d*$/);
  const initialPreviews = Number(await story.getAttribute('data-preview-calls'));
  expect(initialPreviews).toBeLessThanOrEqual(initialRows);

  await rows.nth(119).scrollIntoViewIfNeeded();
  await expect(rows).toHaveCount(240);
  await rows.nth(239).scrollIntoViewIfNeeded();
  const scrolledRows = await rows.count();
  const scrolledPreviews = Number(await story.getAttribute('data-preview-calls'));
  expect(scrolledRows).toBe(240);
  expect(scrolledPreviews).toBeLessThanOrEqual(scrolledRows);

  const find = page.getByRole('textbox', { name: 'Find in Bin' });
  const findStarted = performance.now();
  await find.fill('ochre');
  await expect(rows).toHaveCount(100);
  await expect(rows.last()).toContainText('Ochre 10000');
  const findMs = performance.now() - findStarted;
  await selectAll.click();
  await expect(selected(100)).toBeVisible();
  await find.fill('');
  await expect(rows).toHaveCount(120);
  const selectStarted = performance.now();
  await selectAll.click();
  await expect(selected(10_000)).toBeVisible();
  const selectAllMs = performance.now() - selectStarted;
  await expect(rows.locator('input:checked')).toHaveCount(120);
  const { metrics } = await cdp.send('Performance.getMetrics');
  const jsHeapUsedBytes = metrics.find(({ name }) => name === 'JSHeapUsedSize')?.value;
  console.log('Synthetic Bin scale (desktop Chromium)', {
    version: browser.version(),
    viewport: page.viewportSize(),
    totalEntries: 10_000,
    findMatches: 100,
    selected: 10_000,
    initialRows,
    scrolledRows,
    initialPreviews,
    scrolledPreviews,
    firstRowsMs: Math.round(firstRowsMs),
    findMs: Math.round(findMs),
    selectAllMs: Math.round(selectAllMs),
    jsHeapUsedBytes,
  });
});

test('Bin window buttons work without IntersectionObserver and land focus inside the window', async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'IntersectionObserver'));
  await page.goto(scale);
  const rows = page.locator('[data-bin-entry]');
  const more = page.getByRole('button', { name: 'Show more' });
  const nameButton = (index: number) => rows.nth(index).locator('.bin-select');
  await expect(rows).toHaveCount(120);
  expect((await more.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await more.focus();
  await more.press('Enter');
  await expect(rows).toHaveCount(240);
  await expect(nameButton(120)).toBeFocused();
  await more.click();
  await expect(rows).toHaveCount(120);
  await expect(nameButton(0)).toBeFocused();
  await expect(nameButton(0)).toContainText('Plaster 00241');
  await page.getByRole('button', { name: 'Show previous' }).click();
  await expect(rows).toHaveCount(240);
  await expect(nameButton(0)).toBeFocused();
  await expect(nameButton(0)).toContainText('Plaster 00001');
});
