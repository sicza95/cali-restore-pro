import { expect, test, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { aead } from '../src/platform/vault/aead';
import { binCatalog, createBinProject, deleteBinItem, signIn } from './bin-hosted-fixture';
import { browserControl } from './project-browser';

function seedCoOwner(project: string, account: string) {
  const stack = process.env.COMPOSE_PROJECT_NAME;
  const ciStack = !stack && process.env.GITHUB_ACTIONS === 'true';
  if (
    process.env.IDENTITY_SMOKE_DISPOSABLE !== '1' ||
    (!ciStack && !stack?.startsWith('calirestore-qa-'))
  )
    throw new Error('Co-owner fixture requires a named disposable QA stack');
  for (const id of [project, account])
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid fixture ID');
  const result = spawnSync(
    'docker',
    [
      'compose',
      ...(stack ? ['-p', stack] : []),
      'exec',
      '-T',
      'db',
      'psql',
      '-U',
      'calirestore_migrator',
      '-d',
      'calirestore',
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    {
      input: `INSERT INTO project_owners VALUES ('${project}', '${account}');`,
      stdio: ['pipe', 'ignore', 'inherit'],
    },
  );
  if (result.error || result.status !== 0) throw new Error('Could not seed the co-owner fixture');
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

function localPayload(page: Page, account: string, deletion: string) {
  return page.evaluate(
    ({ account, deletion }) =>
      new Promise<unknown[]>((resolve, reject) => {
        const request = indexedDB.open('calirestore-vault');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('bin-payloads');
          const rows = tx
            .objectStore('bin-payloads')
            .getAll(IDBKeyRange.bound([account, deletion], [account, deletion, Infinity]));
          tx.oncomplete = () => {
            db.close();
            resolve(rows.result);
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { account, deletion },
  );
}

test('demotion during a hosted restore refuses the write and retains both recovery copies', async ({
  browser,
  baseURL,
}) => {
  const hostSession = process.env.M06_BIN_REVOCATION_HOST_SESSION;
  const adminSession = process.env.M06_BIN_REVOCATION_ADMIN_SESSION;
  test.skip(
    !hostSession || !adminSession || aead.enabled || process.env.IDENTITY_SMOKE_DISPOSABLE !== '1',
    'Requires a disposable stack with seeded plaintext sessions',
  );
  test.setTimeout(90_000);
  const host = await browser.newContext({ baseURL, viewport: { width: 1194, height: 834 } });
  const admin = await browser.newContext({ baseURL, viewport: { width: 834, height: 1194 } });
  const release = gate();
  try {
    const owner = await signIn(host, baseURL!, hostSession!);
    const restorer = await signIn(admin, baseURL!, adminSession!);
    const orgName = 'Revocation studio';
    const create = await host.request.post('/api/v1/organisations', {
      headers: owner.headers,
      data: { name: orgName, language: 'en' },
    });
    expect(create.ok()).toBe(true);
    const { id: org } = await create.json();
    const orgApi = `/api/v1/organisations/${org}`;
    const invite = await host.request.post(orgApi + '/invitations', {
      headers: owner.headers,
      data: { email: 'bin-revocation-admin@example.test', role: 'admin' },
    });
    expect(invite.ok()).toBe(true);
    const invitations = await (await admin.request.get('/api/v1/organisations')).json();
    const join = await admin.request.post(
      `/api/v1/organisation-invitations/${invitations.invitations[0].id}/accept`,
      { headers: restorer.headers, data: {} },
    );
    expect(join.ok()).toBe(true);

    const source = await host.newPage();
    const created = await createBinProject(
      source,
      { project: 'Revocation chapel', object: 'Bell tower', surface: 'Ceiling' },
      orgName,
    );
    seedCoOwner(created.project, restorer.account);
    await deleteBinItem(source, 'Bell tower');
    const binPath = `/organisations/${org}/bin`;
    await source.goto(binPath);
    await expect.poll(async () => (await binCatalog(host, org, created.project)).length).toBe(1);
    const [entry] = await binCatalog(host, org, created.project);
    const chunkUrl = `/api/v1/bin/${entry!.deletionId}/chunks/0`;
    const chunk = await host.request.get(chunkUrl);
    expect(chunk.ok()).toBe(true);
    const original = await chunk.text();

    const device = await admin.newPage();
    await device.goto(binPath);
    const post = `/api/v1/hosted-projects/${created.project}/bin/operations`;
    const dispatched = gate();
    await device.route('**' + post, async (route) => {
      dispatched.open();
      await release.wait;
      await route.continue();
    });
    await device.getByRole('button', { name: 'Object: Bell tower', exact: true }).click();
    await browserControl(device.locator('.bin-toolbar'), 'bin.restore').click();
    await browserControl(device.getByRole('dialog'), 'bin.restore.confirm').click();
    await dispatched.wait;
    const cached = await localPayload(device, restorer.account, entry!.deletionId);
    expect(cached).toHaveLength(entry!.chunkCount);

    // Leave the administrator with only their organisation role, then demote before dispatch.
    const removeOwner = await host.request.post(
      `/api/v1/hosted-projects/${created.project}/owners/${restorer.account}/remove`,
      { headers: owner.headers, data: {} },
    );
    expect(removeOwner.status()).toBe(204);
    expect((await admin.request.get(chunkUrl)).status()).toBe(200);
    const demotion = await host.request.put(orgApi + '/members/' + restorer.account, {
      headers: owner.headers,
      data: { role: 'member' },
    });
    expect(demotion.ok()).toBe(true);
    const refused = device.waitForResponse((response) => response.url().endsWith(post));
    release.open();
    const denial = await refused;
    expect(denial.status()).toBe(403);
    expect(await denial.json()).toEqual({ error: 'forbidden' });
    await expect(device.getByRole('alert')).toHaveText('You cannot manage this item.');
    await expect(device.locator('.bin-page [aria-live="polite"]')).toBeEmpty();
    expect(await localPayload(device, restorer.account, entry!.deletionId)).toEqual(cached);
    expect(await (await host.request.get(chunkUrl)).text()).toBe(original);
    expect(await binCatalog(host, org, created.project)).toEqual([entry]);
    expect((await admin.request.get(chunkUrl)).status()).toBe(403);
    await device.reload();
    await expect(device.locator('.bin-empty')).toBeVisible();
    expect(await localPayload(device, restorer.account, entry!.deletionId)).toEqual(cached);
  } finally {
    release.open();
    await Promise.all([host.close(), admin.close()]);
  }
});
