import { expect, test, type Page } from '@playwright/test';
import { drawingControls } from '../src/ui/editor/drawing-review/registry';
import { surfaceEditorControls } from '../src/ui/editor/surface-editor/registry';
import {
  addLayer,
  drawingControl,
  manualHistory,
  openDetails,
  openEditor,
  openPanel,
} from './drawing-controls';
import { orientedJpeg } from './fixtures/images';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

// Tab through each real editor state. Native modal focus and the drawer trap are in effect.
async function tabStops(page: Page, seen: Set<string>) {
  const count = await page.locator('a[href], button, input, select, summary, [tabindex]').count();
  const visited = new Set<number>();
  for (let i = 0; i <= count; i++) {
    await page.keyboard.press('Tab');
    const active = await page.evaluate(() => {
      const nodes = [
        ...document.querySelectorAll('a[href], button, input, select, summary, [tabindex]'),
      ];
      const element = document.activeElement;
      return {
        index: element ? nodes.indexOf(element) : -1,
        id: element?.getAttribute('data-control-id'),
      };
    });
    if (active.id) seen.add(active.id);
    if (visited.has(active.index)) break;
    visited.add(active.index);
  }
}

test.use({ actionTimeout: 10_000 });
// Firefox and WebKit skip some controls in sequential Tab order by platform convention, so the
// Tab walk that proves reachability runs in Chromium.
test.skip(({ browserName }) => browserName !== 'chromium', 'Tab order differs by engine');

