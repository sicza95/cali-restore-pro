import { expect, test, type Page } from '@playwright/test';
import type { BinCatalog } from '../src/platform/api';
import { openRevision } from '../src/platform/projects/revisions';
import { aead, plaintextCode } from '../src/platform/vault/aead';
import { importCode } from '../src/platform/vault/crypto';
import { chooseLanguage } from './app-navigation';
import { enableHostingAndSync } from './invitation-hosting';
import {
  browserControl,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  followTrail,
  inspect,
  openProjectSettings,
  overrideRestoration,
  runItemAction,
} from './project-browser';

async function toggleSync(page: Page, project: string) {
  await page.goto('/projects');
  await browserReady(page);
  await browserItem(page, project).click();
  await runItemAction(page, 'sync');
}

test('a paused deletion survives restart and can sync once with other saved changes', async ({
  browser,
  baseURL,
}, info) => {
  const session = process.env.M06_BIN_SAFETY_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(90_000);
  const source = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  const receiver = await browser.newContext({ baseURL, viewport: { width: 834, height: 1194 } });
  try {
    for (const device of [source, receiver])
      await device.addCookies([{ name: 'calirestore_session', value: session!, url: baseURL! }]);
    let original = await source.newPage();
    await original.goto('/projects');
    const created = await createHierarchyViaBrowser(original, {
      project: 'Paused chapel',
      object: 'Sacristy',
      surface: 'North wall',
    });
    await followTrail(original, created.projectPath);
    const settings = await openProjectSettings(original);
    await browserControl(settings, 'project.collaboration').click();
    await enableHostingAndSync(original);
    await browserControl(settings, 'browser.dialog.close').click();

    const orgs = await (await source.request.get('/api/v1/organisations')).json();
    const personal = orgs.organisations.find((org: { personal: boolean }) => org.personal).id;
    const binPath = `/organisations/${personal}/bin`;
    const catalog = async () => {
      const response = await receiver.request.get(`/api/v1/organisations/${personal}/bin`);
      expect(response.ok()).toBe(true);
      return ((await response.json()) as BinCatalog).entries.filter(
        (row) => row.projectId === created.project,
      );
    };

    await toggleSync(original, 'Paused chapel');
    await expect(
      browserItem(original, 'Paused chapel').locator('[data-status="paused"]'),
    ).toHaveCount(1);
    await inspect(original, 'Paused chapel');
    await overrideRestoration(original, 'currency', 'CHF');
    await original.goto(created.projectPath);
    await browserReady(original);
    await browserItem(original, 'Sacristy').click();
    await runItemAction(original, 'delete');
    await browserControl(original.getByRole('dialog'), 'browser.dialog.confirm').click();
    await expect(browserItem(original, 'Sacristy')).toHaveCount(0);

    // The Bin says why the deletion is not on the server and what sends it.
    const held = (page: Page) =>
      page.locator('.bin-row').filter({ hasText: 'Sacristy' }).locator('[data-bin-sync]');
    await original.goto(binPath);
    await expect(held(original)).toHaveAttribute('data-bin-sync', 'paused');
    await expect(held(original)).toHaveText(
      'Not on the server yet: syncing is off for this project.',
    );
    await original.screenshot({ path: info.outputPath('bin-paused-landscape.png') });
    expect(await catalog()).toEqual([]);

    // A restart keeps the queued deletion and still sends nothing.
    await original.close();
    original = await source.newPage();
    await original.goto(binPath);
    await expect(held(original)).toHaveAttribute('data-bin-sync', 'paused');
    await chooseLanguage(original, 'hu');
    await original.setViewportSize({ width: 834, height: 1194 });
    await original.goto(binPath);
    await expect(held(original)).toHaveText(
      'Még nincs a szerveren: a projekt szinkronizálása ki van kapcsolva.',
    );
    const syncEntry = (page: Page) =>
      browserControl(page.locator('.bin-row').filter({ hasText: 'Sacristy' }), 'bin.sync-once');
    await syncEntry(original).click();
    await expect(original.getByRole('dialog')).toContainText(
      'A projekt többi mentett módosítását is elküldjük. Az automatikus szinkronizálás kikapcsolva marad.',
    );
    await original.screenshot({ path: info.outputPath('bin-paused-portrait.png') });
    await original.keyboard.press('Escape');
    await chooseLanguage(original, 'en');
    await original.setViewportSize({ width: 1194, height: 834 });
    expect(await catalog()).toEqual([]);

    // The other device still has the object: nothing it does not have is claimed as deleted.
    const device = await receiver.newPage();
    await device.goto(binPath);
    await expect(device.locator('.bin-empty')).toBeVisible();

    await syncEntry(original).click();
    const disclosure = original.getByRole('dialog');
    await expect(disclosure).toContainText(
      'This also sends other saved changes to this project. Automatic sync stays off.',
    );
    await original.screenshot({ path: info.outputPath('bin-sync-once-landscape.png') });
    expect(await catalog()).toEqual([]);
    await browserControl(disclosure, 'bin.sync-once.confirm').click();
    await expect(disclosure).toHaveCount(0);
    await expect.poll(async () => (await catalog()).length, { timeout: 30_000 }).toBe(1);
    expect((await catalog())[0]).toMatchObject({ entityId: created.object, entityKind: 'object' });
    await original.reload();
    await expect(held(original)).toHaveAttribute('data-bin-sync', 'hosted');
    await device.reload();
    await expect(device.locator('.bin-row').filter({ hasText: 'Sacristy' })).toBeVisible();
    const { account } = await (await receiver.request.get('/api/v1/auth/me')).json();
    const remote = await receiver.request.get(
      `/api/v1/hosted-projects/${created.project}/revision`,
      {
        headers: { 'X-Sync-Account': account.id },
      },
    );
    expect(remote.ok()).toBe(true);
    const { epoch, head } = await remote.json();
    const snapshot = await openRevision(created.project, head, {
      epoch,
      key: await importCode(plaintextCode),
    });
    expect(JSON.parse(snapshot)).toMatchObject({
      overrides: { restoration: { currency: 'CHF' } },
      objects: [],
    });
    await original.goto('/projects');
    await browserReady(original);
    await expect(
      browserItem(original, 'Paused chapel').locator('[data-status="paused"]'),
    ).toHaveCount(1);
  } finally {
    await Promise.all([source.close(), receiver.close()]);
  }
});
