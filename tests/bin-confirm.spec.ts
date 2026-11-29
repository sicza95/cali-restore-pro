import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const cases = [
  {
    story: 'restore-surface',
    copy: '“Chapel” and “Nave” come back to hold this item. Their other contents stay in the Bin.',
    success: 'Restored “West fresco” to its original place.',
  },
  {
    story: 'restore-object',
    copy: '“Chapel” comes back to hold this item. Its other contents stay in the Bin.',
  },
  {
    story: 'restore-surface-hungarian',
    copy: '„Kápolna” és „Templomhajó” is visszaáll, hogy az elem visszakerülhessen a helyére. A többi tartalom a lomtárban marad.',
    success: '„Nyugati falkép” visszakerült az eredeti helyére.',
  },
  {
    story: 'restore-legacy-project',
    copy: 'The project comes back with all its contents.',
    whole: true,
  },
  {
    story: 'restore-through-legacy-project',
    copy: 'This also restores “Chapel”, which contains this item, with all its contents.',
    whole: true,
  },
  {
    story: 'restore-hosted-unchecked',
    copy: 'If this item needs a deleted project or object, the restore brings it back too. Its other contents stay in the Bin, except when an older project entry comes back whole.',
  },
];

for (const { story, copy, whole, success } of cases) {
  test(`Bin ${story} discloses what comes back before restoring`, async ({ page }) => {
    await page.goto(`/iframe.html?id=projects-bin--${story}&globals=theme:light`);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(copy, { exact: true })).toBeVisible();
    if (whole) await expect(dialog).not.toContainText('stay in the Bin');
    for (const action of ['cancel', 'confirm']) {
      const control = dialog.locator(`[data-control-id="bin.restore.${action}"]`);
      await expect(control).toBeEnabled();
      const bounds = (await control.boundingBox())!;
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const restore = page.locator('.bin-toolbar [data-control-id="bin.restore"]');
    await expect(restore).toBeFocused();
    if (success) {
      await restore.press('Enter');
      await dialog.locator('[data-control-id="bin.restore.confirm"]').click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('.bin-page [aria-live="polite"]')).toHaveText(success);
    }
  });
}
