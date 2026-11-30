import type { Page } from '@playwright/test';

const owner = '00000000-0000-4000-8000-000000000001';

/** Signs the page in as a synthetic owner without a server (the editor works on the local vault). */
export async function signedIn(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        account: { id: owner, email: 'restorer@example.test', state: 'active', role: 'member' },
      },
    }),
  );
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
}

/**
 * Saves a project whose only surface has `jpeg` as its mapping image and no assessment yet, and
 * returns the dedicated editor route. The bytes reach the page through a routed URL, so a 10 MB
 * fixture is not serialized through `evaluate`.
 */
export async function editorWithImage(page: Page, jpeg: Buffer) {
  await page.route('**/perf-fixture.jpg', (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: jpeg }),
  );
  await page.goto('/projects');
  return page.evaluate(async (owner) => {
    const load = (path: string): Promise<unknown> => import(path);
    const { LocalVault } = (await load(
      '/src/platform/vault/vault.ts',
    )) as typeof import('../../src/platform/vault/vault');
    const { newProject, localProjects } = (await load(
      '/src/platform/projects/projects.ts',
    )) as typeof import('../../src/platform/projects/projects');
    const bytes = await (await fetch('/perf-fixture.jpg')).blob();
    const vault = new LocalVault(owner, () => undefined);
    try {
      await vault.openWithoutKey();
      const project = newProject('Editor perf', 'Wall', 'North face', 'EUR');
      const surface = project.objects[0]!.surfaces[0]!;
      const image = await vault
        .files()
        .stage(project.id, new File([bytes], 'synthetic.jpg', { type: 'image/jpeg' }));
      surface.images = [{ id: image.id, role: 'mapping' }];
      const saved = await localProjects(vault).save(project);
      return `/projects/${saved.id}/surfaces/${surface.id}/edit`;
    } finally {
      vault.close();
    }
  }, owner);
}

/** A two-finger pinch through CDP touch events, so the canvas sees `pointerType: 'touch'`. */
export async function pinch(
  page: Page,
  center: { x: number; y: number },
  from: number,
  to: number,
  steps: number,
) {
  const cdp = await page.context().newCDPSession(page);
  const points = (spread: number) => [
    { x: center.x - spread / 2, y: center.y, id: 1 },
    { x: center.x + spread / 2, y: center.y, id: 2 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
  for (let step = 1; step <= steps; step++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: points(from + ((to - from) * step) / steps),
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
