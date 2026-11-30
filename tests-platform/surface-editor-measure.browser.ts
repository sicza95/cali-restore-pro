import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const measureControl = (page: Page, key: string) => editor(page, `surface.editor.measure.${key}`);

/** A point on the photo: it is fitted in the middle of the canvas below the top bar. */
async function photoBox(page: Page) {
  const box = (await page.locator('.cr-surface-input').boundingBox())!;
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 };
}

const saved = (page: Page) =>
  expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
    'data-state',
    /saving|draft/,
  );

for (const viewport of viewports) {
  test(`Measure draws, applies, removes and undoes scale lines (${viewport.name})`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page));
    await editor(page, 'surface.editor.mode.measure').click();
    const width = measureControl(page, 'width');
    const height = measureControl(page, 'height');
    const undo = editor(page, 'surface.draw.history.undo');
    // The fixture is calibrated by typed sizes: 4 m by 2 m.
    await expect(width).toHaveValue('4');
    await expect(height).toHaveValue('2');
    await expect(width).toBeEnabled();

    // A drag on the photo draws a line that snaps horizontal and asks for its length.
    const { cx, cy } = await photoBox(page);
    await page.mouse.move(cx - 120, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 120, cy + 14, { steps: 10 });
    await page.mouse.up();
    const length = measureControl(page, 'length.x');
    await expect(length).toBeFocused();
    await expect(page.locator('.surface-editor-bar .cr-save')).toHaveAttribute(
      'data-state',
      'draft',
    );
    await length.fill('3');
    await length.press('Enter');
    await saved(page);
    await expect(undo).toHaveAccessibleName(/Applied scale/);
    await expect(width).toBeDisabled();
    await expect(height).toHaveValue('2');
    await expect(length).toHaveValue('3');
    await page.screenshot({ path: info.outputPath(`measure-line-${viewport.name}.png`) });

    // The selected line moves with the arrow keys and is removed with Delete.
    await page.mouse.click(cx, cy);
    await expect(measureControl(page, 'remove')).toBeVisible();
    const canvas = page.locator('.cr-surface-input');
    await canvas.focus();
    await page.keyboard.press('Shift+ArrowDown');
    await saved(page);
    await page.keyboard.press('Delete');
    await expect(length).toBeHidden();
    await expect(width).toBeEnabled();

    // Undo brings the line back with its length.
    await undo.click();
    await expect(length).toHaveValue('3');
    await expect(width).toBeDisabled();

    // The keyboard path adds a vertical line, and a unit change converts every length.
    await measureControl(page, 'add.y').click();
    const vertical = measureControl(page, 'length.y');
    await expect(vertical).toBeFocused();
    await vertical.fill('1.5');
    await vertical.press('Enter');
    await saved(page);
    await expect(height).toBeDisabled();
    await measureControl(page, 'unit').selectOption('cm');
    await expect(length).toHaveValue('300');
    await expect(vertical).toHaveValue('150');
    await page.screenshot({ path: info.outputPath(`measure-both-${viewport.name}.png`) });

    // A surface override of the measurement system offers imperial units and converts.
    await measureControl(page, 'system').selectOption('imperial');
    await expect(measureControl(page, 'unit')).toHaveValue('in');
    await expect.poll(async () => Number(await length.inputValue())).toBeCloseTo(118.11, 1);

    const results = await new AxeBuilder({ page }).include('.surface-editor').analyze();
    expect(results.violations).toEqual([]);
    await page.reload();
    await expect(measureControl(page, 'unit')).toBeHidden();
    await editor(page, 'surface.editor.mode.measure').click();
    await expect(measureControl(page, 'unit')).toHaveValue('in');
    await expect(measureControl(page, 'system')).toHaveValue('imperial');
  });
}
