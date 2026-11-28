import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { chooseLanguage } from './app-navigation';
import {
  browserControl,
  browserItem,
  browserReady,
  createItem,
  openRootSettings,
} from './project-browser';

const unknown = '00000000-0000-4000-8000-0000000000aa';
const personal = '00000000-0000-4000-8000-0000000000ab';

test('deleted hosted projects leave the list and the root gear links to the Bin', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        account: {
          id: '00000000-0000-4000-8000-000000000001',
          email: 'restorer@example.test',
          state: 'active',
          role: 'member',
        },
      },
    }),
  );
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
  await page.route('**/api/v1/organisations', (route) =>
    route.fulfill({
      json: {
        organisations: [{ id: personal, name: '', personal: true, role: 'admin', memberCount: 1 }],
        invitations: [],
      },
    }),
  );
  await page.goto('/projects');
  const known = await createItem(page, 'East Chapel');

  const trash = (entries: string[]) =>
    page.route('**/api/v1/hosted-project-trash', (route) =>
      route.fulfill({
        json: entries.map((id) => ({
          id,
          recoverUntil: '2099-01-30T10:00:00Z',
          backupExpiresAt: '2099-03-01T10:00:00Z',
        })),
      }),
    );
  await trash([unknown, known]);
  // A hosted project awaiting deletion stays on this device for the Bin, out of the list.
  await page.reload();
  await browserReady(page);
  await expect(browserItem(page, 'East Chapel')).toHaveCount(0);
  // Deleted hosted projects are managed in the organisation's Bin, linked from the root gear.
  const dialog = await openRootSettings(page);
  const binLink = dialog.locator('[data-control-id="browser.settings.bin"]');
  await expect(binLink).toHaveText('Open the Bin');
  await expect(binLink).toHaveAttribute('href', `/organisations/${personal}/bin`);
  await expect(dialog.locator('[data-control-id^="project.trash."]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('project-trash-1194.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // The modal dialog makes the page inert; close it to switch language, then open it again.
  await browserControl(dialog, 'browser.dialog.close').click();
  await chooseLanguage(page, 'hu');
  await openRootSettings(page);
  await expect(binLink).toHaveText('A lomtár megnyitása');
  await browserControl(dialog, 'browser.dialog.close').click();

  // Restored on the server: the device copy is listed again.
  await page.unroute('**/api/v1/hosted-project-trash');
  await trash([]);
  await page.reload();
  await browserReady(page);
  await expect(browserItem(page, 'East Chapel')).toHaveCount(1);
});
