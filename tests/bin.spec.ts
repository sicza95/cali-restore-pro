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
