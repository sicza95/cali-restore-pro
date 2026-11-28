import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { BinCatalog } from '../src/platform/api';
import { enableHostingAndSync } from './invitation-hosting';
import {
  browserControl,
  browserItem,
  browserReady,
  createHierarchyViaBrowser,
  followTrail,
  openProjectSettings,
  runItemAction,
} from './project-browser';

export async function signIn(context: BrowserContext, origin: string, session: string) {
  await context.addCookies([{ name: 'calirestore_session', value: session, url: origin }]);
  const response = await context.request.get('/api/v1/auth/me');
  expect(response.ok()).toBe(true);
  const { account, csrfToken } = (await response.json()) as {
    account: { id: string };
    csrfToken: string;
  };
  return { account: account.id, headers: { Origin: origin, 'X-CSRF-Token': csrfToken } };
}

export async function createBinProject(
  page: Page,
  names: { project: string; object: string; surface: string },
  organisation?: string,
) {
  await page.goto('/projects');
  if (organisation) {
    await browserControl(page, 'app.nav.organisation').click();
    await browserControl(page, 'app.nav.organisation.choice')
      .filter({ hasText: organisation })
      .click();
  }
  const created = await createHierarchyViaBrowser(page, names);
  await followTrail(page, created.projectPath);
  const settings = await openProjectSettings(page);
  await browserControl(settings, 'project.collaboration').click();
  await enableHostingAndSync(page);
  await browserControl(settings, 'browser.dialog.close').click();
  return created;
}

export async function deleteBinItem(page: Page, name: string) {
  await browserReady(page);
  await browserItem(page, name).click();
  await runItemAction(page, 'delete');
  await browserControl(page.getByRole('dialog'), 'browser.dialog.confirm').click();
  await expect(browserItem(page, name)).toHaveCount(0);
}

export async function binCatalog(context: BrowserContext, organisation: string, project: string) {
  const response = await context.request.get(`/api/v1/organisations/${organisation}/bin`);
  expect(response.ok()).toBe(true);
  return ((await response.json()) as BinCatalog).entries.filter((row) => row.projectId === project);
}
