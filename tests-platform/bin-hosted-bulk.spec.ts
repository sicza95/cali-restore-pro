import { expect, test, type Page } from '@playwright/test';
import type { BinCatalog } from '../src/platform/api';
import { aead } from '../src/platform/vault/aead';
import { enableHostingAndSync } from './invitation-hosting';
import {
  browserControl as control,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  followTrail,
  openProjectSettings,
  runItemAction,
} from './project-browser';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

const operations = '**/api/v1/hosted-projects/*/bin/operations';

async function deleteObject(page: Page, name: string) {
  await browserReady(page);
  await browserItem(page, name).click();
  await runItemAction(page, 'delete');
  await control(page.getByRole('dialog'), 'browser.dialog.confirm').click();
  await expect(browserItem(page, name)).toHaveCount(0);
}

test('bulk restore reports project outcomes, looks up a lost receipt and cancels only waiting work', async ({
  browser,
  baseURL,
}) => {
  const session = process.env.M06_BIN_BULK_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(200_000);
  const source = await browser.newContext({ baseURL });
  const target = await browser.newContext({ baseURL });
  const release = deferred();
  try {
    for (const context of [source, target])
      await context.addCookies([{ name: 'calirestore_session', value: session!, url: baseURL! }]);
    const page = await source.newPage();
    await page.goto('/projects');
    await browserReady(page);
    const orgs = await (await source.request.get('/api/v1/organisations')).json();
    const personal = orgs.organisations.find((org: { personal: boolean }) => org.personal).id;
    const api = '/api/v1/organisations/' + personal + '/bin';
    async function catalog() {
      return ((await (await source.request.get(api)).json()) as BinCatalog).entries;
    }
    const projects = [];
    for (const label of ['A', 'B', 'C', 'D']) {
      await page.goto('/projects');
      const created = await createHierarchyViaBrowser(page, {
        project: 'Studio ' + label,
        object: 'Object ' + label,
        surface: 'Wall ' + label,
      });
      await followTrail(page, created.projectPath);
      const settings = await openProjectSettings(page);
      await control(settings, 'project.collaboration').click();
      await enableHostingAndSync(page);
      await control(settings, 'browser.dialog.close').click();
      await deleteObject(page, 'Object ' + label);
      await page.goto('/organisations/' + personal + '/bin');
      await expect.poll(async () => (await catalog()).length).toBe(projects.length + 1);
      projects.push(created);
    }
    const [a, b, c, d] = projects;
    const device = await target.newPage();
    await device.goto('/organisations/' + personal + '/bin');
    for (const label of ['A', 'B', 'C', 'D'])
      await device.getByRole('checkbox', { name: 'Select Object ' + label, exact: true }).check();
    await control(device.locator('.bin-toolbar'), 'bin.restore').click();
    const dialog = device.getByRole('dialog');
    await expect(dialog).toContainText('4 entries will be affected.');

    const lost = deferred();
    const enteredC = deferred();
    const requests: string[] = [];
    let receiptUrl: string | undefined;
    await device.route(operations, async (route) => {
      const project = new URL(route.request().url()).pathname.split('/')[4]!;
      if (route.request().method() !== 'POST') return route.continue();
      requests.push(project);
      if (project === b!.project) {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        const { operationId, digest } = route.request().postDataJSON();
        receiptUrl = route.request().url() + '/' + operationId + '?digest=' + digest;
        lost.resolve();
        await release.promise;
        await route.abort('connectionreset');
      } else if (project === c!.project && requests.filter((id) => id === project).length === 1) {
        // The server accepted a permanent deletion of C's retained entry after preflight.
        const current = (await catalog()).find(({ projectId }) => projectId === c!.project)!;
        const csrf = route.request().headers()['x-csrf-token']!;
        const purge = await source.request.post(route.request().url(), {
          headers: { 'X-CSRF-Token': csrf, Origin: baseURL! },
          data: {
            operationId: crypto.randomUUID(),
            digest: 'a'.repeat(64),
            writerProtocol: 2,
            intent: 'purge',
            deletionIds: [current.deletionId],
            expectedVersions: { [current.deletionId]: current.version },
            head: null,
            trash: null,
          },
        });
        expect(purge.ok(), await purge.text()).toBe(true);
        enteredC.resolve();
        await release.promise;
        await route.continue();
      } else await route.continue();
    });
    await control(dialog, 'bin.bulk.confirm').click();
    await Promise.all([lost.promise, enteredC.promise]);
    await control(dialog, 'bin.bulk.cancel').click();
    release.resolve();

    await expect(dialog).toContainText('1 succeeded, 2 failed, 1 skipped');
    await expect(dialog).toContainText('Object D · Skipped');
    await expect(dialog).toContainText('Object A · Succeeded');
    await expect(dialog).toContainText('This item is no longer in the Bin.');
    expect(requests.filter((id) => id === d!.project)).toEqual([]);
    const receipt = device.waitForResponse((response) => response.url() === receiptUrl);
    await control(dialog, 'bin.bulk.retry').click();
    const recovered = await receipt;
    expect(recovered.ok(), await recovered.text()).toBe(true);
    await expect(dialog).toContainText('2 succeeded, 1 failed, 1 skipped');
    expect(requests.filter((id) => id === b!.project)).toHaveLength(1);
    expect((await catalog()).map(({ projectId }) => projectId)).toEqual([d!.project]);

    for (const [created, label] of [
      [a!, 'A'],
      [b!, 'B'],
    ] as const) {
      await device.goto(created.projectPath);
      await browserReady(device);
      await expect(browserItem(device, 'Object ' + label)).toHaveCount(1);
      await expect(browserItem(device, 'Object ' + label)).toHaveAttribute(
        'data-browser-item',
        created.object,
      );
    }

    // A whole-project Bin entry appears after the earlier frozen selection.
    await page.goto('/projects');
    await deleteObject(page, 'Studio D');
    await expect
      .poll(
        async () => (await catalog()).filter(({ projectId }) => projectId === d!.project).length,
      )
      .toBe(2);
    await device.unroute(operations);
    await device.goto('/organisations/' + personal + '/bin');
    const find = device.getByRole('textbox', { name: 'Find in Bin' });
    await find.fill('No matching work');
    await control(device, 'bin.empty').click();
    await expect(dialog).toContainText('Entire organisation Bin');
    await expect(dialog).toContainText('2 entries will be affected.');
    await expect(dialog).toContainText('Object D');
    await device.keyboard.press('Escape');

    await find.fill('Object D');
    await control(device, 'bin.select-all').click();
    await control(device.locator('.bin-toolbar'), 'bin.restore').click();
    await expect(dialog).toContainText('2 entries will be affected.');
    await expect(dialog).toContainText('Studio D');
    const atomic = device.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/bin/operations'),
    );
    await control(dialog, 'bin.bulk.confirm').click();
    const restored = await atomic;
    expect(restored.ok(), await restored.text()).toBe(true);
    expect(restored.request().postDataJSON().deletionIds).toHaveLength(2);
    await expect(dialog).toContainText('2 succeeded, 0 failed, 0 skipped');
    expect(await catalog()).toEqual([]);
    await device.goto(d!.projectPath);
    await browserReady(device);
    await expect(browserItem(device, 'Object D')).toHaveAttribute('data-browser-item', d!.object);
  } finally {
    release.resolve();
    await Promise.all([source.close(), target.close()]);
  }
});
