import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BinCatalogEntry } from '../src/platform/api';
import { context } from '../src/platform/projects/bin/bin-fixtures';
import { encodeBundle } from '../src/platform/projects/bin/bundle';
import { captureRecovery } from '../src/platform/projects/bin/capture';
import { planTrash } from '../src/platform/projects/bin/plan-trash';
import { newObject, newProject } from '../src/platform/projects/projects';
import { openRevision, sealRevision } from '../src/platform/projects/revisions';
import { plaintextCode } from '../src/platform/vault/aead';
import { importCode, seal } from '../src/platform/vault/crypto';
import { chooseLanguage } from './app-navigation';
import {
  browserControl as control,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  followTrail,
} from './project-browser';

import { account, personal, signedIn } from './bin-fixtures';

const rows = (page: Page) => page.locator('.bin-row');
const row = (page: Page, name: string) =>
  rows(page).filter({
    has: page.locator('.bin-row-name').and(page.getByText(name, { exact: true })),
  });
const toolbar = (page: Page) => page.locator('.bin-toolbar');
const select = (page: Page, name: string) => control(row(page, name), 'bin.select');

test('deleted work moves to the Bin and comes back with its contents', async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1194, height: 834 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signedIn(page);
  await page.goto('/projects');
  await browserReady(page);
  const created = await createHierarchyViaBrowser(page, {
    project: 'Chapel',
    object: 'Altar',
    surface: 'North wall',
  });

  // Deleting an object says it is recoverable and moves it to the Bin.
  await followTrail(page, created.projectPath);
  await browserItem(page, 'Altar').click();
  await control(page, 'browser.delete').click();
  const remove = page.getByRole('dialog');
  await expect(remove).toContainText('move to the Bin, where they can be restored for 30 days');
  await expect(remove).not.toContainText('cannot be undone');
  await expect(control(remove, 'browser.dialog.confirm')).toHaveText('Move to Bin');
  await control(remove, 'browser.dialog.confirm').click();
  await expect(browserItem(page, 'Altar')).toHaveCount(0);

  // The Bin lists it with its original place; Enter opens read-only Info.
  await page.goto(`/organisations/${personal}/bin`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bin');
  await expect(page.getByRole('navigation', { name: 'Breadcrumbs' })).toContainText('Personal');
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, 'Altar').locator('dd').allTextContents()).resolves.toEqual(
    expect.arrayContaining(['Object', 'Chapel']),
  );
  await expect(row(page, 'Altar')).toContainText('30 days left');
  await select(page, 'Altar').focus();
  await page.keyboard.press('Enter');
  const details = page.getByRole('dialog');
  await expect(details).toContainText('Recoverable until');
  await expect(details.locator('input, [contenteditable]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('bin-info-1194.png') });
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
  await expect(select(page, 'Altar')).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // Restore puts the object back with its surface and original identity.
  await select(page, 'Altar').click();
  await control(toolbar(page), 'bin.restore').click();
  await control(page.getByRole('dialog'), 'bin.restore.confirm').click();
  await expect(page.getByRole('status').filter({ hasText: 'Restored “Altar”.' })).toHaveCount(1);
  await expect(page.locator('.bin-empty')).toHaveText('The Bin is empty.');
  await page.goto(created.objectPath);
  await browserReady(page);
  await expect(browserItem(page, 'North wall')).toHaveCount(1);

  // A never-hosted project also goes to the Bin; permanent deletion confirms and cascades.
  await followTrail(page, created.projectPath);
  await browserItem(page, 'Altar').click();
  await control(page, 'browser.delete').click();
  await control(page.getByRole('dialog'), 'browser.dialog.confirm').click();
  await followTrail(page, '/projects');
  await browserItem(page, 'Chapel').click();
  await control(page, 'browser.delete').click();
  await expect(page.getByRole('dialog')).toContainText(
    'moves with its photos, estimate and report to the Bin',
  );
  await control(page.getByRole('dialog'), 'browser.dialog.confirm').click();
  await expect(browserItem(page, 'Chapel')).toHaveCount(0);
  await page.goto(`/organisations/${personal}/bin`);
  await expect(rows(page)).toHaveCount(2);
  await select(page, 'Altar').click();
  await control(toolbar(page), 'bin.restore').click();
  await expect(page.getByRole('dialog')).toContainText(
    '“Chapel” comes back to hold this item. Its other contents stay in the Bin.',
  );
  await expect(control(page.getByRole('dialog'), 'bin.restore.confirm')).toBeEnabled();
  await page.keyboard.press('Escape');
  await select(page, 'Chapel').click();
  for (const [width, height] of [
    [1194, 834],
    [834, 1194],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator('body')).toHaveAttribute('data-theme', theme);
      await page.screenshot({ path: info.outputPath(`bin-list-${theme}-${width}x${height}.png`) });
    }
  }
  await control(toolbar(page), 'bin.view.grid').click();
  await expect(page.locator('.bin-collection')).toHaveAttribute('data-view', 'grid');
  const menu = control(row(page, 'Chapel'), 'bin.item.actions');
  await menu.click();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Info' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Chapel');
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 1194, height: 834 });
  await select(page, 'Chapel').click();
  await control(toolbar(page), 'bin.purge').click();
  const purge = page.getByRole('dialog');
  await expect(purge).toContainText('One more item of this project in the Bin is removed with it.');
  await expect(purge).toContainText('This cannot be undone.');
  await page.screenshot({ path: info.outputPath('bin-purge-1194.png') });
  await control(purge, 'bin.purge.confirm').click();
  await expect(purge).toHaveCount(0);
  await expect(page.locator('.bin-empty')).toHaveText('The Bin is empty.');
  await page.reload();
  await expect(page.locator('.bin-empty')).toHaveText('The Bin is empty.');
  await page.goto('/projects');
  await browserReady(page);
  await expect(browserItem(page, 'Chapel')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the hosted Bin loads every catalog page and reports an incomplete refresh', async ({
  page,
}, info) => {
  await signedIn(page);
  const cursor = 'next-page';
  const asOf = new Date().toISOString();
  const retained = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const projectId = '00000000-0000-4000-8000-0000000000bb';
  const project: BinCatalogEntry = {
    deletionId: projectId,
    projectId,
    entityKind: 'project',
    entityId: projectId,
    state: 'retained',
    version: 1,
    deletedAt: asOf,
    deletedBy: null,
    recoverUntil: retained,
    manifestSchema: 0,
    manifestSha256: '',
    coverageMissing: ['journals'],
    coverageLegacy: true,
    sourceRevision: 0,
    logicalBytes: 0,
    chunkCount: 0,
    display: null,
    legacy: true,
    capabilities: {
      read: { allowed: true },
      restore: { allowed: false, reason: 'hosting_unavailable' },
      purge: { allowed: true },
      device_export: { allowed: false },
    },
  };
  const child: BinCatalogEntry = {
    ...project,
    deletionId: '00000000-0000-4000-8000-0000000000cc',
    entityKind: 'object',
    entityId: '00000000-0000-4000-8000-0000000000dd',
    legacy: false,
    coverageLegacy: false,
    coverageMissing: [],
    manifestSchema: 1,
    logicalBytes: 420,
  };
  const { salt, ciphertext } = await seal(
    await importCode(plaintextCode),
    projectId,
    `bin:${child.deletionId}:display`,
    JSON.stringify({ name: 'Altar', path: ['Chapel'] }),
  );
  child.display = { salt, ciphertext };
  let unavailable = false;
  let purged = false;
  await page.route('**/bin/operations/*?digest=*', (route) => route.fulfill({ status: 204 }));
  await page.route(`**/api/v1/hosted-projects/${projectId}/bin/operations`, (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
    expect(route.request().postDataJSON()).toMatchObject({
      intent: 'purge',
      deletionIds: [child.deletionId],
      expectedVersions: { [child.deletionId]: child.version },
      head: null,
    });
    purged = true;
    return route.fulfill({ json: { versions: { [child.deletionId]: 2 }, head: null } });
  });
  await page.route(
    (url) => url.pathname === `/api/v1/organisations/${personal}/bin`,
    (route) => {
      const next = new URL(route.request().url()).searchParams.get('before');
      if (next === cursor && unavailable) return route.fulfill({ status: 503 });
      return route.fulfill({
        json:
          next === cursor
            ? { entries: purged ? [] : [child], next: null, asOf }
            : { entries: [project], next: cursor, asOf },
      });
    },
  );
  await page.setViewportSize({ width: 1194, height: 834 });
  await page.goto(`/organisations/${personal}/bin`);
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, 'Altar').locator('dd').allTextContents()).resolves.toEqual(
    expect.arrayContaining(['Object', 'Chapel']),
  );
  await expect(row(page, 'Deleted project')).toContainText('Original place unavailable');
  await select(page, 'Deleted project').click();
  await expect(control(toolbar(page), 'bin.restore')).toHaveAttribute(
    'title',
    'Server hosting is not available for this project.',
  );
  await select(page, 'Altar').click();
  await expect(control(toolbar(page), 'bin.purge')).toBeEnabled();
  await expect(control(toolbar(page), 'bin.restore')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('hosted-bin-1194.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: info.outputPath('hosted-bin-dark-1194.png') });
  await page.setViewportSize({ width: 834, height: 1194 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 834);
  await page.screenshot({ path: info.outputPath('hosted-bin-834.png') });
  await select(page, 'Deleted project').dblclick();
  await expect(page.getByRole('dialog')).toContainText('Some saved content was unavailable');
  await page.keyboard.press('Escape');
  unavailable = true;
  await page.reload();
  await expect(
    page.getByRole('status').filter({ hasText: 'Hosted items could not be loaded' }),
  ).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.bin-empty')).toHaveCount(0);
  unavailable = false;
  await control(page, 'bin.retry').click();
  await expect(rows(page)).toHaveCount(2);
  await chooseLanguage(page, 'hu');
  await expect(row(page, 'Altar')).toContainText('Objektum');
  await page.screenshot({ path: info.outputPath('hosted-bin-hu-834.png') });
  await select(page, 'Altar').click();
  await control(toolbar(page), 'bin.purge').click();
  await control(page.getByRole('dialog'), 'bin.purge.confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row(page, 'Altar')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
});

test('a fresh browser can restore a hosted object into the latest cloud project', async ({
  page,
}) => {
  await signedIn(page);
  const { revision, ...project } = newProject('Chapel', null, null, 'EUR', undefined, account);
  const object = newObject('Altar', 'North wall', account);
  const deletionId = crypto.randomUUID();
  const epoch = crypto.randomUUID();
  const now = Date.now();
  const plan = planTrash(
    { ...project, revision, objects: [object] },
    {
      kind: 'object',
      objectId: object.id,
    },
    deletionId,
    context({ scope: 'hosted', organisationId: personal, now }),
  );
  const capture = await captureRecovery(plan, {
    journal: async () => undefined,
    estimate: async () => undefined,
    report: async () => undefined,
    assetBytes: async () => undefined,
  });
  const bundle = await encodeBundle(plan, capture, null);
  const key = { epoch, key: await importCode(plaintextCode) };
  async function envelope(part: string, text: string) {
    const { salt, ciphertext } = await seal(key.key, project.id, `bin:${deletionId}:${part}`, text);
    return { salt, ciphertext };
  }
  const accepted = { allowed: true };
  const entry: BinCatalogEntry = {
    deletionId,
    projectId: project.id,
    entityId: object.id,
    entityKind: 'object',
    state: 'retained',
    version: 1,
    deletedAt: new Date(now).toISOString(),
    deletedBy: account,
    recoverUntil: new Date(plan.entry.recoverUntil).toISOString(),
    manifestSchema: bundle.ref.schema,
    manifestSha256: bundle.ref.sha256,
    coverageMissing: [],
    sourceRevision: revision,
    chunkCount: bundle.chunks.length,
    logicalBytes: bundle.manifest.logicalBytes,
    display: await envelope('display', JSON.stringify({ name: 'Altar', path: ['Chapel'] })),
    legacy: false,
    coverageLegacy: false,
    capabilities: {
      read: accepted,
      restore: accepted,
      purge: accepted,
      device_export: { allowed: false },
    },
  };
  const manifest = await envelope('manifest', JSON.stringify(bundle.manifest));
  const cloud = { ...project, name: 'Chapel (cloud edit)' };
  const head = {
    ...(await sealRevision(
      project.id,
      { epoch, head: { revision: 2 } },
      key,
      JSON.stringify(cloud),
    )),
    revision: 3,
  };
  let restored = false;
  await page.route('**/api/v1/organisations/*/bin', (route) =>
    route.fulfill({
      json: {
        entries: restored ? [] : [entry],
        next: null,
        asOf: new Date().toISOString(),
      },
    }),
  );
  await page.route(`**/api/v1/bin/${deletionId}`, (route) =>
    route.fulfill({ json: { ...entry, manifest } }),
  );
  await page.route(`**/api/v1/bin/${deletionId}/chunks/*`, async (route) => {
    const index = Number(route.request().url().split('/').at(-1));
    const chunk = Buffer.from(bundle.chunks[index]!).toString('base64');
    await route.fulfill({
      contentType: 'application/octet-stream',
      body: JSON.stringify(await envelope(String(index), chunk)),
    });
  });
  await page.route(`**/api/v1/hosted-projects/${project.id}/revision`, (route) =>
    route.fulfill({ json: { epoch, head } }),
  );
  await page.route(`**/api/v1/hosted-projects/${project.id}/bin/operations`, async (route) => {
    const command = route.request().postDataJSON();
    expect(command).toMatchObject({
      intent: 'restore',
      expectedVersions: { [deletionId]: 1 },
      head: { expected: 3 },
    });
    const next = { ...command.head, revision: 4 };
    expect(JSON.parse(await openRevision(project.id, next, key))).toMatchObject({
      name: cloud.name,
      objects: [{ id: object.id, name: object.name }],
    });
    restored = true;
    await route.fulfill({
      json: { versions: { [deletionId]: 2 }, head: next, recoverUntil: {}, cascaded: [] },
    });
  });
  await page.goto(`/organisations/${personal}/bin`);
  await select(page, 'Altar').click();
  await control(toolbar(page), 'bin.restore').click();
  await control(page.getByRole('dialog'), 'bin.restore.confirm').click();
  await expect(page.getByRole('status').filter({ hasText: 'Restored “Altar”.' })).toHaveCount(1);
  await expect(page.locator('.bin-empty')).toHaveText('The Bin is empty.');
  await page.goto('/projects');
  await browserReady(page);
  await expect(browserItem(page, cloud.name)).toBeVisible();
});
