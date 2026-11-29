import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { BinCatalog } from '../src/platform/api';
import { aead } from '../src/platform/vault/aead';
import { enableHostingAndSync } from './invitation-hosting';
import {
  browserControl,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  createItem,
  followTrail,
  openProjectSettings,
  runItemAction,
} from './project-browser';

async function trash(page: Page, name: string) {
  await browserReady(page);
  await browserItem(page, name).click();
  await runItemAction(page, 'delete');
  await browserControl(page.getByRole('dialog'), 'browser.dialog.confirm').click();
  await expect(browserItem(page, name)).toHaveCount(0);
}

async function restoreSelection(page: Page, name: string, consequence?: string) {
  const row = page.locator('.bin-row').filter({ hasText: name });
  await browserControl(row, 'bin.select').click();
  await browserControl(page.locator('.bin-toolbar'), 'bin.restore').click();
  const dialog = page.getByRole('dialog');
  if (consequence) await expect(dialog).toContainText(consequence);
  await browserControl(dialog, 'bin.restore.confirm').click();
  await expect(row).toHaveCount(0);
}

test('two devices converge after an ancestor-only hosted restore and a later split restore', async ({
  browser,
  baseURL,
}) => {
  const session = process.env.M06_BIN_SPLIT_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(120_000);
  const source = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  const receiver = await browser.newContext({ baseURL, viewport: { width: 834, height: 1194 } });
  try {
    for (const context of [source, receiver])
      await context.addCookies([{ name: 'calirestore_session', value: session!, url: baseURL! }]);
    const original = await source.newPage();
    await original.goto('/projects');
    const created = await createHierarchyViaBrowser(original, {
      project: 'Split chapel',
      object: 'Nave',
      surface: 'West fresco',
    });
    await followTrail(original, created.objectPath);
    const east = await createItem(original, 'East fresco');
    await followTrail(original, created.projectPath);
    const tower = await createItem(original, 'Tower');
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

    await original.goto(created.objectPath);
    await trash(original, 'West fresco');
    await original.goto(binPath);
    await expect
      .poll(async () => (await catalog()).map(({ entityId }) => entityId))
      .toEqual([created.surface]);
    await original.goto('/projects');
    await trash(original, 'Split chapel');
    await expect.poll(async () => (await catalog()).length).toBe(2);
    const whole = (await catalog()).find(({ entityKind }) => entityKind === 'project')!;
    expect(whole.legacy).toBe(false);

    const device = await receiver.newPage();
    await device.goto(binPath);
    await restoreSelection(
      device,
      'West fresco',
      '“Split chapel” and “Nave” come back to hold this item. Their other contents stay in the Bin.',
    );
    await expect(device.locator('.bin-page [aria-live="polite"]')).toHaveText(
      'Restored “West fresco” to its original place.',
    );
    const retained = await catalog();
    expect(retained.map(({ entityId }) => entityId).sort()).toEqual([east, tower].sort());
    for (const split of retained) {
      expect(split).toMatchObject({
        version: 1,
        deletedAt: whole.deletedAt,
        deletedBy: whole.deletedBy,
        recoverUntil: whole.recoverUntil,
      });
    }
    await device.goto(created.projectPath);
    await browserReady(device);
    await expect(browserItem(device, 'Nave')).toHaveCount(1);
    await expect(browserItem(device, 'Tower')).toHaveCount(0);
    await device.goto(created.objectPath);
    await browserReady(device);
    await expect(browserItem(device, 'West fresco')).toHaveCount(1);
    await expect(browserItem(device, 'East fresco')).toHaveCount(0);

    await original.goto(binPath);
    await expect(original.locator('.bin-row').filter({ hasText: 'Tower' })).toBeVisible();
    await restoreSelection(original, 'East fresco');
    await expect
      .poll(async () => (await catalog(source)).map(({ entityId }) => entityId))
      .toEqual([tower]);
    await original.goto(created.objectPath);
    await browserReady(original);
    await expect(browserItem(original, 'West fresco')).toHaveCount(1);
    await expect(browserItem(original, 'East fresco')).toHaveAttribute('data-browser-item', east);
  } finally {
    await Promise.all([source.close(), receiver.close()]);
  }
});
