import { expect, test } from '@playwright/test';
import type { RevisionState } from '../src/platform/projects/revisions';
import { aead } from '../src/platform/vault/aead';
import { binCatalog, createBinProject, deleteBinItem, signIn } from './bin-hosted-fixture';
import { browserControl, browserItem, browserReady, openItem } from './project-browser';

test('a restarted stale device cannot reintroduce a purged object by command or snapshot', async ({
  browser,
  baseURL,
}) => {
  const session = process.env.M06_BIN_REPLAY_SESSION;
  test.skip(!session || aead.enabled, 'Requires a disposable owner session in plaintext mode');
  test.setTimeout(90_000);
  const owner = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  const stale = await browser.newContext({ baseURL, viewport: { width: 834, height: 1194 } });
  try {
    await signIn(owner, baseURL!, session!);
    const actor = await signIn(stale, baseURL!, session!);
    const source = await owner.newPage();
    const created = await createBinProject(source, {
      project: 'Replay chapel',
      object: 'Oratory',
      surface: 'Plaster',
    });
    const { organisations } = await (await owner.request.get('/api/v1/organisations')).json();
    const org = organisations.find((row: { personal: boolean }) => row.personal).id;
    const binPath = `/organisations/${org}/bin`;
    const path = `/api/v1/hosted-projects/${created.project}/revision`;
    const headers = { ...actor.headers, 'X-Sync-Account': actor.account };
    const read = async () => {
      const response = await owner.request.get(path, { headers });
      expect(response.ok()).toBe(true);
      return (await response.json()) as RevisionState;
    };
    const before = await read();
    expect(before.head?.revision).toBe(1);

    let device = await stale.newPage();
    await device.goto('/projects');
    await openItem(device, 'Replay chapel');
    await browserReady(device);
    await expect(browserItem(device, 'Oratory')).toHaveAttribute(
      'data-browser-item',
      created.object,
    );
    await stale.setOffline(true);
    await deleteBinItem(device, 'Oratory');
    await device.close();

    await deleteBinItem(source, 'Oratory');
    await source.goto(binPath);
    await expect.poll(async () => (await binCatalog(owner, org, created.project)).length).toBe(1);
    const [retained] = await binCatalog(owner, org, created.project);
    await source.getByRole('button', { name: 'Object: Oratory', exact: true }).click();
    await browserControl(source.locator('.bin-toolbar'), 'bin.purge').click();
    await browserControl(source.getByRole('dialog'), 'bin.purge.confirm').click();
    await expect(source.locator('.bin-empty')).toBeVisible();
    const purged = await read();
    expect(purged).toMatchObject({ head: { revision: 2 }, binRevisionFloor: 2 });

    await stale.setOffline(false);
    device = await stale.newPage();
    const sent = device.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/bin/operations'),
    );
    await device.goto(binPath);
    const refused = await sent;
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toEqual({ error: 'not_retained' });
    // The server can never accept this deletion: the device keeps its copy as a local entry.
    const kept = device.locator('.bin-row').filter({ hasText: 'Oratory' });
    await expect(kept.locator('[data-bin-sync]')).toHaveAttribute('data-bin-sync', 'local');
    await expect(device.locator('.bin-page [aria-live="polite"]')).toBeEmpty();
    await device.reload();
    await expect(kept.locator('[data-bin-sync]')).toHaveAttribute('data-bin-sync', 'local');

    // Even a writer targeting the current head cannot publish a snapshot from before the fence.
    const obsolete = await stale.request.put(path, {
      headers,
      data: { ...before.head, revision: undefined, expected: 2, sourceRevision: 1 },
    });
    expect(obsolete.status()).toBe(409);
    expect(await obsolete.json()).toEqual({ error: 'revision_bin_changed' });
    expect(await read()).toEqual(purged);
    expect(await binCatalog(owner, org, created.project)).toEqual([]);
    const chunk = await owner.request.get(`/api/v1/bin/${retained!.deletionId}/chunks/0`);
    expect(chunk.status()).toBe(409);
    await source.goto(created.projectPath);
    await browserReady(source);
    await expect(browserItem(source, 'Oratory')).toHaveCount(0);
  } finally {
    await Promise.all([owner.close(), stale.close()]);
  }
});
