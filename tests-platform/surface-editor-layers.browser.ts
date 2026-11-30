import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const editorOnly = ['addCancel', 'addName', 'addOpen', 'clear', 'purpose', 'workPhase'];
const control = (root: Page | Locator, name: string) =>
  root.locator(
    `[data-control-id="${editorOnly.includes(name) ? `surface.editor.layers.${name}` : `surface.draw.layer.${name}`}"]`,
  );
const row = (page: Page, name: string) =>
  page.locator('.surface-layer').filter({ has: page.getByRole('button', { name, exact: true }) });

for (const viewport of viewports) {
  test(`edits surface layers and applies the master mask (${viewport.name})`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page, 'layers'));
    await editor(page, 'surface.editor.panel.layers').click();
    const screenshot = (state: string) =>
      page.screenshot({ path: info.outputPath(`layers-${state}-${viewport.name}.png`) });
    const undo = editor(page, 'surface.draw.history.undo');
    const cleaning = row(page, 'Cleaning scope');
    const master = row(page, 'Assessed extent');
    await expect(control(cleaning, 'select')).toBeEnabled();
    await screenshot('closed');

    await control(cleaning, 'properties').click();
    await expect(cleaning.locator('dd')).toHaveText(['100%', /4\s*m²/]);
    await screenshot('details');
    const results = await new AxeBuilder({ page }).include('.surface-editor').analyze();
    expect(results.violations).toEqual([]);

    await control(master, 'properties').click();
    await expect(master.locator('dd')).toHaveText(['50%', /4\s*m²/]);
    await expect(master.locator('.surface-layer-detail button')).toHaveCount(2);
    await expect(control(master, 'locked')).toBeEnabled();
    await expect(control(master, 'clear')).toBeEnabled();
    await screenshot('master');
    await control(master, 'locked').click();
    await expect(control(master, 'locked')).toHaveAttribute('aria-pressed', 'true');
    await expect(control(master, 'clear')).toBeDisabled();
    await control(master, 'locked').click();
    await control(master, 'visibility').click();
    await expect(control(master, 'visibility')).toHaveAttribute('aria-pressed', 'false');
    await control(cleaning, 'properties').click();
    await expect(cleaning.locator('dd')).toHaveText(['75%', /6\s*m²/]);
    await undo.click();
    await expect(cleaning.locator('dd')).toHaveText(['100%', /4\s*m²/]);

    await control(page, 'addOpen').click();
    await expect(control(page, 'purpose')).toHaveValue('treatment');
    await expect(control(page, 'workPhase')).toHaveValue('');
    await control(page, 'addName').fill('Consolidation');
    await screenshot('add');
    await control(page, 'add').click();
    await expect(control(row(page, 'Consolidation'), 'select')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await control(page, 'addOpen').click();
    await control(page, 'workPhase').selectOption({ label: 'Consolidation' });
    await expect(control(page, 'addName')).toHaveCount(0);
    await control(page, 'add').click();
    const matching = row(page, 'Consolidation');
    await expect(matching).toHaveCount(2);

    await control(matching.first(), 'properties').click();
    await control(matching.first(), 'name').fill('East consolidation');
    await control(matching.first(), 'rename').click();
    const renamed = row(page, 'East consolidation');
    await expect(renamed).toHaveCount(1);
    await control(renamed, 'color').fill('#306080');
    await expect(renamed.locator('.surface-layer-color')).toHaveText('#306080');
    await control(renamed, 'opacity').fill('35');
    await expect(renamed.locator('.surface-layer-opacity')).toHaveText('35%');
    await control(renamed, 'locked').click();
    await expect(control(renamed, 'locked')).toHaveAttribute('aria-pressed', 'true');
    await control(renamed, 'visibility').click();
    await expect(control(renamed, 'visibility')).toHaveAttribute('aria-pressed', 'false');

    const order = () => control(page, 'select').allTextContents();
    const previous = await order();
    await control(renamed, 'down').click();
    await expect.poll(order).toEqual([previous[1], previous[0], ...previous.slice(2)]);
    await control(renamed, 'up').click();
    await expect.poll(order).toEqual(previous);

    await control(page, 'addOpen').click();
    await control(page, 'kind').selectOption('folder');
    await expect(control(page, 'purpose')).toHaveCount(0);
    await control(page, 'addName').fill('North wall details');
    await control(page, 'add').click();
    await expect(control(row(page, 'North wall details'), 'select')).toBeEnabled();

    await control(cleaning, 'properties').click();
    await control(cleaning, 'clear').click();
    await expect(cleaning.locator('dd')).toHaveText(['0%', /0\s*m²/]);
    await undo.click();
    await expect(cleaning.locator('dd')).toHaveText(['100%', /4\s*m²/]);
    await control(cleaning, 'remove').click();
    await expect(cleaning).toHaveCount(0);
    await undo.click();
    await expect(control(cleaning, 'select')).toBeEnabled();

    await control(master, 'properties').click();
    await control(master, 'clear').click();
    await expect(master.locator('dd')).toHaveText(['0%', /0\s*m²/]);
    await undo.click();
    await expect(master.locator('dd')).toHaveText(['50%', /4\s*m²/]);
    await page.reload();
    await editor(page, 'surface.editor.panel.layers').click();
    await expect(control(renamed, 'visibility')).toHaveAttribute('aria-pressed', 'false');
    await control(renamed, 'properties').click();
    await expect(control(renamed, 'locked')).toHaveAttribute('aria-pressed', 'true');
    await expect(control(renamed, 'color')).toHaveValue('#306080');
    await expect(control(renamed, 'opacity')).toHaveValue('35');
  });
}
