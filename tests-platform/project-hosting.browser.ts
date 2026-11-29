import { expect, test } from '@playwright/test';
import { chooseLanguage } from './app-navigation';
import {
  browserControl,
  createItem,
  openItem,
  openProjectSettings,
  openToolbarOverflow,
} from './project-browser';
import { signedIn } from './bin-fixtures';
import { itemActionCopy } from '../src/ui/projects/browser/item-actions/copy';
import { projectCopy } from '../src/ui/projects/project-copy';

for (const language of ['en', 'hu'] as const)
  test(`hosting permission failures explain access and can retry: ${language}`, async ({
    page,
  }) => {
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        json: {
          account: {
            id: '00000000-0000-4000-8000-000000000001',
            email: 'restorer@example.test',
            state: 'active',
            role: 'member',
          },
          csrfToken: 'synthetic-csrf',
        },
      }),
    );
    await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
    await page.route('**/api/v1/hosted-projects', (route) => route.fulfill({ json: [] }));
    let allowed = false;
    let hosted = false;
    await page.route('**/api/v1/hosted-projects/*/invitations', (route) =>
      route.fulfill({
        status: hosted ? 200 : 404,
        json: hosted ? { invitations: [] } : { error: 'not_found' },
      }),
    );
    await page.route(/\/api\/v1\/hosted-projects\/[^/]+$/, (route) => {
      expect(route.request().method()).toBe('PUT');
      expect(route.request().headers()['x-csrf-token']).toBe('synthetic-csrf');
      hosted = allowed;
      return route.fulfill(
        allowed ? { status: 204 } : { status: 403, json: { error: 'not_permitted' } },
      );
    });
    const epoch = '00000000-0000-4000-8000-000000000033';
    await page.route('**/api/v1/hosted-projects/*/revision', (route) => {
      const body = route.request().method() === 'PUT' ? route.request().postDataJSON() : undefined;
      return route.fulfill({
        json: { epoch, head: body ? { ...body, revision: body.expected + 1 } : null },
      });
    });
    await page.route('**/api/v1/hosted-projects/*/owners', (route) =>
      route.fulfill({ json: { owners: [], hostingTransfer: null } }),
    );
    await page.goto('/projects');
    await chooseLanguage(page, language);
    await createItem(page, 'Hosting check');
    await openItem(page, 'Hosting check');
    const settings = await openProjectSettings(page);
    await browserControl(settings, 'project.collaboration').click();
    await browserControl(settings, 'project.host').click();
    const messages = { en: 'Ask an administrator', hu: 'rendszergazdát' };
    await expect(settings.getByRole('alert')).toContainText(messages[language]);
    allowed = true;
    await browserControl(settings, 'project.host').click();
    await expect(browserControl(settings, 'project.host')).toHaveCount(0);
    await expect(settings.getByText(messages[language], { exact: false })).toHaveCount(0);
  });

for (const language of ['en', 'hu'] as const)
  for (const viewport of [
    { width: 1194, height: 834 },
    { width: 834, height: 1194 },
  ])
    test(`remove hosting shows only explained errors: ${language} ${viewport.width}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await signedIn(page);
      await page.route('**/api/v1/hosted-projects', (route) => route.fulfill({ json: [] }));
      await page.route('**/api/v1/hosted-project-trash', (route) => route.fulfill({ json: [] }));
      await page.route('**/api/v1/hosted-projects/*/visibility', (route) =>
        route.fulfill({ json: { visibility: 'private', version: 1, name: 'Hosting check' } }),
      );
      let error = 'incomplete_recovery';
      let requests = 0;
      await page.route('**/api/v1/hosted-projects/*/hosting', (route) => {
        expect(route.request().method()).toBe('DELETE');
        requests++;
        return route.fulfill({ status: 409, json: { error } });
      });
      await page.goto('/projects');
      await chooseLanguage(page, language);
      await createItem(page, 'Hosting check');
      const hosting = browserControl(page, 'browser.action.hosting');
      if (await hosting.isVisible()) {
        await expect(hosting).toHaveAttribute('aria-pressed', 'true');
        await hosting.click();
      } else {
        await openToolbarOverflow(page);
        const hostingMenu = browserControl(page, 'browser.menu.hosting');
        await expect(hostingMenu).toHaveAttribute('aria-checked', 'true');
        await hostingMenu.click();
      }
      const dialog = page.getByRole('dialog');
      const remove = browserControl(dialog, 'browser.hosting.remove');
      await remove.click();
      await expect(dialog.getByRole('alert')).toHaveText(
        itemActionCopy[language].hostingIncomplete,
      );
      expect(requests).toBe(1);
      await expect(page.getByRole('alert')).toHaveCount(1);
      await expect(page.getByText(projectCopy[language].error, { exact: true })).toHaveCount(0);
      await page.screenshot({
        path: `../.analysis/codex-tmp/unhost-${language}-${viewport.width}x${viewport.height}.png`,
      });

      error = 'unexpected_failure';
      await remove.click();
      await expect(page.getByText(projectCopy[language].error, { exact: true })).toBeVisible();
      expect(requests).toBe(2);
    });
