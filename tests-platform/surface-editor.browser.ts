import { readFile } from 'node:fs/promises';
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
async function editorPath(page: Page, fixture: 'measured' | 'empty' | 'impact' = 'measured') {
  await page.goto('/projects');
  return page.evaluate(
    async ({ owner, jpeg, fixture }) => {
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
        const path = `/projects/${project.id}/surfaces/${surface.id}/edit`;
        if (fixture === 'empty') {
          await localProjects(vault).save(project);
          return path;
        }
        const image = await vault
          .files()
          .stage(
            project.id,
            new File([new Uint8Array(jpeg)], 'synthetic.jpg', { type: 'image/jpeg' }),
          );
        surface.images = [{ id: image.id, role: 'mapping' }];
        const measured = measuredAssessments(image.id);
        surface.assessments = [measured.current];
        if (fixture === 'impact') {
          surface.checkpoints = [measured.checkpoint];
          surface.cover = { assetId: image.id };
          project.objects[0]!.cover = { assetId: image.id };
          project.cover = { assetId: image.id };
        }
        const saved = await localProjects(vault).save(project);
        if (fixture === 'impact') {
          const { emptyJournal, journalHead, journalText } = (await load(
            '/src/platform/projects/surface-journal.ts',
          )) as typeof import('../src/platform/projects/surface-journal');
          const assessment = saved.objects[0]!.surfaces[0]!.assessments![0];
          await vault.projects().saveJournal(
            {
              ref: { project: project.id, surface: surface.id, source: image.id },
              expected: 0,
              text: journalText({
                ...emptyJournal(),
                head: await journalHead(assessment),
                drafts: [
                  {
                    layer: 2,
                    undone: [],
                    pending: [
                      {
                        id: 1,
                        action: 'stroke',
                        points: [{ at: [20, 20] }],
                        closed: false,
                        operation: 'add',
                        width: 2,
                        region: [],
                      },
                    ],
                  },
                ],
              }),
            },
            saved.revision,
          );
        }
        return path;
      } finally {
        vault.close();
      }
    },
    { owner, jpeg: Array.from(orientedJpeg), fixture },
  );
}

const imageControl = (page: Page, key: string) => editor(page, `surface.editor.image.${key}`);
const cropControl = (page: Page, key: string) => editor(page, `surface.editor.crop.${key}`);

// Read the UI overlay: the photo and committed masks live on the other canvas.
function cropCorner(page: Page) {
  return page.locator('.cr-surface-input').evaluate((node: HTMLCanvasElement) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const pixels = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data;
    for (let row = 0; row < node.height; row++) {
      for (let col = 0; col < node.width; col++) {
        const index = (row * node.width + col) * 4;
        if (
          pixels[index]! > 245 &&
          pixels[index + 1]! > 245 &&
          pixels[index + 2]! > 245 &&
          pixels[index + 3]! > 245
        ) {
          return { x: x + (col * width) / node.width, y: y + (row * height) / node.height };
        }
      }
    }
  });
}

async function chooseImage(page: Page, action: string, name: string, buffer = orientedJpeg) {
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    imageControl(page, action).click(),
  ]);
  await picker.setFiles({
    name,
    mimeType: name.endsWith('.png') ? 'image/png' : 'image/jpeg',
    buffer,
  });
}

async function expectImageTools(page: Page, enabled: boolean) {
  for (const mode of ['crop', 'measure', 'brush', 'pen']) {
    const button = editor(page, `surface.editor.mode.${mode}`);
    if (enabled) await expect(button).toBeEnabled();
    else await expect(button).toBeDisabled();
  }
}

