import { expect, test, type Page } from '@playwright/test';
import { chooseLanguage } from './app-navigation';
import { openItem, openProjectReview } from './project-browser';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';
import { touchTarget } from './touch-target';
import {
  reviewRoutes,
  routeControl,
  sidebarReviewControl,
} from '../src/ui/reports/report-controls';

async function throttle(page: Page, browserName: string) {
  const rate = Number(process.env.ISSUE_170_CPU_THROTTLE);
  if (!rate || browserName !== 'chromium') return;
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate });
}

const projectPath = (surfacePath: string) => surfacePath.split('/surfaces/')[0]!;
const phase = (page: Page, key: string) => editor(page, 'estimate.phase.' + key);
const workPhase = 'Surface wash';

async function drawTreatment(page: Page, shared: boolean) {
  const app = (key: string) => editor(page, 'surface.editor.' + key);
  const saved = () =>
    expect(page.locator('.surface-editor-bar .cr-save')).toHaveAttribute(
      'data-state',
      /^(saved|synced|offline)$/,
      { timeout: 30_000 },
    );
  await app('panel.layers').click();
  await app('layers.addOpen').click();
  if (shared) await app('layers.workPhase').selectOption({ label: workPhase });
  else await app('layers.addName').fill(workPhase);
  await editor(page, 'surface.draw.layer.add').click();
  await expect(page.getByRole('button', { name: workPhase, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await saved();
  await app('panel.layers').click();
  await app('mode.pen').click();
  await app('pen.tool.rectangle').click();
  const target = page.locator('.cr-surface-input');
  await expect(target).toBeVisible();
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x - 70, y - 45);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 45, { steps: 8 });
  await page.mouse.up();
  await app('pen.apply').click();
  await expect(app('pen.apply')).toBeHidden();
  await saved();
}

for (const viewport of viewports) {
  test(`project reviews are first-class navigation (${viewport.name})`, async ({
    page,
    browserName,
  }, info) => {
    test.setTimeout(90_000);
    await throttle(page, browserName);
    await page.setViewportSize(viewport);
    await signedIn(page);
    const path = projectPath(await editorPath(page, 'empty'));
    await page.goto(path);
    const browser = page.locator('.browser-content');
    const sidebar = page.locator('.app-sidebar');
    const labels =
      viewport.name === 'portrait'
        ? ['Becslés', 'Jelentések', 'Exportálás']
        : ['Estimate', 'Reports', 'Outputs'];
    if (viewport.name === 'portrait') await chooseLanguage(page, 'hu');
    await expect(
      sidebar.getByRole('navigation', {
        name: viewport.name === 'portrait' ? 'Projekt oldalsávja' : 'Project sidebar',
      }),
    ).toBeVisible();
    for (const [index, section] of reviewRoutes.entries()) {
      for (const [scope, id] of [
        [browser, routeControl(section)],
        [sidebar, sidebarReviewControl(section)],
      ] as const) {
        const link = scope.locator(`[data-control-id="${id}"]`);
        await expect(link).toHaveAccessibleName(labels[index]!);
        const box = (await link.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(touchTarget);
        expect(box.height).toBeGreaterThanOrEqual(touchTarget);
        expect(box.y + box.height).toBeLessThan(viewport.height);
      }
    }
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', viewport.width);
    const estimate = browser.locator(`[data-control-id="${routeControl('estimates')}"]`);
    await estimate.focus();
    await expect(estimate).toBeFocused();
    await page.screenshot({ path: info.outputPath(`project-review-nav-${viewport.name}.png`) });
    await estimate.press('Enter');
    await expect(page).toHaveURL(path + '/estimates');
    await expect(editor(page, sidebarReviewControl('estimates'))).toHaveAttribute(
      'aria-current',
      'page',
    );
    for (const section of ['reports', 'outputs'] as const) {
      await editor(page, sidebarReviewControl(section)).click();
      await expect(page).toHaveURL(path + '/' + section);
      await expect(editor(page, routeControl(section))).toHaveAttribute('aria-current', 'page');
    }
  });

  test(`treatments drawn on two surfaces make one priced line (${viewport.name})`, async ({
    page,
    browserName,
  }, info) => {
    test.setTimeout(120_000);
    await throttle(page, browserName);
    await page.setViewportSize(viewport);
    await signedIn(page);
    const north = await editorPath(page, 'estimate');
    const path = projectPath(north);
    await page.goto(north);
    await drawTreatment(page, false);
    await page.goto(path);
    await openItem(page, 'Wall');
    await openItem(page, 'South face');
    await editor(page, 'surface.editor.open').click();
    await drawTreatment(page, true);

    await page.goto(path);
    await openProjectReview(page, 'estimates');
    await editor(page, 'estimate.step.phases').click();
    const contributions = page.locator('[data-treatment-contribution]');
    await expect(phase(page, 'phase').locator('option')).toHaveText([workPhase]);
    await expect(contributions).toHaveText([
      /North face.*Surface wash.*m²/,
      /South face.*Surface wash.*m²/,
    ]);
    await expect(page.locator('[data-measured-phase-area]')).toContainText('m²');
    await phase(page, 'time').fill('2');
    await phase(page, 'price').selectOption('fixed');
    await phase(page, 'rate').fill('125');
    const total = page.locator('[data-estimate-result="total"]');
    await expect(total).toHaveText('€125.00');
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', viewport.width);
    await page.getByRole('heading', { name: workPhase, exact: true }).evaluate((heading) => {
      heading.scrollIntoView({ block: 'start' });
    });
    await page.screenshot({
      path: info.outputPath(`treatment-estimate-${viewport.name}.png`),
      fullPage: true,
    });

    await editor(page, 'estimate.step.issue').click();
    await editor(page, 'estimate.finance.issue').click();
    await expect(page.getByText('Version saved on this device. Not synced yet.')).toBeVisible();
    await page.reload();
    await expect(editor(page, 'estimate.step.issue')).toContainText('Version 1 · Issued');
    await editor(page, 'estimate.step.phases').click();
    await expect(contributions).toHaveCount(2);
    await expect(phase(page, 'rate')).toHaveValue('125');
    await expect(total).toHaveText('€125.00');
  });
}
