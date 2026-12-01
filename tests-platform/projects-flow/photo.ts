import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  addLayer,
  backToSurface,
  drawingControl,
  openDetails,
  openEditor,
} from '../drawing-controls';
import { editor } from '../surface-editor-fixture';
import { attach, chooseAlignment } from '../originals';
import { required, review } from './flow';
import type { ProjectsFlow } from './flow';

export async function alignDetail(page: Page, name: string) {
  await chooseAlignment(page, name);
  await expect(review(page, 'review.align')).toHaveAttribute('aria-pressed', 'true');
  await expect(review(page, 'review.auto')).toBeEnabled();
  await review(page, 'review.manualPairs').check();
  await expect(page.locator('.surface-canvas img')).toHaveCount(2);
  await expect(page.locator('.surface-guides circle')).toHaveCount(4);
  await review(page, 'review.pairOne.end.x').fill('40');
  await review(page, 'review.offsetX').fill('10');
  await review(page, 'review.usable').fill('49');
  await review(page, 'review.apply').click();
  await expect(page.getByText('Saved to this surface.', { exact: true })).toBeVisible();
}

export async function reviewPhotos(flow: ProjectsFlow, info: TestInfo) {
  const { page } = flow;
  const png = required(flow.png, 'png');
  const mode = (key: string) => editor(page, `surface.editor.mode.${key}`);
  const control = (key: string) => editor(page, `surface.editor.${key}`);
  await openEditor(page);
  await mode('crop').press('Enter');
  await control('crop.flip').press('Enter');
  await control('crop.apply').press('Enter');
  await expect(mode('measure')).toHaveAttribute('aria-pressed', 'true');
  await expect(control('measure.unit')).toHaveValue('in');
  await control('measure.width').fill('10');
  await control('measure.width').press('Tab');
  await expect(drawingControl(page, 'history.undo')).toHaveAccessibleName(/Applied scale/);
  await control('measure.height').fill('12');
  await control('measure.height').press('Tab');
  await expect(drawingControl(page, 'history.undo')).toHaveAccessibleName(/Applied scale/);
  await backToSurface(page);
  await expect(page.getByText('Measurements are current.')).toBeVisible();

  await page
    .locator('.project-originals form')
    .getByRole('combobox', { name: 'Image role' })
    .selectOption('mapping');
  await attach(page, 'wall-detail.png', png);
  await alignDetail(page, 'wall-detail.png');
  await page.screenshot({ path: info.outputPath('detail-alignment.png') });
  await openEditor(page);
  await mode('image').click();
  await control('image.reference.more').press('Enter');
  await control('image.reference.view').press('Enter');
  await mode('brush').press('Enter');
  await addLayer(page, 'Detail marks');
  await expect(page.locator('.cr-surface-input')).toHaveClass(/cr-surface-input-brush/);
  await openDetails(page);
  await drawingControl(page, 'brush.dot').press('Enter');
  await expect(drawingControl(page, 'history.undo')).toHaveAccessibleName(
    /Brush stroke · Detail marks/,
  );
  await backToSurface(page);
}
