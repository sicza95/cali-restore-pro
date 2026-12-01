import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { toolRailRegistry } from '../src/ui/controls/tool-rail/constants';

async function openStory(page: Page, id: string, globals = '') {
  await page.goto(`/iframe.html?id=${id}&viewMode=story${globals ? `&globals=${globals}` : ''}`);
  await expect(page.locator('.cr-root')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('#storybook-root .cr-root > *').first()).toBeVisible();
}

test('left tool rail supports explicit keyboard selection', async ({ page }) => {
  await openStory(page, toolRailRegistry[0].composition);
  const rail = page.getByRole('toolbar', { name: 'Drawing tools' });
  await expect(rail.getByRole('button')).toHaveCount(toolRailRegistry.length);
  for (const { id } of toolRailRegistry) {
    await expect(rail.locator(`button[data-control-id="${id}"]`)).toBeVisible();
  }
  const brush = rail.getByRole('button', { name: 'Brush', exact: true });
  const eraser = rail.getByRole('button', { name: 'Eraser', exact: true });
  await brush.focus();
  await brush.press('ArrowDown');
  await expect(eraser).toBeFocused();
  await expect(brush).toHaveAttribute('aria-pressed', 'true');
  await eraser.press('Space');
  await expect(eraser).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Active tool: eraser')).toBeVisible();
  await eraser.press('Home');
  await expect(rail.getByRole('button', { name: 'Select', exact: true })).toBeFocused();
});

test('tool rail renders a supplied tool list and explains an unavailable tool', async ({
  page,
}) => {
  await openStory(page, 'editor-tool-rail--custom-tools');
  const rail = page.getByRole('toolbar', { name: 'Sample tools' });
  await expect(rail.locator(':scope > *')).toHaveCount(4);
  await expect(rail.getByRole('button')).toHaveCount(4);
  const shape = rail.locator('button[data-control-id="story.tool.shape"]');
  await expect(shape).not.toHaveAttribute('aria-disabled');
  await shape.click();
  await expect(page.getByText('Active tool: shape')).toBeVisible();
  const nodes = rail.locator('button[data-control-id="story.tool.nodes"]');
  await expect(nodes).toHaveAccessibleName('Edit points');
  await expect(nodes).toHaveAttribute('aria-disabled', 'true');
  await expect(nodes).toHaveAccessibleDescription('This layer has no paths yet.');
  await expect(page.locator('[id="story.tool.nodes-reason"]')).toHaveText(
    'This layer has no paths yet.',
  );
  await nodes.click({ force: true });
  await expect(page.getByText('Active tool: shape')).toBeVisible();
  await shape.press('ArrowDown');
  await expect(nodes).toBeFocused();
  await nodes.press('Space');
  await expect(nodes).toHaveAttribute('aria-pressed', 'false');
});

test('layer visibility and selection are separate from the active drawing mode', async ({
  page,
}) => {
  await openStory(page, 'editor-surface-editor--landscape-layers');
  const visibility = page.getByRole('button', { name: 'Mask visible · Cleaning', exact: true });
  const selected = page.getByRole('button', { name: 'Cleaning', exact: true });
  const mode = page.locator('[data-control-id="surface.editor.mode.brush"]');
  await selected.press('Enter');
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(visibility).toHaveAttribute('aria-pressed', 'true');
  await visibility.press('Space');
  await expect(visibility).toHaveAttribute('aria-pressed', 'false');
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(mode).toHaveAttribute('aria-pressed', 'true');
});

