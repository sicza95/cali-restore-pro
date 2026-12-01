import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const history = (page: Page, key: string) => editor(page, `surface.editor.history.${key}`);

for (const viewport of viewports) {
  test(`surface checkpoints and transactions (${viewport.name})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page));
    const panel = editor(page, 'surface.editor.panel.history');
    const undo = editor(page, 'surface.draw.history.undo');
    const rows = page.locator('.history-transaction');
    const preview = (name: string) => history(page, 'preview').filter({ hasText: name });
    const actions = (name: string) =>
      history(page, 'more').and(page.getByRole('button', { name: `Checkpoint actions · ${name}` }));
    const shot = (state: string) =>
      page.screenshot({ path: info.outputPath(`history-${state}-${viewport.name}.png`) });

    const input = page.locator('.cr-surface-input');
    await expect(input).toHaveClass(/\bcr-surface-input-brush\b/);
    const canvas = (await input.boundingBox())!;
    const x = canvas.x + canvas.width / 2;
    const y = canvas.y + canvas.height / 2;
    await page.mouse.move(x - 65, y);
    await page.mouse.down();
    await page.mouse.move(x + 65, y + 15, { steps: 10 });
    await page.mouse.up();
    await expect(undo).toHaveAccessibleName(/Brush stroke/);

    await panel.click();
    await expect(rows.locator(':scope > span:not(.cr-icon)')).toHaveText(['Brush stroke']);
    await history(page, 'create').click();
    await history(page, 'name').fill('First pass');
    await history(page, 'confirm').click();
    await expect(preview('First pass')).toBeVisible();
    await expect
      .poll(() =>
        preview('First pass')
          .locator('canvas')
          .evaluate(
            (thumbnail: HTMLCanvasElement) =>
              thumbnail.getContext('2d')!.getImageData(48, 32, 1, 1).data[3],
          ),
      )
      .toBe(255);
    await panel.click();

    await editor(page, 'surface.editor.mode.crop').click();
    await editor(page, 'surface.editor.crop.flip').click();
    await editor(page, 'surface.editor.crop.apply').click();
    await expect(undo).toHaveAccessibleName(/Applied frame/);
    await editor(page, 'surface.editor.measure.add.x').click();
    const length = editor(page, 'surface.editor.measure.length.x');
    await length.fill('3');
    await length.press('Enter');
    await expect(undo).toHaveAccessibleName(/Applied scale/);

    await panel.click();
    await expect(rows.locator(':scope > span:not(.cr-icon)')).toHaveText([
      'Brush stroke',
      'Applied frame',
      'Set width scale line',
    ]);
    await expect(editor(page, 'surface.draw.history.mode')).toHaveValue('stroke');
    await expect(rows.locator('button, a, input')).toHaveCount(0);
    await history(page, 'checkpoints').click();
    await expect(preview('First pass')).toBeHidden();
    await expect(rows.first()).toBeVisible();
    await history(page, 'transactions').click();
    await expect(rows.first()).toBeHidden();
    await history(page, 'checkpoints').click();
    await expect(preview('First pass')).toBeVisible();
    await expect(rows.first()).toBeHidden();
    await history(page, 'transactions').click();

    await actions('First pass').click();
    await history(page, 'rename').click();
    await expect(history(page, 'name')).toHaveValue('First pass');
    await history(page, 'name').fill('Recorded condition');
    await history(page, 'confirm').click();
    await expect(preview('Recorded condition')).toBeVisible();
    await shot('list');
    expect(
      (await new AxeBuilder({ page }).include('.surface-editor').analyze()).violations,
    ).toEqual([]);

    await preview('Recorded condition').click();
    await expect(page.getByRole('dialog', { name: 'Checkpoint preview' })).toBeVisible();
    await history(page, 'compare').selectOption('current');
    await expect(page.locator('.history-dialog figcaption')).toHaveText([
      'Recorded condition',
      'Current assessment',
    ]);
    await expect(page.locator('.history-dialog .checkpoint-image img')).toHaveCount(2);
    await expect(editor(page, 'checkpoint.review.overlay')).toBeEnabled();
    await editor(page, 'checkpoint.review.zoom').press('ArrowRight');
    await editor(page, 'checkpoint.review.linked').uncheck();
    await editor(page, 'checkpoint.review.overlay').check();
    await history(page, 'unit').selectOption('ft');
    await expect(page.locator('.history-dialog .review-facts')).toContainText('ft²');
    await expect(page.getByText('Crop or preparation differs.')).toBeVisible();
    await expect(page.getByText('Calibration differs.')).toBeVisible();
    await shot('compare');
    await history(page, 'close').click();
    await expect(preview('Recorded condition')).toBeFocused();

    await actions('Recorded condition').click();
    await history(page, 'restore').click();
    await expect(page.getByRole('dialog', { name: 'Restore', exact: true })).toBeVisible();
    await shot('restore');
    await history(page, 'cancel').click();
    await expect(preview('Before restoration')).toHaveCount(0);
    await history(page, 'restore').click();
    await history(page, 'confirm').click();
    await expect(preview('Before restoration')).toBeVisible();
    await expect(rows.last()).toContainText('Checkpoint restore');
    await expect(length).toBeHidden();
    await expect(undo).toHaveAccessibleName(/Checkpoint restore/);
    await undo.click();
    const redo = editor(page, 'surface.draw.history.redo');
    await expect(redo).toHaveAccessibleName(/Checkpoint restore/);
    await redo.click();
    await expect(undo).toHaveAccessibleName(/Checkpoint restore/);

    await actions('Recorded condition').click();
    await history(page, 'delete').click();
    await history(page, 'confirm').click();
    await expect(preview('Recorded condition')).toHaveCount(0);
    await page.reload();
    await panel.click();
    await expect(preview('Before restoration')).toBeVisible();
    await expect(preview('Recorded condition')).toHaveCount(0);
    await expect(rows.last()).toContainText('Checkpoint restore');
  });
}
