import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  backToSurface,
  drawingControl,
  manualHistory,
  openDetails,
  openEditor,
  openPanel,
} from '../drawing-controls';
import { dng } from '../fixtures/images';
import { editor } from '../surface-editor-fixture';
import { attachInput, controls, required } from './flow';
import type { ProjectsFlow } from './flow';

const layer = (page: Page, name: string) =>
  drawingControl(page, 'layer.select').filter({ hasText: name });

export async function draftAndAttachReference(flow: ProjectsFlow, info: TestInfo) {
  const { page } = flow;
  await openEditor(page);
  await manualHistory(page);
  const dot = drawingControl(page, 'brush.dot');
  const damage = layer(page, 'Damage layer');
  const phase = layer(page, 'Independent phase');
  await damage.click();
  await openDetails(page);
  await dot.click();
  await expect(damage).toContainText('Pending marks 1');
  await drawingControl(page, 'history.undo').click();
  await expect(damage).toContainText('Undone draft marks 1');
  await phase.click();
  await dot.click();
  await expect(phase).toContainText('Pending marks 1');
  await backToSurface(page);
  await attachInput(page).setInputFiles({
    name: 'plaster-detail.dng',
    mimeType: 'image/x-adobe-dng',
    buffer: dng,
  });
  await page
    .locator('.project-originals form')
    .getByRole('combobox', { name: 'Image role' })
    .selectOption('reference');
  await controls(page, 'originals.attach').click();
  await expect(page.locator('.project-originals').getByText('plaster-detail.dng')).toBeVisible();

  await openEditor(page);
  await expect(damage).toContainText('Undone draft marks 1');
  await expect(phase).toContainText('Pending marks 1');
  await expect(page.locator('.surface-recovery')).toHaveCount(0);
  await backToSurface(page);
  await page.screenshot({ path: info.outputPath('projects-landscape.png'), fullPage: true });
}

export async function reopenSurface(flow: ProjectsFlow, info: TestInfo) {
  const { page } = flow;
  await page.goto(required(flow.surfacePath, 'surfacePath'));
  await expect(page.locator('.project-originals').getByText('plaster-detail.dng')).toBeVisible();
  await expect(page.getByText('Measurements are current.')).toBeVisible();
  await openEditor(page);
  await openPanel(page, 'history');
  await expect(drawingControl(page, 'history.mode')).toHaveValue('manual');
  await expect(editor(page, 'surface.editor.history.preview')).toContainText('Before cleaning');
  await editor(page, 'surface.editor.history.more').click();
  await expect(editor(page, 'surface.editor.history.restore')).toBeDisabled();

  await openPanel(page, 'layers');
  const damage = layer(page, 'Damage layer');
  const phase = layer(page, 'Independent phase');
  await expect(damage).toContainText('Undone draft marks 1');
  await expect(phase).toContainText('Pending marks 1');
  await damage.click();
  await drawingControl(page, 'history.redo').click();
  await expect(damage).toContainText('Pending marks 1');
  await drawingControl(page, 'history.discard').click();
  await expect(damage).not.toContainText('Pending marks');
  await phase.click();
  await drawingControl(page, 'history.discard').click();
  await expect(phase).not.toContainText('Pending marks');

  await editor(page, 'surface.editor.mode.crop').click();
  await expect(editor(page, 'surface.editor.crop.flip')).toHaveAttribute('aria-pressed', 'true');
  await editor(page, 'surface.editor.crop.turn').click();
  await editor(page, 'surface.editor.crop.apply').click();
  await expect(drawingControl(page, 'history.undo')).toHaveAccessibleName(/Applied frame/);
  await page.screenshot({ path: info.outputPath('surface-reopened.png') });
  await backToSurface(page);
  await expect(page.getByText('The preparation changed. Check the calibration.')).toBeVisible();
}
