import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

async function renderProbe(page: Page) {
  return page.locator('.cr-surface-render').evaluate((canvas: HTMLCanvasElement) => {
    const root = canvas.closest('.surface-editor')!;
    const layout = (name: string) => root.querySelector<HTMLElement>(`.surface-editor-${name}`)!;
    const panel = layout('panel').getBoundingClientRect();
    const portrait = matchMedia('(max-width: 960px)').matches;
    const rail = layout('rail');
    const left = rail.hidden ? 0 : rail.offsetWidth + 24;
    const top = layout('bar').offsetHeight + layout('contextual').offsetHeight;
    const bottom = (portrait ? panel.height : 0) + layout('bottom').offsetHeight;
    const right = portrait ? 0 : panel.width;
    const { width, height } = canvas.getBoundingClientRect();
    const size = 48;
    const x = Math.round((((width + left - right) / width) * canvas.width) / 2) - size / 2;
    const y = Math.round((((height + top - bottom) / height) * canvas.height) / 2) - size / 2;
    const probe = new OffscreenCanvas(size, size).getContext('2d')!;
    probe.drawImage(canvas, x, y, size, size, 0, 0, size, size);
    const data = probe.getImageData(0, 0, size, size).data;
    let hash = 2166136261;
    for (const byte of data) hash = Math.imul(hash ^ byte, 16777619);
    return { hash, painted: data[3] === 255 };
  });
}

const sections = ['fill', 'pattern', 'outline'] as const;

for (const viewport of viewports) {
  test(`edits and persists layer styles (${viewport.name})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page, 'layer-style'));
    const controls = (name: string) => editor(page, `surface.editor.layers.${name}`);
    const details = page.getByRole('button', { name: 'Layer properties · Cleaning scope' });
    const capture = (state: string) =>
      page.screenshot({ path: info.outputPath(`layers-style-${state}-${viewport.name}.png`) });
    const captureSection = async (section: (typeof sections)[number]) => {
      await controls(`${section}.settings`).evaluate((button) =>
        button.closest('.surface-layer-style-section')!.scrollIntoView({ block: 'nearest' }),
      );
      await capture(section);
    };
    const openDetails = async () => {
      await editor(page, 'surface.editor.panel.layers').click();
      await details.click();
      await expect(controls('fill.settings')).toBeEnabled();
    };
    const openSections = async () => {
      for (const section of sections) await controls(`${section}.settings`).click();
      await expect(controls('outline.stroke')).toBeVisible();
      // Let the portrait panel resize and the new camera fit render before comparing pixels.
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    };
    const expectRenderChange = async (edit: () => Promise<unknown>) => {
      const before = (await renderProbe(page)).hash;
      await edit();
      await expect.poll(async () => (await renderProbe(page)).hash).not.toBe(before);
      return before;
    };
    const setRange = async (name: string, value: string) => {
      const slider = controls(name);
      await expectRenderChange(() => slider.fill(value));
      await expect(slider).toHaveValue(value);
      await expect(slider).toBeEnabled();
    };
    const toggle = async (name: string, visible: boolean) => {
      const button = controls(`${name}.visibility`);
      await expect(button).toHaveAttribute('aria-pressed', String(!visible));
      await expectRenderChange(() => button.click());
      await expect(button).toHaveAttribute('aria-pressed', String(visible));
    };

    await openDetails();
    await expect(page.locator('.surface-layer-detail dd')).toHaveText(['24.5%', /1.96\s*m²/]);
    await capture('collapsed');
    await openSections();
    await expect.poll(async () => (await renderProbe(page)).painted).toBe(true);
    await toggle('fill', false);
    await toggle('fill', true);
    await setRange('fill.opacity', '36');
    await captureSection('fill');
    await toggle('pattern', true);
    await expectRenderChange(() => controls('pattern.type').selectOption('grid'));
    await setRange('pattern.spacing', '19');
    await setRange('pattern.stroke', '4');
    await setRange('pattern.opacity', '65');
    await captureSection('pattern');
    await toggle('outline', true);
    await setRange('outline.opacity', '79');
    const beforeOutlineStroke = (await renderProbe(page)).hash;
    await setRange('outline.stroke', '7');
    const afterOutlineStroke = (await renderProbe(page)).hash;

    await captureSection('outline');
    expect(
      (await new AxeBuilder({ page }).include('.surface-editor').analyze()).violations,
    ).toEqual([]);

    await page.reload();
    await openDetails();
    await openSections();
    for (const section of sections)
      await expect(controls(`${section}.visibility`)).toHaveAttribute('aria-pressed', 'true');
    for (const [name, value] of [
      ['fill.opacity', '36'],
      ['pattern.type', 'grid'],
      ['pattern.spacing', '19'],
      ['pattern.stroke', '4'],
      ['pattern.opacity', '65'],
      ['outline.opacity', '79'],
      ['outline.stroke', '7'],
    ] as const)
      await expect(controls(name)).toHaveValue(value);
    await expect.poll(async () => (await renderProbe(page)).hash).toBe(afterOutlineStroke);
    await editor(page, 'surface.draw.history.undo').click();
    await expect(controls('outline.stroke')).toHaveValue('2');
    await expect.poll(async () => (await renderProbe(page)).hash).toBe(beforeOutlineStroke);
  });
}
