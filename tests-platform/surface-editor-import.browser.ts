import { expect, test } from '@playwright/test';
import { orientedJpeg } from './fixtures/images';
import { editor, editorPath, signedIn } from './surface-editor-fixture';

test('keyboard cancels a reference import while working image decoding is pending', async ({
  page,
}) => {
  await signedIn(page);
  const path = await editorPath(page);
  await page.goto(path);
  const control = (key: string) => editor(page, `surface.editor.${key}`);
  await control('mode.image').click();
  await expect(page.getByText('synthetic.jpg')).toBeVisible();
  let release!: () => void;
  const wait = new Promise<void>((ready) => (release = ready));
  await page.route('**/src/platform/images/image.worker.ts*', async (route) => {
    await wait;
    await route.abort().catch(() => undefined);
  });
  const start = control('image.reference.upload');
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), start.press('Enter')]);
  await dialog.setFiles({ name: 'cancelled.jpg', mimeType: 'image/jpeg', buffer: orientedJpeg });
  const cancel = control('image.import.cancel');
  try {
    await expect(cancel).toBeVisible();
    // Import disables its opener while leaving the Cancel button in the tab order.
    await control('view.settings').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cancel).toBeHidden();
    await expect(page.getByText('cancelled.jpg')).toHaveCount(0);
  } finally {
    release();
  }
});
