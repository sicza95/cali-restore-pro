import { expect, test } from '@playwright/test';
import { drawingControl, openDetails, openPanel } from './drawing-controls';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

test('legacy preparation, calibration and layer identities survive an editor save and reopen', async ({
  page,
}) => {
  await page.setViewportSize(viewports[0]);
  await signedIn(page);
  const path = await editorPath(page, 'legacy');
  await page.goto(path);
  const control = (key: string) => editor(page, `surface.editor.${key}`);
  const undo = drawingControl(page, 'history.undo');
  const redo = drawingControl(page, 'history.redo');
  await openPanel(page, 'layers');
  const layer = drawingControl(page, 'layer.select').filter({ hasText: 'Pigment loss' });
  const oldId = await layer.evaluate((button) => button.closest('li')!.dataset.layerId);
  await layer.click();
  await openDetails(page);
  await drawingControl(page, 'brush.dot').click();
  await expect(undo).toHaveAccessibleName(/Brush stroke · Pigment loss/);
  // Crop edits wait for the previous save, so let each step finish first.
  const settled = () =>
    expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
      'data-state',
      /saving|draft/,
    );
  await settled();
  await control('mode.crop').click();
  await control('crop.flip').click();
  await control('crop.apply').click();
  // Applying a frame re-prepares the photo, which takes several seconds on slow runners.
  await expect(undo).toHaveAccessibleName(/Applied frame/, { timeout: 30_000 });
  await undo.click();
  await expect(undo).toHaveAccessibleName(/Brush stroke · Pigment loss/);
  await expect(redo).toHaveAccessibleName(/Applied frame/);
  await settled();

  await page.reload();
  await control('mode.measure').click();
  await expect(control('measure.width')).toHaveValue('4');
  await expect(control('measure.height')).toHaveValue('2');
  await expect(control('measure.unit')).toHaveValue('m');
  await openPanel(page, 'layers');
  await expect(layer.locator('..').locator('..')).toHaveAttribute('data-layer-id', oldId!);
  await expect(redo).toHaveAccessibleName(/Applied frame/);
  await redo.click();
  await expect(undo).toHaveAccessibleName(/Applied frame/);
  await control('mode.crop').click();
  await expect(control('crop.flip')).toHaveAttribute('aria-pressed', 'true');
});
