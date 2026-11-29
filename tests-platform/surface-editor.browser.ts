import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { orientedJpeg } from './fixtures/images';

const owner = '00000000-0000-4000-8000-000000000001';
const touchTarget = 44;
const viewports = [
  { name: 'landscape', width: 1194, height: 834 },
  { name: 'portrait', width: 834, height: 1194 },
] as const;

async function signedIn(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        account: { id: owner, email: 'restorer@example.test', state: 'active', role: 'member' },
      },
    }),
  );
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
}

/** A saved project with one surface whose mapping image has a measured assessment. */
async function editorPath(page: Page) {
  await page.goto('/projects');
  return page.evaluate(
    async ({ owner, jpeg }) => {
      const load = (path: string): Promise<unknown> => import(path);
      const { LocalVault } = (await load(
        '/src/platform/vault/vault.ts',
      )) as typeof import('../src/platform/vault/vault');
      const { newProject, localProjects } = (await load(
        '/src/platform/projects/projects.ts',
      )) as typeof import('../src/platform/projects/projects');
      const { measuredAssessments } = (await load(
        '/tests-platform/fixtures/measured-assessment.ts',
      )) as typeof import('./fixtures/measured-assessment');
      const vault = new LocalVault(owner, () => undefined);
      try {
        await vault.openWithoutKey();
        const project = newProject('Editor fixture', 'Wall', 'North face', 'EUR');
        const surface = project.objects[0]!.surfaces[0]!;
        const image = await vault
          .files()
          .stage(
            project.id,
            new File([new Uint8Array(jpeg)], 'synthetic.jpg', { type: 'image/jpeg' }),
          );
        surface.images = [{ id: image.id, role: 'mapping' }];
        surface.assessments = [measuredAssessments(image.id).current];
        const saved = await localProjects(vault).save(project);
        return `/projects/${saved.id}/surfaces/${surface.id}/edit`;
      } finally {
        vault.close();
      }
    },
    { owner, jpeg: Array.from(orientedJpeg) },
  );
}

const editor = (page: Page, id: string) => page.locator(`[data-control-id="${id}"]`);

for (const viewport of viewports) {
  test(`dedicated surface editor (${viewport.name})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    const path = await editorPath(page);
    await page.goto(path);

    // The app chrome is gone and the Surface Top Bar fits the width with 44 px targets.
    await expect(page.locator('.account-shell')).toHaveAttribute('data-editor', /.*/);
    await expect(page.locator('.app-bar')).toBeHidden();
    await expect(page.locator('.app-sidebar')).toBeHidden();
    const bar = page.locator('.surface-editor-bar');
    await expect(bar).toBeVisible();
    for (const button of await bar.locator('button, a').all()) {
      const box = (await button.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(touchTarget - 0.01);
      expect(box.height).toBeGreaterThanOrEqual(touchTarget - 0.01);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', viewport.width);
    await expect(editor(page, 'surface.editor.mode.brush')).toHaveAttribute('aria-pressed', 'true');

    // Both canvases cover the viewport.
    const input = page.locator('.cr-surface-input');
    await expect(input).toBeVisible();
    for (const layer of ['.cr-surface-render', '.cr-surface-input']) {
      const box = (await page.locator(layer).boundingBox())!;
      expect(Math.round(box.width)).toBe(viewport.width);
      expect(Math.round(box.height)).toBe(viewport.height);
    }

    // A brush stroke commits through the journal, survives reload and undoes.
    const undo = editor(page, 'surface.draw.history.undo');
    await expect(undo).toBeDisabled();
    const render = () =>
      page
        .locator('.cr-surface-render')
        .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const painted = () =>
      page.locator('.cr-surface-render').evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const pixel = canvas.getContext('2d')!.getImageData(width / 2, height / 2, 1, 1).data;
        return pixel[3]! > 0;
      });
    await expect.poll(painted).toBe(true);
    const before = await render();
    const cx = viewport.width / 2;
    const cy = viewport.height / 2;
    await page.mouse.move(cx - 60, cy);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) await page.mouse.move(cx - 60 + step * 10, cy + step);
    await page.mouse.up();
    await expect(undo).toBeEnabled();
    await expect.poll(render).not.toBe(before);
    await page.screenshot({ path: info.outputPath(`editor-${viewport.name}-stroke.png`) });
    await page.reload();
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(undo).toBeDisabled();

    // Layers and History share one panel slot.
    const layers = editor(page, 'surface.editor.panel.layers');
    const history = editor(page, 'surface.editor.panel.history');
    await layers.click();
    await expect(layers).toHaveAttribute('aria-pressed', 'true');
    await history.click();
    await expect(history).toHaveAttribute('aria-pressed', 'true');
    await expect(layers).toHaveAttribute('aria-pressed', 'false');
    await page.screenshot({ path: info.outputPath(`editor-${viewport.name}-history.png`) });
    await history.click();
    await expect(history).toHaveAttribute('aria-pressed', 'false');

    // The drawer traps focus, closes on Escape and returns focus to the menu button.
    const menu = editor(page, 'surface.editor.drawer.menu');
    await menu.click();
    await expect(editor(page, 'surface.editor.drawer.back')).toBeVisible();
    await page.waitForTimeout(400); // let the drawer finish its entrance before the screenshot
    await page.screenshot({ path: info.outputPath(`editor-${viewport.name}-drawer.png`) });
    const results = await new AxeBuilder({ page }).include('.surface-editor').analyze();
    expect(results.violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(editor(page, 'surface.editor.drawer.back')).toBeHidden();
    await expect(menu).toBeFocused();

    // Back returns to the surface page with the chrome restored.
    await menu.click();
    await editor(page, 'surface.editor.drawer.back').click();
    await expect(page).toHaveURL(path.replace(/\/edit$/, ''));
    await expect(page.locator('.app-bar')).toBeVisible();
  });
}
