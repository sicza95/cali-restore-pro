import { expect, test, type Locator, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const panel = (page: Page) => page.locator('.surface-layers');
const row = (page: Page, id: number) => panel(page).locator(`[data-layer-id="${id}"]`);
const header = (page: Page, id: number) => row(page, id).locator(':scope > .surface-layer-row');
const control = (root: Locator, key: string) =>
  root.locator(`[data-control-id="surface.editor.layers.${key}"]`);
const select = (root: Locator) => root.locator('[data-control-id="surface.draw.layer.select"]');
const rootOrder = (page: Page) =>
  panel(page).locator(':scope > .surface-layer-list > li > .surface-layer-row .surface-layer-name');
const children = (page: Page) =>
  row(page, 5).locator(
    ':scope > .surface-layer-list > li > .surface-layer-row .surface-layer-name',
  );
const initial = ['North wall details', 'Cleaning scope', 'Pigment loss', 'Assessed extent'];
const reordered = ['North wall details', 'Pigment loss', 'Cleaning scope', 'Assessed extent'];

async function openLayers(page: Page, viewport: (typeof viewports)[number]) {
  await page.setViewportSize(viewport);
  await signedIn(page);
  await page.goto(await editorPath(page, 'layer-moves'));
  await editor(page, 'surface.editor.panel.layers').click();
  await expect(rootOrder(page)).toHaveText(initial);
}

async function point(locator: Locator, yFraction = 0.5) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height * yFraction };
}

async function startDrag(page: Page, locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const at = await point(locator);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
}

async function dragOver(page: Page, locator: Locator, yFraction?: number) {
  const at = await point(locator, yFraction);
  await page.mouse.move(at.x, at.y, { steps: 8 });
}

for (const viewport of viewports) {
  test(`moves layers with the handle and keyboard (${viewport.name})`, async ({ page }, info) => {
    await openLayers(page, viewport);
    const screenshot = (state: string) =>
      page.screenshot({ path: info.outputPath(`layers-move-${state}-${viewport.name}.png`) });
    const pigment = header(page, 2);
    const cleaning = header(page, 3);
    const folder = header(page, 5);
    const master = header(page, 1);
    const undo = editor(page, 'surface.draw.history.undo');

    await startDrag(page, select(pigment));
    await dragOver(page, cleaning, 0.25);
    await expect(panel(page)).not.toHaveAttribute('data-dragging');
    await page.mouse.up();
    await expect(rootOrder(page)).toHaveText(initial);

    await startDrag(page, control(pigment, 'move'));
    await dragOver(page, cleaning, 0.25);
    await expect(cleaning).toHaveAttribute('data-drop', 'after');
    await screenshot('reorder');
    await page.mouse.up();
    await expect(rootOrder(page)).toHaveText(reordered);
    await expect(page.getByRole('menu')).toHaveCount(0);

    await expect(children(page)).toHaveCount(0);
    await startDrag(page, control(pigment, 'move'));
    await dragOver(page, folder);
    await expect(folder).toHaveAttribute('data-drop', 'inside');
    await expect(children(page)).toHaveText(['Hidden layer']);
    await screenshot('folder-hover');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(children(page)).toHaveCount(0);
    await expect(rootOrder(page)).toHaveText(reordered);

    await startDrag(page, control(pigment, 'move'));
    await dragOver(page, folder);
    await expect(children(page)).toHaveText(['Hidden layer']);
    await page.mouse.up();
    await expect(children(page)).toHaveText(['Pigment loss', 'Hidden layer']);
    await screenshot('after-drop');
    await undo.click();
    await expect(children(page)).toHaveCount(0);
    await expect(rootOrder(page)).toHaveText(reordered);

    const trigger = control(cleaning, 'move');
    const menu = page.getByRole('menu', { name: 'Move · Cleaning scope' });
    await trigger.press('ArrowDown');
    await expect(control(menu, 'moveUp')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rootOrder(page)).toHaveText(initial);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await expect(control(menu, 'moveDown')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(control(menu, 'moveInto')).toBeFocused();
    await screenshot('keyboard-menu');
    await page.keyboard.press('Enter');
    await expect(children(page)).toHaveText(['Cleaning scope', 'Hidden layer']);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('ArrowUp');
    await expect(control(menu, 'moveOut')).toBeFocused();
    await page.keyboard.press('Enter');
    const afterOut = ['Cleaning scope', 'North wall details', 'Pigment loss', 'Assessed extent'];
    await expect(rootOrder(page)).toHaveText(afterOut);
    await expect(children(page)).toHaveText(['Hidden layer']);
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(control(menu, 'moveUp')).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await expect(control(master, 'move')).toHaveCount(0);
    await startDrag(page, select(master));
    await dragOver(page, pigment, 0.25);
    await expect(panel(page)).not.toHaveAttribute('data-dragging');
    await page.mouse.up();
    await expect(rootOrder(page)).toHaveText(afterOut);
  });
}

test.describe('touch layer moves', () => {
  test.use({ hasTouch: true });
  test.skip(({ browserName }) => browserName !== 'chromium', 'Touch input goes through CDP');

  for (const viewport of viewports) {
    test(`only a long press starts a touch drag (${viewport.name})`, async ({ page }, info) => {
      await openLayers(page, viewport);
      const cdp = await page.context().newCDPSession(page);
      const source = select(header(page, 2));
      const target = header(page, 3);
      const start = async () => {
        await source.scrollIntoViewIfNeeded();
        return cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [await point(source)],
        });
      };
      const move = async () =>
        cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [await point(target, 0.25)],
        });
      const end = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      try {
        await start();
        await move();
        await end();
        await expect(panel(page)).not.toHaveAttribute('data-dragging');
        await expect(rootOrder(page)).toHaveText(initial);

        await start();
        await expect(panel(page)).toHaveAttribute('data-dragging', 'true');
        await move();
        await expect(target).toHaveAttribute('data-drop', 'after');
        await page.screenshot({ path: info.outputPath(`layers-move-touch-${viewport.name}.png`) });
        await end();
        await expect(rootOrder(page)).toHaveText(reordered);
      } finally {
        await cdp.detach();
      }
    });
  }
});
