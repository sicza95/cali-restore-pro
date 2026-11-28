import { expect, test } from '@playwright/test';
import { personal, signedIn } from './bin-fixtures';

test('Bin distinguishes loading, denied and disconnected catalog states', async ({ page }) => {
  await signedIn(page);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/organisations/*/bin', async (route) => {
    await wait;
    await route.fulfill({ status: 403, json: { error: 'forbidden' } });
  });
  await page.goto(`/organisations/${personal}/bin`);
  await expect(page.getByText('Loading the Bin…')).toBeVisible();
  await expect(page.getByText(/^Results may be incomplete/)).toBeVisible();
  await expect(page.locator('.bin-empty')).toHaveCount(0);
  release();
  await expect(page.getByText(/^You do not have access to hosted Bin items/)).toBeVisible();
  await expect(page.locator('.bin-empty')).toHaveCount(0);

  await page.context().setOffline(true);
  await expect(page.getByText(/^You’re offline. Showing items/)).toBeVisible();
  await expect(page.getByText(/^Results may be incomplete/)).toBeVisible();
  await expect(page.locator('.bin-empty')).toHaveCount(0);
});
