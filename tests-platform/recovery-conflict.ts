import { expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { backToSurface, drawingControl, openDetails, openEditor } from './drawing-controls';
import { alignDetail } from './projects-flow/photo';
import { verifyRecoveryWarning } from './recovery-warning';
import { attach, originalsPage, plasterPng } from './originals';

export { verifyDraftSourceBlocked } from './draft-source';

const control = (page: Page, id: string) => page.locator(`[data-control-id="${id}"]`);
const layer = (page: Page, name: string) =>
  drawingControl(page, 'layer.select').filter({ hasText: name }).first();

/** A pending mark on "Damage layer", journalled; ends in drawing mode with Details open. */
async function drawPendingMark(page: Page) {
  const damage = layer(page, 'Damage layer');
  await openEditor(page);
  await openDetails(page);
  await damage.click();
  await drawingControl(page, 'brush.dot').click();
  await expect(damage).toContainText('Pending marks 1');
}

/** Editing is available with the pending mark kept; starts and ends in photo mode. */
async function expectDraftKept(page: Page, step: string) {
  await openEditor(page);
  // Loaded state first: the tools are enabled only once the journal is open without a conflict.
  await expect(page.locator('.cr-surface-input'), step).toHaveClass(/cr-surface-input-brush/);
  await expect(layer(page, 'Damage layer'), step).toContainText('Pending marks 1');
  await expect(page.locator('.surface-recovery'), step).toHaveCount(0);
  await backToSurface(page);
}

async function reopen(page: Page) {
  await page.reload();
  await expect(control(page, 'surface.editor.open')).toBeEnabled();
}

const removeOriginal = async (page: Page, name: string) => {
  const row = page.locator('.project-originals li').filter({ hasText: name });
  await row.locator('[data-control-id="originals.remove"]').click();
  await expect(row).toHaveCount(0);
};

/**
 * Removing an aligned detail photo with drafts pending keeps editing available on this device
 * (#67): first on the surface page (a new detail, attached and aligned here), then on the project
 * page (`wall-detail.png`), each also after reopening. Called on the surface page in photo mode,
 * on the main photo, with no drafts pending; ends there the same way.
 */
export async function verifyRemovalKeepsDrafts(page: Page, surfacePath: string) {
  await page
    .locator('.project-originals form')
    .getByRole('combobox', { name: 'Image role' })
    .selectOption('mapping');
  await attach(page, 'side-detail.png', await plasterPng(page));
  await alignDetail(page, 'side-detail.png');
  await drawPendingMark(page);
  await backToSurface(page);
  await removeOriginal(page, 'side-detail.png');
  await expectDraftKept(page, 'after removing a detail on the surface page');
  // The open journal took the written revision: the next draft saves go through.
  const damage = layer(page, 'Damage layer');
  await openEditor(page);
  await damage.click();
  await drawingControl(page, 'history.undo').click();
  await expect(damage).toContainText('Undone draft marks 1');
  await drawingControl(page, 'history.redo').click();
  await expect(damage).toContainText('Pending marks 1');
  await backToSurface(page);
  await reopen(page);
  await expectDraftKept(page, 'surface page removal, reopened');
  // Removing another detail after reopening the surface from the browser keeps the drafts too.
  await originalsPage(page, 'Upper plaster');
  await expect(page).toHaveURL(surfacePath);
  await removeOriginal(page, 'wall-detail.png');
  await expectDraftKept(page, 'after removing a detail on the reopened surface page');
  await reopen(page);
  await expectDraftKept(page, 'reopened surface page removal, reopened');
  await openEditor(page);
  await damage.click();
  await drawingControl(page, 'history.discard').click();
  await expect(damage).not.toContainText('Pending marks');
  await backToSurface(page);
}

/**
 * Another device's revision lands on this device, as when a blocked sync draft is resolved with
 * the cloud copy (`resolveEditor` replaces the local project row and leaves the journal): the
 * main photo's crop is narrower and the assessment revision goes up. Written through the app's
 * own storage layer, with a second vault handle closed without locking the page's.
 */
async function landOtherDeviceRevision(page: Page) {
  await page.evaluate(async () => {
    const vaultModule = '/src/platform/vault/vault.ts';
    const projectModule = '/src/platform/projects/projects.ts';
    const planarModule = '/src/platform/projects/planar-state.ts';
    const { LocalVault } = (await import(
      vaultModule
    )) as typeof import('../src/platform/vault/vault');
    const { localProjects } = (await import(
      projectModule
    )) as typeof import('../src/platform/projects/projects');
    const { preparePhoto } = (await import(
      planarModule
    )) as typeof import('../src/platform/projects/planar-state');
    const me = (await (await fetch('/api/v1/auth/me')).json()) as { account: { id: string } };
    const vault = new LocalVault(me.account.id, () => undefined);
    try {
      await vault.unlock();
      const projects = localProjects(vault);
      const project = (await projects.list()).find(({ name }) => name === 'East Chapel')!;
      const objects = project.objects.map((object) => ({
        ...object,
        surfaces: object.surfaces.map((surface) => {
          if (surface.name !== 'Upper plaster') return surface;
          const main = surface.images.find(({ role }) => role === 'mapping')!;
          return {
            ...surface,
            assessments: surface.assessments!.map((state) => {
              if (state.source.id !== main.id) return state;
              const savedCrop = state.frame.input.crop;
              if ('kind' in savedCrop) throw new Error('Expected rectangular fixture crop');
              const [x, y, width, height] = savedCrop;
              const crop = [x, y, width * 0.9, height] as const;
              return preparePhoto(state, state.source, { ...state.frame.input, crop });
            }),
          };
        }),
      }));
      await projects.save({ ...project, objects });
    } finally {
      vault.close();
    }
  });
}

/**
 * A real conflict for the #38 warning checks: a pending mark is journalled on this device, then
 * another device's revision of the assessment lands. The drafts were written against an
 * assessment that no longer exists here, and on reopening `openJournal` reports them as a
 * conflict. Called on the surface page with no drafts pending; ends there with the conflict
 * discarded and editing available.
 */
export async function verifyRecoveryConflict(page: Page, info: TestInfo) {
  const damage = layer(page, 'Damage layer');
  await drawPendingMark(page);
  await backToSurface(page);
  await landOtherDeviceRevision(page);
  await reopen(page);
  await expect(page.locator('.surface-recovery')).toBeVisible();
  await verifyRecoveryWarning(page, info);
  await openEditor(page);
  await expect(page.locator('.surface-recovery')).toBeVisible();
  await expect(page.locator('.cr-surface-input')).not.toHaveClass(/cr-surface-input-brush/);
  await page.locator('.surface-recovery').getByRole('button').click();
  await expect(page.locator('.surface-recovery')).toHaveCount(0);
  await expect(page.locator('.cr-surface-input')).toHaveClass(/cr-surface-input-brush/);
  await expect(damage).not.toContainText('Pending marks');
  await backToSurface(page);
}
