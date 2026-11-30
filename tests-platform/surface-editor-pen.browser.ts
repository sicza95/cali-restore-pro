import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { editor, editorPath, signedIn, viewports } from './surface-editor-fixture';

const penControl = (page: Page, key: string) => editor(page, `surface.editor.pen.${key}`);

async function centre(page: Page) {
  const box = (await page.locator('.cr-surface-input').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}

for (const viewport of viewports) {
  test(`Pen and shapes sketch, undo point edits and apply paths (${viewport.name})`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize(viewport);
    await signedIn(page);
    await page.goto(await editorPath(page));
    await editor(page, 'surface.editor.mode.pen').click();
    await expect(penControl(page, 'tool.pen')).toHaveAttribute('aria-pressed', 'true');
    const undo = editor(page, 'surface.draw.history.undo');
    const apply = penControl(page, 'apply');
    const close = penControl(page, 'path.close');
    const { x, y } = await centre(page);

    // Taps add pen points; undo and redo step through them before committed history.
    await page.mouse.click(x - 80, y - 40);
    await page.mouse.click(x + 60, y - 50);
    await page.mouse.click(x, y + 50);
    await expect(close).toBeVisible();
    await expect(undo).toHaveAccessibleName(/Undo · Edit/);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(close).toBeHidden();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(close).toBeVisible();
    await close.click();
    await page.screenshot({ path: info.outputPath(`pen-path-${viewport.name}.png`) });
    await apply.click();
    await expect(apply).toBeHidden();
    await expect(undo).toHaveAccessibleName(/Undo · Path/);

    // A drawn rectangle becomes an editable path; Handles pulls out mirrored curve handles.
    await penControl(page, 'tool.rectangle').click();
    await drag(page, [x - 120, y - 70], [x - 30, y + 40]);
    await expect(apply).toBeEnabled();
    await penControl(page, 'edit.handles').click();
    await drag(page, [x - 30, y - 70], [x + 10, y - 100]);
    await page.screenshot({ path: info.outputPath(`pen-rectangle-${viewport.name}.png`) });
    const results = await new AxeBuilder({ page }).include('.surface-editor').analyze();
    expect(results.violations).toEqual([]);
    // Single handle moves one control without its mirrored partner.
    await penControl(page, 'edit.single').click();
    await drag(page, [x + 10, y - 100], [x + 40, y - 80]);
    await page.screenshot({ path: info.outputPath(`pen-single-${viewport.name}.png`) });

    // Leaving with an unapplied path asks first; Stay keeps it.
    await editor(page, 'surface.editor.mode.brush').click();
    await expect(penControl(page, 'leave.stay')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`pen-leave-${viewport.name}.png`) });
    await penControl(page, 'leave.stay').click();
    await expect(editor(page, 'surface.editor.mode.pen')).toHaveAttribute('aria-pressed', 'true');
    await expect(apply).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(apply).toBeHidden();

    // A line is an open stroke with its own width.
    await penControl(page, 'tool.line').click();
    await penControl(page, 'line.width').fill('3');
    await penControl(page, 'line.width').press('Enter');
    await drag(page, [x - 100, y + 70], [x + 100, y + 70]);
    await expect(apply).toBeEnabled();
    await page.keyboard.press('Enter');
    await expect(apply).toBeHidden();
    await expect(undo).toHaveAccessibleName(/Undo · Brush stroke/);

    // A tap on an applied path's point opens it for editing.
    await penControl(page, 'tool.pen').click();
    await page.mouse.click(x + 60, y - 50);
    await expect(penControl(page, 'point.delete')).toBeVisible();
    await expect(penControl(page, 'operation.add')).toBeDisabled();
    await penControl(page, 'discard').click();
    await expect(apply).toBeHidden();
  });
}
