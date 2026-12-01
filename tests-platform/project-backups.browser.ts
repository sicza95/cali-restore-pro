import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { aead } from '../src/platform/vault/aead';
import { chooseLanguage } from './app-navigation';
import { previewOrigin } from './files-origins';
import { dng } from './fixtures/images';
import { offlineSwitch } from './go-offline';
import {
  browserControl,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  openItem,
  openProjectSettings,
} from './project-browser';

async function openFreshVault(page: Page, origin = '') {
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
  await page.goto(origin + '/projects');
}

test('download and restore an encrypted project through the controls in a fresh browser vault', async ({
  page,
  browser,
  browserName,
}, info) => {
  await page.setViewportSize({ width: 1194, height: 834 });
  await openFreshVault(page);
  // Originals attach on the surface page since the project browser replaced the long form.
  const created = await createHierarchyViaBrowser(page, { project: 'East Chapel' });
  await page.getByLabel('Original file', { exact: true }).setInputFiles({
    name: 'plaster-detail.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: dng,
  });
  await page.getByRole('button', { name: 'Attach original', exact: true }).click();
  await expect(page.locator('.project-originals').getByText('plaster-detail.dng')).toBeVisible();
  const originalPath = created.surfacePath;
  // Calibrate and record a checkpoint in the dedicated editor, then return to the surface page.
  const control = (p: Page, key: string) => p.locator(`[data-control-id="${key}"]`);
  const settled = (p: Page) =>
    expect(p.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
      'data-state',
      /saving|draft/,
    );
  const checkpoint = (p: Page) =>
    control(p, 'surface.editor.history.preview').filter({ hasText: 'Baseline assessment' });
  await control(page, 'surface.editor.open').click();
  await control(page, 'surface.editor.mode.measure').click();
  await control(page, 'surface.editor.measure.unit').selectOption('m');
  for (const [axis, value] of [
    ['width', '2'],
    ['height', '3'],
  ] as const) {
    const field = control(page, `surface.editor.measure.${axis}`);
    await field.fill(value);
    await field.press('Enter');
    await settled(page);
  }
  await control(page, 'surface.editor.panel.history').click();
  await control(page, 'surface.editor.history.create').click();
  await control(page, 'surface.editor.history.name').fill('Baseline assessment');
  await control(page, 'surface.editor.history.confirm').click();
  await expect(checkpoint(page)).toBeVisible();
  await control(page, 'surface.editor.drawer.menu').click();
  await control(page, 'surface.editor.drawer.back').click();
  await expect(page.getByRole('region', { name: 'Surface measurements' })).toContainText('6 m²');
  await page.locator('[data-control-id="surface.project"]').click();
  await openProjectSettings(page);
  await page.getByText('Export backup', { exact: true }).click();
  const includeBin = page.getByRole('checkbox', { name: 'Include Bin' });
  await expect(includeBin).not.toBeChecked();
  await expect(includeBin).toHaveAccessibleDescription(/original recovery deadlines/);
  await includeBin.focus();
  await includeBin.press('Space');
  await expect(includeBin).toBeChecked();
  await page.getByRole('button', { name: 'Prepare backup' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('include-bin-landscape.png') });
  await page.getByRole('button', { name: 'Prepare backup' }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download backup' }).click();
  const archive = info.outputPath('download.crproject');
  await (await downloaded).saveAs(archive);
  await page.screenshot({ path: info.outputPath('backup-landscape.png'), fullPage: true });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  const fresh = await browser.newContext({ viewport: { width: 834, height: 1194 } });
  try {
    const target = await fresh.newPage();
    await openFreshVault(target, previewOrigin);
    await expect.poll(() => target.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await browserReady(target);
    await expect(browserItem(target, 'East Chapel')).toHaveCount(0);
    await (
      await offlineSwitch(fresh, browserName)
    )(true);
    // Import backup is the New button's second option at the root.
    await browserControl(target, 'browser.import').click();
    await browserControl(target.getByRole('dialog'), 'projects.restore').click();
    await target.getByLabel('Backup file').setInputFiles(archive);
    await target.screenshot({ path: info.outputPath('backup-portrait.png'), fullPage: true });
    expect((await new AxeBuilder({ page: target }).analyze()).violations).toEqual([]);
    await target.getByRole('button', { name: 'Restore as a local copy' }).click();
    // The restored copy opens at its objects; walk down to the surface and its original.
    await expect(target.getByRole('heading', { level: 1, name: 'East Chapel' })).toBeVisible();
    await openItem(target, 'Object 1');
    await openItem(target, 'Surface 1');
    await expect(
      target.locator('.project-originals').getByText('plaster-detail.dng'),
    ).toBeVisible();
    await expect(
      target.getByRole('listitem').getByRole('combobox', { name: 'Image role' }),
    ).toHaveValue('mapping');
    await expect(target.getByRole('region', { name: 'Surface measurements' })).toContainText(
      '6 m²',
    );
    // The restored checkpoint opens in the dedicated editor's History panel.
    await control(target, 'surface.editor.open').click();
    await control(target, 'surface.editor.panel.history').click();
    await expect(checkpoint(target)).toBeVisible();
    expect(new URL(target.url()).pathname).not.toContain(originalPath);
  } finally {
    await fresh.close();
  }
});

test('shows the skipped Bin count before opening a restored project', async ({ page }, info) => {
  await page.setViewportSize({ width: 834, height: 1194 });
  await openFreshVault(page);
  await chooseLanguage(page, 'hu');
  await browserReady(page);
  const bytes = await page.evaluate(async () => {
    const load = (path: string): Promise<unknown> => import(path);
    const { LocalVault } = (await load(
      '/src/platform/vault/vault.ts',
    )) as typeof import('../src/platform/vault/vault');
    const { localProjects, newProject } = (await load(
      '/src/platform/projects/projects.ts',
    )) as typeof import('../src/platform/projects/projects');
    const { localBin } = (await load(
      '/src/platform/projects/bin/local-bin.ts',
    )) as typeof import('../src/platform/projects/bin/local-bin');
    const vault = new LocalVault('expired-bin-fixture', () => undefined);
    await vault.create('ab'.repeat(32), false);
    try {
      const project = await localProjects(vault).save(
        newProject('Expired Bin', 'Old object', null, 'EUR'),
      );
      const bin = localBin(vault, 'expired-bin-fixture', () => 0);
      await bin.trash(project, { kind: 'object', objectId: project.objects[0]!.id });
      const { blob } = await vault.projectBackups().export(project.id, { includeBin: true });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    } finally {
      vault.close();
    }
  });
  await browserControl(page, 'browser.import').click();
  const dialog = page.getByRole('dialog');
  await browserControl(dialog, 'projects.restore').click();
  await dialog.getByLabel('Biztonsági mentés fájlja').setInputFiles({
    name: 'expired.crproject',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(bytes),
  });
  await dialog.getByRole('button', { name: 'Visszaállítás helyi másolatként' }).click();
  await expect(dialog.getByRole('status')).toHaveText('1 lejárt lomtárelem kimaradt.');
  await page.screenshot({ path: info.outputPath('expired-bin-portrait.png') });
  await dialog.getByRole('button', { name: 'Visszaállított projekt megnyitása' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Expired Bin' })).toBeVisible();
});

test('authenticates all original chunks and rolls back a cancelled or aborted import', async ({
  page,
}) => {
  test.skip(!aead.enabled, 'checks wrong keys and tampering; encryption is off (aead.ts)');
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const vaultModule = '/src/platform/vault/vault.ts';
    const storeModule = '/src/platform/vault/store.ts';
    const projectModule = '/src/platform/projects/projects.ts';
    const formatModule = '/src/platform/vault/file-format.ts';
    const { LocalVault } = (await import(
      vaultModule
    )) as typeof import('../src/platform/vault/vault');
    const { accountRange, connect, fileTable } = (await import(
      storeModule
    )) as typeof import('../src/platform/vault/store');
    const { localProjects, newProject } = (await import(
      projectModule
    )) as typeof import('../src/platform/projects/projects');
    const { chunkBytes } = (await import(
      formatModule
    )) as typeof import('../src/platform/vault/file-format');
    const source = new LocalVault('source', () => undefined);
    await source.create('ab'.repeat(32), false);
    const project = newProject('Hidden chapel', 'Hidden object', 'Hidden surface', 'HUF');
    const bytes = new Uint8Array(chunkBytes + 3);
    bytes.fill(237);
    bytes.set([12, 13, 14], chunkBytes);
    const original = await source.files().stage(
      project.id,
      new File([bytes], 'hidden-original.dng', {
        type: 'image/x-adobe-dng',
      }),
    );
    const [object] = project.objects;
    const [surface] = object!.surfaces;
    surface!.images.push({ id: original.id, role: 'mapping' });
    const load = (path: string): Promise<unknown> => import(path);
    const { backupRecords } = (await load(
      '/tests-platform/fixtures/backup-records.ts',
    )) as typeof import('./fixtures/backup-records');
    const { estimateRepository } = (await load(
      '/src/platform/estimates/persistence.ts',
    )) as typeof import('../src/platform/estimates/persistence');
    const { reportRepository } = (await load(
      '/src/platform/reports/persistence.ts',
    )) as typeof import('../src/platform/reports/persistence');
    const records = backupRecords(project.id, original.id);
    await estimateRepository(source).save(project.id, 0, records.estimate);
    await reportRepository(source).save(project.id, 0, records.report);
    object!.surfaces.push({
      ...surface!,
      id: crypto.randomUUID(),
      images: [{ id: original.id, role: 'reference' }],
    });
    await localProjects(source).save(project);
    const { blob, code } = await source.projectBackups().export(project.id);
    await source.forget(true);
    source.close();

    const target = new LocalVault('destination', () => undefined);
    await target.create('cd'.repeat(32), false);
    const backups = target.projectBackups();
    const db = await connect();
    const counts = async () => ({
      projects: (await localProjects(target).list()).length,
      estimates: (await target.estimates().list()).length,
      reports: (await target.reports().list()).length,
      files: await new Promise<number>((resolve, reject) => {
        const request = db
          .transaction(fileTable)
          .objectStore(fileTable)
          .count(accountRange('destination'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
    });
    const rejected = (promise: Promise<unknown>) =>
      promise.then(
        () => false,
        () => true,
      );
    const last = new Uint8Array(await blob.slice(-1).arrayBuffer());
    last[0] = last[0]! ^ 1;
    const wrong = await rejected(backups.import(blob, '00'.repeat(32)));
    const corrupt = await rejected(backups.import(new Blob([blob.slice(0, -1), last]), code));
    const truncated = await rejected(backups.import(blob.slice(0, -1), code));
    const trailing = await rejected(backups.import(new Blob([blob, last]), code));
    const cancel = new AbortController();
    const cancelled = await rejected(
      backups.import(blob, code, {
        signal: cancel.signal,
        progress: () => cancel.abort(),
      }),
    );

    // Abort after queuing the project and some file rows, before IDB can commit.
    const add = IDBObjectStore.prototype.add;
    let injected = false;
    IDBObjectStore.prototype.add = function (value: unknown, key?: IDBValidKey) {
      const request = add.call(this, value, key);
      if (this.name === fileTable && Array.isArray(key) && key[2] === 1) {
        // Abort after the write callbacks have all run, to model a storage failure.
        request.onsuccess = () => {
          injected = true;
          this.transaction.abort();
        };
      }
      return request;
    };
    let aborted: boolean;
    try {
      aborted = await rejected(backups.import(blob, code));
    } finally {
      IDBObjectStore.prototype.add = add;
    }
    const afterFailures = await counts();
    const restored = await backups.import(blob, code);
    target.lock();
    await target.unlock('cd'.repeat(32));
    const [reopened] = await localProjects(target).list();
    const refs = reopened!.objects[0]!.surfaces.flatMap((entry) => entry.images);
    const ref = { project: reopened!.id, id: refs[0]!.id };
    const estimate = (await estimateRepository(target).load(restored.id))!;
    const report = (await reportRepository(target).load(restored.id))!;
    const restoredEstimate = structuredClone(records.estimate);
    restoredEstimate.draft.project = restored.id;
    restoredEstimate.draft.revision = 0;
    restoredEstimate.draft.phases[0]!.quantity!.project = restored.id;
    restoredEstimate.draft.phases[0]!.scopeSource = ref.id;
    restoredEstimate.snapshots[0]!.input = structuredClone(restoredEstimate.draft);
    const restoredReport = structuredClone(records.report);
    restoredReport.project = restored.id;
    restoredReport.projectRevision = 0;
    restoredReport.settings.surfaces['surface-a']!.references = [ref.id];
    const metadata = await target.files().metadata(ref);
    const chunks: Uint8Array[] = [];
    for await (const chunk of target.files().original(ref)) chunks.push(chunk);
    const matches =
      chunks.length === 2 &&
      chunks.every(
        (chunk, index) =>
          chunk.length === (index === 0 ? chunkBytes : 3) &&
          chunk.every((byte, offset) => byte === bytes[index * chunkBytes + offset]),
      );
    const raw = new TextDecoder().decode(await blob.arrayBuffer());
    const afterRecovery = await counts();
    await target.files().removeLocal(ref);
    const missingOriginal = await rejected(target.projectBackups().export(restored.id));
    db.close();
    target.close();

    return {
      wrong,
      corrupt,
      truncated,
      trailing,
      cancelled,
      injected,
      aborted,
      afterFailures,
      afterRecovery,
      metadata,
      matches,
      estimateIntact: JSON.stringify(estimate.document) === JSON.stringify(restoredEstimate),
      reportIntact: JSON.stringify(report.document) === JSON.stringify(restoredReport),
      documentRevisions: [estimate.revision, report.revision],
      missingOriginal,
      ciphertext: ![
        'Hidden chapel',
        'Hidden object',
        'Hidden surface',
        'hidden-original.dng',
        'Private backup assumptions',
        'Private report notes',
        code,
      ].some((value) => raw.includes(value)),
      independent: restored.id !== project.id && ref.id !== original.id,
      deduplicated: refs[0]!.id === refs[1]!.id,
      roles: refs.map((entry) => entry.role),
      hierarchy: [
        reopened!.name,
        reopened!.objects[0]!.name,
        reopened!.objects[0]!.surfaces[0]!.name,
      ],
      currency: reopened!.settings.currency,
    };
  });

  expect(result).toEqual({
    wrong: true,
    corrupt: true,
    truncated: true,
    trailing: true,
    cancelled: true,
    injected: true,
    aborted: true,
    afterFailures: { projects: 0, estimates: 0, reports: 0, files: 0 },
    afterRecovery: { projects: 1, estimates: 1, reports: 1, files: 4 },
    metadata: { name: 'hidden-original.dng', type: 'image/x-adobe-dng', size: 1048579 },
    matches: true,
    estimateIntact: true,
    reportIntact: true,
    documentRevisions: [1, 1],
    missingOriginal: true,
    ciphertext: true,
    independent: true,
    deduplicated: true,
    roles: ['mapping', 'reference'],
    hierarchy: ['Hidden chapel', 'Hidden object', 'Hidden surface'],
    currency: 'HUF',
  });
});