test('the dedicated editor registers its keyboard-reachable controls', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(viewports[0]);
  await signedIn(page);
  const path = await editorPath(page, 'empty');
  const app = (key: string) => editor(page, `surface.editor.${key}`);
  const draw = (key: string) => drawingControl(page, key);
  const seen = new Set<string>();
  const record = () => tabStops(page, seen);
  // Controls ignore input while a save runs, so every activation waits for the save state first.
  const settled = () =>
    expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
      'data-state',
      'saving',
      { timeout: 30_000 },
    );
  const activate = async (key: string) => {
    if (await page.locator('.surface-editor-bar .cr-save').count()) await settled();
    await app(key).press('Enter');
  };
  await page.goto(path.replace(/\/edit$/, ''));
  await expect(app('open')).toBeVisible();
  await record();
  await openEditor(page);
  await activate('drawer.menu');
  await record();
  await page.keyboard.press('Escape');
  await activate('panel.layers');
  await expect(app('image.upload')).toBeVisible();
  await record();

  async function file(key: string, name: string) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), activate(key)]);
    await chooser.setFiles({ name, mimeType: 'image/jpeg', buffer: orientedJpeg });
  }
  await file('image.upload', 'wall.jpg');
  await expect(app('crop.flip')).toBeVisible();
  await activate('crop.handles');
  await record();
  await activate('crop.hide');
  await record();
  await activate('crop.show');
  await activate('crop.turn');
  await activate('mode.image');
  await expect(app('crop.leave.stay')).toBeVisible();
  await expect(app('crop.leave.apply')).toBeEnabled();
  await record();
  await activate('crop.leave.discard');

  await file('image.reference.upload', 'detail.jpg');
  await expect(app('image.reference.more')).toBeVisible();
  await activate('image.reference.more');
  await record();
  await activate('image.delete');
  await expect(app('image.confirm')).toBeEnabled();
  await record();
  await activate('image.cancel');
  await activate('view.settings');
  await record();
  await activate('view.settings');

  await activate('mode.measure');
  await record();
  await activate('measure.add.x');
  await expect(app('measure.length.x')).toBeFocused();
  await record();
  await app('measure.length.x').fill('12');
  await app('measure.length.x').press('Enter');
  await expect(draw('history.undo')).toHaveAccessibleName(/Applied scale/);
  await activate('measure.add.y');
  await expect(app('measure.length.y')).toBeFocused();
  await record();
  await app('measure.length.y').fill('8');
  await app('measure.length.y').press('Enter');
  await expect(draw('history.undo')).toHaveAccessibleName(/Applied scale/);
  // The first scale already set this label, so wait for the second one to save before undoing.
  await expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
    'data-state',
    /saving|draft/,
  );
  await draw('history.undo').press('Enter');
  await expect(draw('history.redo')).toBeEnabled();
  await record();

  await activate('mode.brush');
  await addLayer(page, 'First condition');
  await addLayer(page, 'Second condition');
  await addLayer(page, 'Folder', 'folder');
  await activate('layers.addOpen');
  await record();
  await activate('layers.addCancel');
  await page.getByRole('button', { name: 'Layer properties · Second condition' }).press('Enter');
  await openDetails(page);
  await draw('brush.dot').press('Enter');
  await expect(draw('history.undo')).toHaveAccessibleName(/Brush stroke/);
  for (const section of ['fill', 'pattern', 'outline'])
    await activate(`layers.${section}.settings`);
  await activate('brush.settings');
  await draw('brush.stabilize').press('Space');
  await record();
  await activate('brush.settings');

  const move = page.getByRole('button', { name: 'Move · Second condition' });
  await move.press('ArrowDown');
  for (const key of ['moveUp', 'moveDown', 'moveInto']) {
    await expect(app(`layers.${key}`)).toBeFocused();
    seen.add(`surface.editor.layers.${key}`);
    if (key !== 'moveInto') await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('Enter');
  await expect(move).toBeVisible();
  // The menu offers Move out only once the move into the folder is saved.
  await expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
    'data-state',
    /saving|draft/,
  );
  await move.press('ArrowUp');
  await expect(app('layers.moveOut')).toBeFocused();
  seen.add('surface.editor.layers.moveOut');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Layer properties · Folder' }).press('Enter');
  await record();
  // Collapse and expand the folder, letting each toggle save before the next.
  for (let toggle = 0; toggle < 2; toggle++) {
    await draw('layer.expand').press('Enter');
    await expect(page.locator('.surface-editor-bar .cr-save')).not.toHaveAttribute(
      'data-state',
      /saving|draft/,
    );
  }
  await page.getByRole('button', { name: 'Layer properties · Second condition' }).press('Enter');

  await activate('mode.pen');
  await activate('pen.tool.line');
  await record();
  await activate('pen.tool.pen');
  await activate('draw.numeric');
  for (const [x, y] of [
    [45, 50],
    [60, 50],
    [60, 65],
    [45, 65],
  ]) {
    await draw('place.x').fill(String(x));
    await draw('place.y').fill(String(y));
    await draw('point.add').press('Enter');
  }
  await draw('point.curve').press('Space');
  await record();
  await activate('pen.path.close');
  await activate('mode.brush');
  await expect(app('pen.leave.stay')).toBeVisible();
  await record();
  await activate('pen.leave.apply');
  await expect(app('mode.brush')).toHaveAttribute('aria-pressed', 'true');
  await manualHistory(page);
  await openDetails(page);
  await draw('brush.dot').press('Enter');
  await expect(app('brush.apply')).toBeEnabled();
  await record();

  await activate('mode.pen');
  await activate('draw.numeric');
  await draw('point.mark').selectOption({ label: '2 · Path' });
  await expect(draw('resolve.commit')).toBeEnabled();
  await record();
  await draw('resolve.cancel').press('Enter');
  await openPanel(page, 'layers');
  await draw('history.discard').press('Enter');
  await activate('panel.history');
  await activate('history.create');
  await app('history.name').fill('Survey');
  await record();
  await activate('history.confirm');
  await activate('history.more');
  await record();
  await activate('history.preview');
  await expect(app('history.compare')).toBeFocused();
  seen.add('surface.editor.history.compare');
  await app('history.compare').selectOption('current');
  await record();
  await activate('history.close');

  const registered = [...drawingControls, ...surfaceEditorControls].map(({ id }) => id);
  // Import cancellation is exercised separately while an original is staging.
  expect(
    registered.filter((id) => !seen.has(id) && id !== 'surface.editor.image.import.cancel'),
  ).toEqual([]);
  expect(
    [...seen].filter((id) => /^surface\.(draw|editor)\./.test(id) && !registered.includes(id)),
  ).toEqual([]);
});