test('closing the Layers panel preserves selection and returns to a clear canvas', async ({
  page,
}) => {
  await openStory(page, 'editor-surface-editor--landscape-layers');
  const toggle = page.locator('[data-control-id="surface.editor.panel.layers"]');
  const panel = page.getByRole('complementary', { name: 'Layers' });
  await page.getByRole('button', { name: 'Cleaning', exact: true }).press('Enter');
  await toggle.press('Enter');
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.press('Enter');
  await expect(panel).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cleaning', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('calibration retains invalid input, traps focus and restores the opening control', async ({
  page,
}) => {
  await openStory(page, 'patterns-calibration-form--editable');
  const opener = page.getByRole('button', { name: 'Open calibration', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Calibration & units' });
  await expect(dialog).toBeVisible();
  await opener.focus();
  await expect(opener).not.toBeFocused();
  await dialog.getByRole('textbox', { name: 'Width', exact: true }).fill('12..5');
  await dialog.getByRole('button', { name: 'Apply calibration', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Width', exact: true })).toHaveValue('12..5');
  await expect(dialog.getByRole('textbox', { name: 'Width', exact: true })).toBeFocused();
  await expect(dialog.getByText('Enter a positive length.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply calibration' }).click();
  await expect(page.getByRole('status')).toHaveText('300 × 200 cm applied to this example.');
});

for (const scenario of [
  { name: 'ipad-landscape-dark', width: 1194, height: 834, theme: 'dark' },
  { name: 'ipad-landscape-light', width: 1194, height: 834, theme: 'light' },
  { name: 'ipad-portrait-dark', width: 834, height: 1194, theme: 'dark' },
  { name: 'ipad-portrait-light', width: 834, height: 1194, theme: 'light' },
  { name: 'desktop-dark', width: 1440, height: 900, theme: 'dark' },
]) {
  test(`${scenario.name}: dedicated canvas layout, touch targets, font and accessibility`, async ({
    page,
  }, info) => {
    await page.setViewportSize(scenario);
    await openStory(page, 'editor-surface-editor--landscape-brush', `theme:${scenario.theme}`);
    const canvas = page.locator('.cr-surface-input');
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveJSProperty('width', scenario.width);
    expect(await page.evaluate(() => document.fonts.check('14px "DM Sans Variable"'))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(scenario.width);
    const rail = page.getByRole('toolbar', { name: 'Brush tools' });
    const [bounds, tools] = await Promise.all([canvas.boundingBox(), rail.boundingBox()]);
    expect(bounds?.height).toBe(scenario.height);
    expect(tools?.x).toBeLessThan(24);
    for (const button of await rail.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    const result = await new AxeBuilder({ page })
      .include('.surface-editor')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(result.violations).toEqual([]);
    await page.screenshot({ path: info.outputPath(`${scenario.name}.png`) });
  });
}

for (const theme of ['dark', 'light']) {
  test(`portrait Layers panel stays inside the viewport in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 834, height: 1194 });
    await openStory(page, 'editor-surface-editor--portrait-layers', `theme:${theme}`);
    const panel = page.getByRole('complementary', { name: 'Layers' });
    await expect(panel).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole('button', { name: 'Cleaning', exact: true })).toBeInViewport();
  });
}

test('opaque preference removes blur without moving the editor panels', async ({ page }) => {
  await openStory(page, 'editor-surface-editor--landscape-layers');
  const panel = page.getByRole('complementary', { name: 'Layers' });
  const before = await panel.boundingBox();
  await openStory(page, 'editor-surface-editor--landscape-opaque', 'transparency:opaque');
  await expect(panel).toHaveCSS('backdrop-filter', 'none');
  expect(await panel.boundingBox()).toEqual(before);
});

test('all component stories render without browser errors', async ({ page, request }) => {
  // Visits every story; alone it already takes about 90 s, so leave room for parallel workers.
  test.setTimeout(240_000);
  const response = await request.get('/index.json');
  const index = (await response.json()) as {
    entries: Record<string, { id: string; type: string }>;
  };
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const stories = Object.values(index.entries).filter((entry) => entry.type === 'story');
  expect(stories.length).toBeGreaterThan(20);
  for (const story of stories) {
    await openStory(page, story.id);
    await expect(page.locator('.sb-errordisplay')).not.toBeVisible();
  }
  expect(errors).toEqual([]);
});