for (const viewport of viewports) {
  test(`Image mode states and reference alignment (${viewport.name})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    const path = await editorPath(page, 'empty');
    await page.goto(path);
    await expectImageTools(page, false);
    await expect(imageControl(page, 'upload')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`image-empty-${viewport.name}.png`) });

    const sample = await readFile(new URL('../public/photos/painted-plaster.png', import.meta.url));
    await chooseImage(page, 'upload', 'painted-plaster.png', sample);
    await expect(editor(page, 'surface.editor.mode.crop')).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(path);
    await expectImageTools(page, true);
    await editor(page, 'surface.editor.mode.image').click();
    await expect(page.getByText('painted-plaster.png', { exact: true })).toBeVisible();
    await expect(page.getByText('No reference images.')).toBeVisible();
    const painted = () =>
      page.locator('.cr-surface-render').evaluate((element: HTMLCanvasElement) => {
        const pixels = element
          .getContext('2d')!
          .getImageData(0, 0, element.width, element.height).data;
        return pixels.some((value, index) => index % 4 === 3 && value > 0);
      });
    await expect.poll(painted).toBe(true);
    await page.screenshot({ path: info.outputPath(`image-single-${viewport.name}.png`) });

    await chooseImage(page, 'reference.upload', 'reference.jpg');
    await expect(page.getByText('reference.jpg', { exact: true })).toBeVisible();
    const menu = imageControl(page, 'reference.more');
    await expect(menu).toHaveAccessibleName('Actions for reference.jpg');
    for (const control of [imageControl(page, 'replace'), imageControl(page, 'delete'), menu]) {
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(touchTarget);
      expect(box.width).toBeGreaterThanOrEqual(touchTarget);
    }
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(imageControl(page, 'reference.align')).toBeVisible();
    await expect.poll(painted).toBe(true);
    await page.screenshot({ path: info.outputPath(`image-references-${viewport.name}.png`) });
    await page.keyboard.press('Escape');
    await expect(imageControl(page, 'reference.align')).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
    await imageControl(page, 'reference.align').click();
    await expect(page).toHaveURL(/\?align=/);
    await expect(editor(page, 'surface.review.align')).toHaveAttribute('aria-pressed', 'true');
    await expect(editor(page, 'surface.review.auto')).toBeEnabled();
    await expect(editor(page, 'surface.review.manualPairs')).toBeVisible();
  });
}

test('a reviewed mapping replacement clears the old geometry and deletion re-enables upload', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize(viewports[0]);
  await signedIn(page);
  const path = await editorPath(page, 'impact');
  await page.goto(path);
  const imageMode = editor(page, 'surface.editor.mode.image');
  await imageMode.click();
  await expect(page.getByText('synthetic.jpg')).toBeVisible();
  const confirm = imageControl(page, 'confirm');
  const counts = page.getByRole('dialog').locator('dd');
  const remove = imageControl(page, 'delete');
  await remove.click();
  await expect(counts).toHaveText(['3', '1', '1']);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(page.getByText('synthetic.jpg')).toBeVisible();

  await chooseImage(page, 'replace', 'replacement.jpg');
  await expect(counts).toHaveText(['3', '1', '1']);
  await confirm.click();
  await expect(editor(page, 'surface.editor.mode.crop')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await imageMode.click();
  await expect(page.getByText('replacement.jpg')).toBeVisible();
  await expect(page.getByText('synthetic.jpg')).toHaveCount(0);
  await remove.click();
  await expect(counts).toHaveText(['0', '0', '0']);
  await confirm.click();
  await expect(imageControl(page, 'upload')).toBeVisible();
  await page.reload();
  await expect(imageControl(page, 'upload')).toBeVisible();
  await expectImageTools(page, false);
});

const editor = (page: Page, id: string) => page.locator(`[data-control-id="${id}"]`);

for (const viewport of viewports) {
  test(`Crop frame autosaves and applies as one undoable edit (${viewport.name})`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page));
    const crop = editor(page, 'surface.editor.mode.crop');
    const history = editor(page, 'surface.editor.panel.history');
    const undo = editor(page, 'surface.draw.history.undo');
    await crop.click();
    await expect(cropControl(page, 'apply')).toBeEnabled();
    if (viewport.name === 'portrait') await cropControl(page, 'free').click();
    await expect.poll(async () => !!(await cropCorner(page))).toBe(true);
    const original = (await cropCorner(page))!;
    await page.mouse.move(original.x, original.y);
    await page.mouse.down();
    await page.mouse.move(original.x + 64, original.y + 42, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await cropCorner(page))?.x).toBeGreaterThan(original.x + 30);
    await page.screenshot({ path: info.outputPath(`crop-frame-${viewport.name}.png`) });

    const rotation = cropControl(page, 'rotation.slider');
    await rotation.press('ArrowRight');
    await expect(cropControl(page, 'rotation.number')).toHaveValue('1');
    if (viewport.name === 'landscape') await cropControl(page, 'free').click();
    await expect(cropControl(page, 'perspectiveX.slider')).toBeDisabled();
    await editor(page, 'surface.editor.mode.brush').click();
    await cropControl(page, 'leave.stay').click();
    await expect(crop).toHaveAttribute('aria-pressed', 'true');
    const save = page.locator('.surface-editor-bar .cr-save');
    await expect(save).toHaveAttribute('data-state', 'saved');
    await page.reload();
    await expect(cropControl(page, 'rotation.number')).toHaveValue('1');
    await expect(cropControl(page, 'perspectiveY.slider')).toBeDisabled();
    await page.screenshot({ path: info.outputPath(`crop-free-${viewport.name}.png`) });

    const measure = editor(page, 'surface.editor.mode.measure');
    await (viewport.name === 'portrait' ? measure : cropControl(page, 'apply')).click();
    await expect(measure).toHaveAttribute('aria-pressed', 'true');
    await history.click();
    await expect(page.getByText(/Applied frame/)).toBeVisible();
    await page.screenshot({ path: info.outputPath(`crop-applied-${viewport.name}.png`) });
    await expect(undo).toHaveAccessibleName(/Applied frame/);
    await undo.click();
    await expect(undo).toBeDisabled();
    await history.click();
    await crop.click();
    await expect(rotation).toHaveValue('0');
    await expect(cropControl(page, 'perspectiveX.slider')).toBeEnabled();
    await expect.poll(async () => (await cropCorner(page))?.x).toBeCloseTo(original.x, 0);
  });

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
