import { expect, type Page } from '@playwright/test';
import { editor } from './surface-editor-fixture';

export const drawingControl = (page: Page, key: string) => editor(page, `surface.draw.${key}`);
export const selectedLayer = (page: Page) =>
  drawingControl(page, 'layer.select').and(page.locator('[aria-pressed="true"]'));

export async function openPanel(page: Page, panel: 'layers' | 'history') {
  const button = editor(page, `surface.editor.panel.${panel}`);
  if ((await button.getAttribute('aria-pressed')) === 'false') await button.click();
}

export async function openEditor(page: Page) {
  await editor(page, 'surface.editor.open').click();
  await expect(page).toHaveURL(/\/edit$/);
  await openPanel(page, 'layers');
}

export async function backToSurface(page: Page) {
  await editor(page, 'surface.editor.drawer.menu').click();
  await editor(page, 'surface.editor.drawer.back').click();
  await expect(editor(page, 'surface.editor.open')).toBeVisible();
}

export async function openDetails(page: Page) {
  const numeric = editor(page, 'surface.editor.draw.numeric');
  if (!(await numeric.evaluate((node) => (node.parentElement as HTMLDetailsElement).open)))
    await numeric.click();
  await expect(drawingControl(page, 'brush.dot')).toBeVisible();
}

export async function addLayer(
  page: Page,
  name: string,
  kind: 'treatment' | 'condition' | 'folder' = 'condition',
) {
  // The numeric entry popover overlaps the panel's top edge; close it first, as a user would.
  const numeric = editor(page, 'surface.editor.draw.numeric');
  if (
    (await numeric.count()) &&
    (await numeric.evaluate((node) => (node.parentElement as HTMLDetailsElement).open))
  )
    await numeric.click();
  await openPanel(page, 'layers');
  await editor(page, 'surface.editor.layers.addOpen').click();
  if (kind === 'folder') await drawingControl(page, 'layer.kind').selectOption('folder');
  else await editor(page, 'surface.editor.layers.purpose').selectOption(kind);
  await editor(page, 'surface.editor.layers.addName').fill(name);
  await drawingControl(page, 'layer.add').click();
  await expect(selectedLayer(page)).toContainText(name);
}

export async function manualHistory(page: Page) {
  await openPanel(page, 'history');
  await drawingControl(page, 'history.mode').selectOption('manual');
  await expect(drawingControl(page, 'history.mode')).toHaveValue('manual');
  await openPanel(page, 'layers');
}
