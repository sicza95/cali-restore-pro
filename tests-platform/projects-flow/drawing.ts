import { expect } from '@playwright/test';
import type { TestInfo } from '@playwright/test';
import {
  addLayer,
  backToSurface,
  drawingControl,
  openDetails,
  openEditor,
  openPanel,
} from '../drawing-controls';
import { editor } from '../surface-editor-fixture';
import { attachInput, brickPng, controls, revisions } from './flow';
import type { ProjectsFlow } from './flow';

export async function attachAndDraw(flow: ProjectsFlow, info: TestInfo) {
  const { page } = flow;
  const attach = attachInput(page);
  const png = (flow.png = await brickPng(page));
  await attach.setInputFiles({
    name: 'damaged.png',
    mimeType: 'image/png',
    buffer: png.subarray(0, 24),
  });
  await controls(page, 'originals.attach').click();
  await expect(page.getByRole('alert')).toContainText('damaged or incomplete');
  await expect(page.locator('.project-originals li')).toHaveText('No originals on this surface.');
  await expect(attach).toHaveValue(/damaged\.png$/);
  await attach.setInputFiles({ name: 'wall.png', mimeType: 'image/png', buffer: png });
  await controls(page, 'originals.attach').click();
  await expect(page.locator('.project-originals').getByText('wall.png')).toBeVisible();
  const before = await revisions(page);
  expect(before[0]).toEqual([expect.objectContaining({ revision: expect.any(Number) })]);
  await openEditor(page);
  await addLayer(page, 'Damage layer');
  await openDetails(page);
  const dot = drawingControl(page, 'brush.dot');
  await dot.press('Enter');
  const undo = drawingControl(page, 'history.undo');
  await expect(undo).toHaveAccessibleName(/Brush stroke · Damage layer/);
  await undo.press('Enter');
  await expect(drawingControl(page, 'history.redo')).toBeEnabled();
  await drawingControl(page, 'history.redo').press('Enter');
  await expect(undo).toHaveAccessibleName(/Brush stroke · Damage layer/);

  await addLayer(page, 'Independent phase', 'treatment');
  await openDetails(page);
  await drawingControl(page, 'brush.dot').press('Enter');
  await expect(undo).toHaveAccessibleName(/Brush stroke · Independent phase/);
  expect(await revisions(page)).not.toEqual(before);
  await page.screenshot({ path: info.outputPath('editor-after-stroke.png') });

  await openPanel(page, 'history');
  const history = (key: string) => editor(page, `surface.editor.history.${key}`);
  await history('create').press('Enter');
  await history('name').fill('Before cleaning');
  await history('name').press('Enter');
  await expect(history('preview')).toContainText('Before cleaning');
  await backToSurface(page);
}
