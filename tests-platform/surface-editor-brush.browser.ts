import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const brushControl = (page: Page, key: string) => editor(page, `surface.editor.brush.${key}`);

async function stroke(page: Page, offset: number) {
  const box = (await page.locator('.cr-surface-input').boundingBox())!;
  const x = box.x + box.width / 2 - 80;
  const y = box.y + box.height / 2 + offset;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) await page.mouse.move(x + step * 16, y + step);
  await page.mouse.up();
}

/** A tap with several fingers through CDP, so the canvas sees touch pointers. */
async function tap(page: Page, fingers: number) {
  const box = (await page.locator('.cr-surface-input').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touchPoints = Array.from({ length: fingers }, (_, i) => ({
    x: box.x + box.width / 2 + i * 60,
    y: box.y + box.height / 2,
    id: i + 1,
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test.use({ hasTouch: true });
test.skip(({ browserName }) => browserName !== 'chromium', 'Touch input goes through CDP');

for (const viewport of viewports) {
  test(`Brush and Eraser keep their sizes and undo steps through the draft (${viewport.name})`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page));
    const brushTool = brushControl(page, 'tool.brush');
    const eraserTool = brushControl(page, 'tool.eraser');
    const size = brushControl(page, 'size.number');
    await expect(brushTool).toHaveAttribute('aria-pressed', 'true');
    // The rail sits at the left edge and the photo is fitted beside it.
    const rail = (await page.locator('.brush-rail').boundingBox())!;
    expect(rail.x).toBeLessThan(24);

    // Each tool keeps its own size, and the keyboard switches tools.
    await size.fill('3.5');
    await size.press('Enter');
    await page.keyboard.press('Escape');
    await page.locator('.cr-surface-input').focus();
    await page.keyboard.press('e');
    await expect(eraserTool).toHaveAttribute('aria-pressed', 'true');
    await expect(size).toHaveValue('4');
    await brushControl(page, 'size.slider').press('ArrowRight');
    await expect(size).toHaveValue('4.1');
    await brushTool.click();
    await expect(size).toHaveValue('3.5');

    // Options sit behind the settings button.
    await brushControl(page, 'settings').click();
    await expect(editor(page, 'surface.draw.brush.finger')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`brush-settings-${viewport.name}.png`) });
    const results = await new AxeBuilder({ page }).include('.surface-editor').analyze();
    expect(results.violations).toEqual([]);
    await brushControl(page, 'settings').click();

    // Manual commit: strokes wait in the draft with Apply and Discard in the brush bar.
    await editor(page, 'surface.editor.panel.history').click();
    await editor(page, 'surface.draw.history.mode').selectOption('manual');
    await editor(page, 'surface.editor.panel.history').click();
    const undo = editor(page, 'surface.draw.history.undo');
    const save = page.locator('.surface-editor-bar .cr-save');
    // A stroke is dropped while the previous one is still being saved, so wait for the draft.
    await stroke(page, -30);
    await expect(save).toHaveAttribute('data-state', 'draft');
    await expect(undo).toHaveAccessibleName(/Undo · Brush stroke/);
    await page.keyboard.press('e');
    await stroke(page, 10);
    await expect(brushControl(page, 'apply')).toBeVisible();
    await expect(undo).toHaveAccessibleName(/Undo · Erase/);
    await page.screenshot({ path: info.outputPath(`brush-draft-${viewport.name}.png`) });

    // Ctrl+Z and a two-finger double tap step back through the draft; three fingers redo.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(undo).toHaveAccessibleName(/Undo · Brush stroke/);
    await tap(page, 2);
    await tap(page, 2);
    await expect(brushControl(page, 'apply')).toBeHidden();
    // Taps in quick succession after an undo each step; wait for that window to close.
    await page.waitForTimeout(800);
    await tap(page, 3);
    await tap(page, 3);
    await expect(undo).toHaveAccessibleName(/Undo · Brush stroke/);

    // One finger pans instead of drawing while finger drawing is off.
    const box = (await page.locator('.cr-surface-input').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const at = (dx: number) => [{ x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let dx = 10; dx <= 80; dx += 10)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dx) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await expect(undo).toHaveAccessibleName(/Undo · Brush stroke/);

    await brushControl(page, 'apply').click();
    await expect(brushControl(page, 'apply')).toBeHidden();
    await expect(undo).toBeEnabled();
    await expect(undo).not.toHaveAccessibleName(/Erase/);
  });
}
