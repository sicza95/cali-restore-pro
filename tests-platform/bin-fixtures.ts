import type { Page } from '@playwright/test';

export const account = '00000000-0000-4000-8000-000000000001';
export const personal = '00000000-0000-4000-8000-0000000000aa';

export async function signedIn(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        account: { id: account, email: 'restorer@example.test', state: 'active', role: 'member' },
        csrfToken: 'synthetic-csrf',
      },
    }),
  );
  await page.route('**/api/v1/status', (route) => route.fulfill({ json: { status: 'ready' } }));
  await page.route('**/api/v1/events', (route) =>
    route.fulfill({ headers: { 'Content-Type': 'text/event-stream' }, body: 'retry: 600000\n\n' }),
  );
  await page.route('**/api/v1/organisations', (route) =>
    route.fulfill({
      json: {
        organisations: [{ id: personal, name: '', personal: true, role: 'admin', memberCount: 1 }],
        invitations: [],
      },
    }),
  );
  await page.route('**/api/v1/organisations/*/bin', (route) =>
    route.fulfill({ json: { entries: [], next: null, asOf: new Date().toISOString() } }),
  );
}
