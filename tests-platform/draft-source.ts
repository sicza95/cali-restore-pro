import { expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { drawingControl, openDetails } from './drawing-review';
import { attach, newSurface, original, originalsPage, plasterPng, reason } from './originals';
import { expectNoReason, expectReasons, reasonShots } from './original-reasons';
import type { Expected } from './original-reasons';
import { verifyReferenceChange } from './reference-change';
import { browserItem, browserControl as control, openItem } from './project-browser';

const blockedRows: Record<string, Expected> = {
  'lower-main.png': { role: 'draft', remove: 'draft' },
  'lower-reference.png': {},
};
const checkpointRows: Record<string, Expected> = {
  'wall.png': { remove: 'checkpoint' },
  'plaster-detail.dng': {},
};

/** From the surface page in photo mode to drawing mode, on "Damage layer", with Details open. */
async function surfacePage(page: Page) {
  await drawingControl(page, 'mode.drawing').click();
  await openDetails(page);
  await drawingControl(page, 'layer.select').filter({ hasText: 'Damage layer' }).click();
}

const damage = (page: Page) =>
  drawingControl(page, 'layer.select').filter({ hasText: 'Damage layer' });

/** The main photo's "Remove" and role select are blocked with the reason; the other photo is not. */
async function expectBlocked(page: Page, step: string) {
  const main = original(page, 'lower-main.png');
  // The description first: it appears only once the journal is read.
  await expect(main.remove, step).toHaveAccessibleDescription(reason);
  await expect(main.remove, step).toBeDisabled();
  await expect(main.role, step).toHaveAccessibleDescription(reason);
  await expect(main.role, step).toBeDisabled();
  const other = original(page, 'lower-reference.png');
  await expect(other.remove, step).toBeEnabled();
  await expect(other.remove, step).toHaveAccessibleDescription('');
  await expect(other.role, step).toBeEnabled();
  await expectReasons(page, 'lower-main.png', { role: 'draft', remove: 'draft' }, step);
  await expectNoReason(page, 'lower-reference.png', step);
}

/** Enabled only once the journal is read: the controls are disabled while it loads. */
async function expectFree(page: Page, step: string) {
  for (const name of ['lower-main.png', 'lower-reference.png']) {
    const row = original(page, name);
    await expect(row.remove, step).toBeEnabled();
    await expect(row.remove, step).toHaveAccessibleDescription('');
    await expect(row.role, step).toBeEnabled();
    await expectNoReason(page, name, step);
  }
}

/**
 * The surface page blocks removing or re-roling the photo the drawing drafts belong to while
 * they are pending (#72), also once reopened from the project browser, on a new surface "Lower plaster" without
 * checkpoints: with a pending mark, with an undone one only, after switching surfaces, and no
 * longer once the draft is committed or discarded. Called on the surface page in photo mode with
 * no drafts pending; ends on the new surface's page in photo mode the same way, and then runs the
 * reference change checks (#75), which end on another new surface's page the same way.
 */
export async function verifyDraftSourceBlocked(page: Page, info: TestInfo) {
  const png = await plasterPng(page);
  // The main surface's first photo is used by saved checkpoints: "Remove" says so (#79).
  await reasonShots(page, info, 'checkpoint-surface', checkpointRows);
  await originalsPage(page, 'Upper plaster');
  await reasonShots(page, info, 'checkpoint', checkpointRows);
  await newSurface(page, 'Lower plaster');
  await attach(page, 'lower-main.png', png);
  await page
    .locator('.project-originals form')
    .getByRole('combobox', { name: 'Image role', exact: true })
    .selectOption('reference');
  await attach(page, 'lower-reference.png', png);
  await expectFree(page, 'no drafts yet');

  await drawingControl(page, 'mode.drawing').click();
  await drawingControl(page, 'layer.kind').selectOption('damage');
  await drawingControl(page, 'layer.add').click();
  await expect(damage(page)).toHaveAttribute('aria-pressed', 'true');
  await openDetails(page);
  await drawingControl(page, 'history.mode').selectOption('manual');
  await drawingControl(page, 'tool.brush').click();
  await drawingControl(page, 'brush.dot').click();
  await expect(damage(page)).toContainText('Pending marks 1');
  // The surface page blocks the same controls the same way.
  const main = original(page, 'lower-main.png');
  await expect(main.remove).toHaveAccessibleDescription(reason);
  await expect(main.role).toHaveAccessibleDescription(reason);
  await expect(main.role).toBeDisabled();
  await reasonShots(page, info, 'draft-source-surface', blockedRows);
  await drawingControl(page, 'mode.photo').click();

  await originalsPage(page, 'Lower plaster');
  await expectBlocked(page, 'pending mark');
  await reasonShots(page, info, 'draft-source', blockedRows);
  // Deleting the surface in the browser is refused while its drafts are pending (ADR 0011).
  await control(page, 'surface.object').click();
  await browserItem(page, 'Lower plaster').click();
  await control(page, 'browser.delete').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    'Resolve the drawing drafts on these surfaces before deleting.',
  );
  await expect(control(dialog, 'browser.dialog.confirm')).toHaveAttribute('aria-disabled', 'true');
  await control(dialog, 'browser.dialog.cancel').click();
  await openItem(page, 'Upper plaster');
  // Another surface's photos are not blocked, and the drafts are read again on the way back.
  await expect(
    page
      .getByRole('listitem')
      .filter({ hasText: 'wall.png' })
      .getByRole('combobox', { name: 'Image role' }),
  ).toBeEnabled();
  await originalsPage(page, 'Lower plaster');
  await expectBlocked(page, 'surface opened again');

  await surfacePage(page);
  await drawingControl(page, 'history.undo').click();
  await expect(damage(page)).toContainText('Undone draft marks 1');
  await drawingControl(page, 'mode.photo').click();
  await originalsPage(page, 'Lower plaster');
  await expectBlocked(page, 'undone mark only');

  await surfacePage(page);
  await drawingControl(page, 'history.redo').click();
  await expect(damage(page)).toContainText('Pending marks 1');
  await drawingControl(page, 'history.commit').click();
  await expect(damage(page)).not.toContainText('Pending marks');
  await drawingControl(page, 'mode.photo').click();
  await originalsPage(page, 'Lower plaster');
  await expectFree(page, 'draft committed');

  await surfacePage(page);
  await drawingControl(page, 'tool.brush').click();
  await drawingControl(page, 'brush.dot').click();
  await expect(damage(page)).toContainText('Pending marks 1');
  await drawingControl(page, 'mode.photo').click();
  await originalsPage(page, 'Lower plaster');
  await expectBlocked(page, 'second pending mark');

  await surfacePage(page);
  await drawingControl(page, 'history.discard').click();
  await expect(damage(page)).not.toContainText('Pending marks');
  await drawingControl(page, 'mode.photo').click();
  await originalsPage(page, 'Lower plaster');
  await expectFree(page, 'draft discarded');
  await expect(drawingControl(page, 'mode.photo')).toBeVisible();
  await verifyReferenceChange(page, info);
}
