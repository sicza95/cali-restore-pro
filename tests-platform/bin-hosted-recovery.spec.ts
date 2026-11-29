import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { BinCatalog } from '../src/platform/api';
import { aead } from '../src/platform/vault/aead';
import { enableHostingAndSync } from './invitation-hosting';
import {
  browserControl,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  followTrail,
  openProjectSettings,
  runItemAction,
} from './project-browser';

async function deleteItem(page: Page, name: string) {
  await browserReady(page);
  await browserItem(page, name).click();
  await runItemAction(page, 'delete');
  await browserControl(page.getByRole('dialog'), 'browser.dialog.confirm').click();
}

test('a second device restores a surface with its deleted object, then the whole hosted project', async ({
  browser,
  baseURL,
}, info) => {
  const session = process.env.M06_BIN_RECOVERY_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(150_000);
  const source = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  const receiver = await browser.newContext({ baseURL, viewport: { width: 834, height: 1194 } });
  try {
    for (const device of [source, receiver])
      await device.addCookies([{ name: 'calirestore_session', value: session!, url: baseURL! }]);
    const original = await source.newPage();
    await original.goto('/projects');
    const created = await createHierarchyViaBrowser(original, {
      project: 'Recovery chapel',
      object: 'Nave',
      surface: 'West fresco',
    });
    await followTrail(original, created.projectPath);
    const settings = await openProjectSettings(original);
    await browserControl(settings, 'project.collaboration').click();
    await enableHostingAndSync(original);
    await browserControl(settings, 'browser.dialog.close').click();

    const orgs = await (await source.request.get('/api/v1/organisations')).json();
    const personal = orgs.organisations.find((org: { personal: boolean }) => org.personal).id;
    const binPath = `/organisations/${personal}/bin`;
    const catalog = async (context: BrowserContext = receiver) => {
      const response = await context.request.get(`/api/v1/organisations/${personal}/bin`);
      expect(response.ok()).toBe(true);
      return ((await response.json()) as BinCatalog).entries.filter(
        (row) => row.projectId === created.project,
      );
    };
    // Opening the Bin sends queued hosted deletions; one hosted change per project at a time.
    await original.goto(created.objectPath);
    await deleteItem(original, 'West fresco');
    await expect(browserItem(original, 'West fresco')).toHaveCount(0);
    await original.goto(binPath);
    await expect.poll(async () => (await catalog()).length).toBe(1);
    await original.goto(created.projectPath);
    await deleteItem(original, 'Nave');
    await expect(browserItem(original, 'Nave')).toHaveCount(0);
    await original.goto(binPath);
    await expect.poll(async () => (await catalog()).length).toBe(2);

    const device = await receiver.newPage();
    await device.goto(binPath);
    const surfaceRow = device.locator('.bin-row').filter({ hasText: 'West fresco' });
    await browserControl(surfaceRow, 'bin.select').click();
    await browserControl(device.locator('.bin-toolbar'), 'bin.restore').click();
    await expect(device.getByRole('dialog')).toContainText(
      '“Nave” comes back to hold this item. Its other contents stay in the Bin.',
    );
    await browserControl(device.getByRole('dialog'), 'bin.restore.confirm').click();
    await expect(device.locator('.bin-page [aria-live="polite"]')).toHaveText(
      'Restored “West fresco” to its original place.',
    );
    await expect(device.locator('.bin-empty')).toBeVisible();
    expect(await catalog()).toEqual([]);
    await device.goto(created.objectPath);
    await browserReady(device);
    await expect(browserItem(device, 'West fresco')).toHaveAttribute(
      'data-browser-item',
      created.surface,
    );

    // An up-to-date device moves the whole hosted project to the Bin with its sealed name and
    // keeps its copy out of the list. The other device lists it by name and restores it.
    await device.goto('/projects');
    await deleteItem(device, 'Recovery chapel');
    await expect(browserItem(device, 'Recovery chapel')).toHaveCount(0);
    await expect
      .poll(async () => (await catalog()).map((row) => [row.entityKind, row.legacy]))
      .toEqual([['project', false]]);
    await device.goto(binPath);
    await expect(device.locator('.bin-row').filter({ hasText: 'Recovery chapel' })).toBeVisible();
    await device.screenshot({ path: info.outputPath('bin-project-portrait.png') });
    await original.goto(binPath);
    const projectRow = original.locator('.bin-row').filter({ hasText: 'Recovery chapel' });
    await expect(projectRow).toBeVisible();
    await expect(original.locator('.bin-row')).toHaveCount(1);
    await original.screenshot({ path: info.outputPath('bin-project-landscape.png') });
    await browserControl(projectRow, 'bin.select').click();
    await browserControl(original.locator('.bin-toolbar'), 'bin.restore').click();
    await browserControl(original.getByRole('dialog'), 'bin.restore.confirm').click();
    await expect(original.locator('.bin-page [aria-live="polite"]')).toHaveText(
      'Restored “Recovery chapel”.',
    );
    expect(await catalog()).toEqual([]);
    const account = (await (await receiver.request.get('/api/v1/auth/me')).json()).account.id;
    const revision = await receiver.request.get(
      `/api/v1/hosted-projects/${created.project}/revision`,
      { headers: { 'X-Sync-Account': account } },
    );
    expect(revision.ok()).toBe(true);
    await device.goto('/projects');
    await expect(browserItem(device, 'Recovery chapel')).toHaveCount(1);

    // A permanent deletion from one device ends the project on both: once the worker removed
    // it and its owners, neither the hidden copy nor the visible one, nor a cached child entry,
    // comes back.
    await device.goto(created.objectPath);
    await deleteItem(device, 'West fresco');
    await expect(browserItem(device, 'West fresco')).toHaveCount(0);
    // This device first catches up with the head the other device's restore moved.
    await device.goto(binPath);
    await expect.poll(async () => (await catalog()).length, { timeout: 30_000 }).toBe(1);
    await expect(
      device.locator('.bin-row').filter({ hasText: 'West fresco' }).locator('[data-bin-sync]'),
    ).toHaveAttribute('data-bin-sync', 'hosted');
    await device.goto('/projects');
    await deleteItem(device, 'Recovery chapel');
    await expect(browserItem(device, 'Recovery chapel')).toHaveCount(0);
    await original.goto(binPath);
    await original.getByRole('button', { name: 'Project: Recovery chapel', exact: true }).click();
    await browserControl(original.locator('.bin-toolbar'), 'bin.purge').click();
    await browserControl(original.getByRole('dialog'), 'bin.purge.confirm').click();
    await expect(original.locator('.bin-page [aria-live="polite"]')).toHaveText(
      'Permanently deleted “Recovery chapel”.',
    );
    // The deletion worker removes the project, with its owners, within seconds.
    await expect
      .poll(
        async () => {
          const trash = await (await receiver.request.get('/api/v1/hosted-project-trash')).json();
          return trash.some((row: { id: string }) => row.id === created.project);
        },
        { timeout: 15_000 },
      )
      .toBe(false);
    const purged = await receiver.request.get(`/api/v1/purged-projects?ids=${created.project}`);
    expect(await purged.json()).toEqual({ purged: [created.project] });
    for (const page of [device, original]) {
      await page.goto('/projects');
      await browserReady(page);
      await expect(browserItem(page, 'Recovery chapel')).toHaveCount(0);
      await page.goto(binPath);
      await expect(page.locator('.bin-empty')).toBeVisible();
    }
  } finally {
    await Promise.all([source.close(), receiver.close()]);
  }
});
