import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('the Bin discloses the scope of one-time sync before releasing a paused deletion', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=projects-bin--paused-sync');
  const status = page.locator('[data-bin-sync]');
  const sync = page.getByRole('button', { name: 'Sync once' });
  await expect(status).toHaveAttribute('data-bin-sync', 'paused');
  await sync.click();
  const disclosure = page.getByRole('dialog');
  await expect(disclosure).toContainText(
    'This also sends other saved changes to this project. Automatic sync stays off.',
  );
  await page.keyboard.press('Escape');
  await expect(disclosure).toHaveCount(0);
  await expect(status).toHaveAttribute('data-bin-sync', 'paused');
  await expect(sync).toBeFocused();
  await sync.click();
  await disclosure.getByRole('button', { name: 'Sync once' }).click();
  await expect(disclosure).toHaveCount(0);
  await expect(status).toHaveAttribute('data-bin-sync', 'hosted');
  await expect(sync).toHaveCount(0);

  await page.goto('/iframe.html?id=projects-bin--disconnected');
  await expect(page.locator('[data-bin-sync="offline"]')).toBeVisible();
});

test('the localized Bin grid keeps item menus above the cards in both iPad orientations', async ({
  page,
}, info) => {
  for (const [width, height] of [
    [1194, 834],
    [834, 1194],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      await page.goto(`/iframe.html?id=projects-bin--hungarian&globals=theme:${theme}`);
      const grid = page.locator('.bin-collection');
      await expect(grid).toHaveAttribute('data-view', 'grid');
      const first = grid.locator('.bin-row').first();
      const thumbnail = first.locator('img');
      await expect(thumbnail).toHaveAttribute('loading', 'lazy');
      await expect(thumbnail).toHaveJSProperty('complete', true);
      await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);

      const menuButton = first.getByRole('button', { name: /^Műveletek ehhez/ });
      const touch = await menuButton.boundingBox();
      expect(touch?.width).toBeGreaterThanOrEqual(44);
      expect(touch?.height).toBeGreaterThanOrEqual(44);
      await menuButton.click();
      const menu = first.getByRole('menu');
      const details = menu.getByRole('menuitem', { name: 'Adatok' });
      await expect(menu).toBeInViewport();
      await expect(details).toBeInViewport();
      await details.click({ trial: true });
      await page.screenshot({
        path: info.outputPath(`bin-grid-hu-${theme}-${width}x${height}.png`),
      });
      await details.click();
      await expect(page.getByRole('dialog')).toContainText('A szentély északi falának');
      await page.keyboard.press('Escape');
      await expect(menuButton).toBeFocused();
    }
  }
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('Bin range, matching selection and Empty Bin expose distinct scopes', async ({ page }) => {
  await page.goto('/iframe.html?id=projects-bin--selection');
  const rows = page.locator('.bin-row');
  const checkboxes = page.getByRole('checkbox');
  await expect(checkboxes).toHaveCount(4);
  await checkboxes.nth(0).check();
  await checkboxes.nth(2).click({ modifiers: ['Shift'] });
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  await page.locator('[data-control-id="bin.view.grid"]').click();
  await page.locator('[data-control-id="bin.order"]').selectOption('name');
  await expect(rows.locator('input:checked')).toHaveCount(3);
  await page.locator('.bin-toolbar [data-control-id="bin.info"]').click();
  await expect(page.getByRole('dialog')).toContainText('3 selected');
  await page.keyboard.press('Escape');

  const find = page.getByRole('textbox', { name: 'Find in Bin' });
  await find.fill('north');
  await find.press('Control+a');
  await expect(page.getByText('0 selected', { exact: true })).toBeVisible();
  await checkboxes.first().focus();
  await page.keyboard.press('Control+a');
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await page.locator('.bin-toolbar [data-control-id="bin.purge"]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-batch-scope="matching"]')).toBeVisible();
  await expect(dialog).toContainText('1 entry will be affected');
  await page.keyboard.press('Escape');
  await page.locator('[data-control-id="bin.empty"]').click();
  await expect(dialog.locator('[data-batch-scope="empty_bin"]')).toContainText(
    'Entire organisation Bin',
  );
  await expect(dialog).toContainText('4 entries will be affected');
  // The project is requested; only its contents are marked as included with it.
  const items = dialog.locator('.bin-bulk-items > li');
  await expect(items.filter({ hasText: 'Manor staircase' })).not.toContainText('Included');
  await expect(items.filter({ hasText: 'Ceiling' })).toContainText('Included');
  await page.keyboard.press('Escape');
  await find.fill('');
  await page.locator('[data-control-id="bin.select-all"]').click();
  await page.locator('.bin-toolbar [data-control-id="bin.restore"]').click();
  await expect(dialog).toContainText(
    'Its other contents stay in the Bin unless you also select the project or object, or an older project entry comes back whole.',
  );
  await expect(dialog).toContainText('Blocked before starting');
  await expect(dialog).toContainText('Ceiling');
  await expect(dialog).toContainText('3 entries will be affected');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('Bin keyboard range selection and the multi-item Info summary', async ({ page }) => {
  await page.goto('/iframe.html?id=projects-bin--selection');
  const checkboxes = page.getByRole('checkbox');
  await checkboxes.nth(0).focus();
  await page.keyboard.press('Space');
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  await checkboxes.nth(2).focus();
  await page.keyboard.press('Shift+Space');
  await expect(page.getByText('3 selected', { exact: true })).toBeVisible();
  const box = await checkboxes.nth(2).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.locator('.bin-toolbar [data-control-id="bin.info"]').click();
  const summary = page.getByRole('dialog').locator('[data-control-id="bin.bulk.summary"]');
  await expect(summary).toContainText('Projects');
  await page.keyboard.press('Escape');
  await page.locator('[data-control-id="bin.view.grid"]').click();
  await page.locator('[data-control-id="bin.selection.clear"]').click();
  await page.locator('.bin-row [data-control-id="bin.select"]').first().focus();
  await page.keyboard.press('Control+a');
  await expect(page.getByText('4 selected', { exact: true })).toBeVisible();
});

for (const story of ['progress', 'partial-results'])
  test(`Bin bulk ${story} reports group outcomes accessibly`, async ({ page }) => {
    await page.goto('/iframe.html?id=projects-bin--' + story);
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[aria-live="polite"]')).toContainText('of 3 groups finished');
    await expect(dialog.getByRole('progressbar')).toBeVisible();
    if (story === 'progress')
      await expect(dialog.locator('[data-control-id="bin.bulk.cancel"]')).toBeEnabled();
    else await expect(dialog.locator('[data-control-id="bin.bulk.retry"]')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
