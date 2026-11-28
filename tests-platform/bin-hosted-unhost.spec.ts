import { expect, test, type Page } from '@playwright/test';
import type { OrganisationOverview } from '../src/platform/api';
import { aead } from '../src/platform/vault/aead';
import { binCatalog, createBinProject, deleteBinItem, signIn } from './bin-hosted-fixture';
import { browserControl, browserItem, browserReady, runItemAction } from './project-browser';

const names = { project: 'Device history chapel', object: 'Nave', surface: 'East fresco' };

async function openRemoveHosting(page: Page) {
  await page.goto('/projects');
  await browserReady(page);
  await browserItem(page, names.project).click();
  await runItemAction(page, 'hosting');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('The project’s Bin history will move to this device.');
  return dialog;
}

test('hosting removal preserves the hosted Bin at zero device quota and transfers it when there is room', async ({
  browser,
  baseURL,
}, info) => {
  const session = process.env.M06_BIN_UNHOST_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(90_000);
  const device = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  try {
    await signIn(device, baseURL!, session!);
    const page = await device.newPage();
    const created = await createBinProject(page, names);
    const orgs = await device.request.get('/api/v1/organisations');
    expect(orgs.ok()).toBe(true);
    const { organisations } = (await orgs.json()) as OrganisationOverview;
    const personal = organisations.find((org) => org.personal)!.id;
    const catalog = () => binCatalog(device, personal, created.project);
    const binPath = `/organisations/${personal}/bin`;
    const hostingPath = `/api/v1/hosted-projects/${created.project}/hosting`;
    const visibilityPath = `/api/v1/hosted-projects/${created.project}/visibility`;

    await page.goto(created.objectPath);
    await deleteBinItem(page, names.surface);
    await page.goto(binPath);
    await expect.poll(async () => (await catalog()).length).toBe(1);
    const [entry] = await catalog();
    expect(entry).toMatchObject({ entityId: created.surface, entityKind: 'surface' });

    const limited = await device.newPage();
    await limited.addInitScript(() => {
      Object.defineProperty(navigator.storage, 'estimate', {
        value: async () => ({ usage: 0, quota: 0 }),
      });
    });
    const blocked = await openRemoveHosting(limited);
    await browserControl(blocked, 'browser.hosting.remove').click();
    await expect(blocked.getByRole('alert')).toHaveText(
      "This device does not have room for the project's Bin history. Hosting was not removed.",
    );
    expect((await device.request.get(visibilityPath)).ok()).toBe(true);
    expect(await catalog()).toEqual([entry]);
    await limited.screenshot({ path: info.outputPath('unhost-device-full-landscape.png') });
    await limited.close();

    await page.setViewportSize({ width: 834, height: 1194 });
    const dialog = await openRemoveHosting(page);
    await page.screenshot({ path: info.outputPath('unhost-transfer-portrait.png') });
    const removal = page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' && response.url().endsWith(hostingPath),
    );
    await browserControl(dialog, 'browser.hosting.remove').click();
    const response = await removal;
    expect(response.status()).toBe(204);
    expect(response.request().postDataJSON()).toMatchObject({
      binTransfer: { [entry!.deletionId]: entry!.version },
    });
    await expect(dialog).toHaveCount(0);
    expect((await device.request.get(visibilityPath)).status()).toBe(404);
    expect(await catalog()).toEqual([]);

    await page.goto(binPath);
    const row = page.locator('.bin-row').filter({ hasText: names.surface });
    await expect(row.locator('[data-bin-sync]')).toHaveAttribute('data-bin-sync', 'local');
    await browserControl(row, 'bin.select').click();
    await browserControl(page.locator('.bin-toolbar'), 'bin.restore').click();
    await browserControl(page.getByRole('dialog'), 'bin.restore.confirm').click();
    await expect(page.locator('.bin-empty')).toBeVisible();
    await page.goto(created.objectPath);
    await browserReady(page);
    await expect(browserItem(page, names.surface)).toHaveAttribute(
      'data-browser-item',
      created.surface,
    );
  } finally {
    await device.close();
  }
});
