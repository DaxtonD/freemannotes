import { test, expect } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * A drawing note on the markup engine (drawings-on-markup-plan.md, release 1): open a new drawing
 * and the pen is already out on a white page, so the first drag draws. Undo and redo float over the
 * page. A second page can be added. Saving keeps the drawing (the keep/discard check counts markup
 * now, not Excalidraw elements), and reopening it shows the stroke again.
 *
 * NOTE ON DATA: leaves an `[e2e]` drawing note in the dev database. Dev only.
 */

const CANVAS = '[data-drawing-canvas]';
const EDITOR_OPEN = '.test-harness-root.editor-open';

/** Pen strokes on a sheet (not the dashed selection outline: nothing is selected when counted). */
function strokes(sheet: Locator): Locator {
	return sheet.locator('svg[class*="_layer_"] > g > path');
}

/**
 * Startup preloads the other workspace by activating it on the server and then restoring this one,
 * and now and then the account is left in Shared With Me, where nothing can be created (the
 * workspace journey waits this out for the same reason). Wait for it to settle, and if we're there,
 * switch to the workspace that isn't it.
 */
async function ensureWritableWorkspace(page: Page): Promise<void> {
	await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
	if (await page.locator('.top-actions-cluster').isVisible()) return;
	const entry = page.locator('[data-sidebar-entry="workspaces"]');
	const shell = entry.locator(':scope > .sidebar-submenu-shell');
	const isOpen = await shell.evaluate((element) => element.classList.contains('is-open')).catch(() => false);
	if (!isOpen) await entry.locator(':scope > button.app-sidebar-link').click();
	await entry.locator('.sidebar-workspace-menu .sidebar-workspace-item:not(.is-active)').first().click();
	await expect(page.locator('.top-actions-cluster')).toBeVisible({ timeout: 30_000 });
}

async function drag(page: Page, sheet: Locator, from: [number, number], to: [number, number]): Promise<void> {
	const box = await sheet.boundingBox();
	expect(box).not.toBeNull();
	const at = (fx: number, fy: number): { x: number; y: number } => ({ x: box!.x + box!.width * fx, y: box!.y + box!.height * fy });
	const start = at(...from);
	const end = at(...to);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move((start.x + end.x) / 2, start.y + 20, { steps: 6 });
	await page.mouse.move(end.x, end.y, { steps: 6 });
	await page.mouse.up();
}

test('a new drawing opens with the pen out, draws, adds a page, and keeps what was drawn', async ({ page }) => {
	test.setTimeout(240_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const stamp = Date.now().toString(36);
	const title = `[e2e] drawing ${stamp}`;
	const canvas = page.locator(CANVAS);

	await test.step('open a new drawing: a white page, the pen picked', async () => {
		await page.locator('.top-actions-cluster').hover();
		await page.getByRole('button', { name: 'Add a new drawing' }).click();
		await expect(page.locator(EDITOR_OPEN)).toBeVisible();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(1);
		await expect(canvas.getByRole('button', { name: 'Pen', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
		await page.locator('[class*="editorTitleInput"]').fill(title);
	});

	const firstSheet = canvas.locator('[data-pdf-page]').first();

	await test.step('the first drag draws a stroke', async () => {
		await drag(page, firstSheet, [0.3, 0.3], [0.6, 0.4]);
		await expect(strokes(firstSheet)).toHaveCount(1);
	});

	await test.step('the floating undo takes it back, redo brings it back', async () => {
		await canvas.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(strokes(firstSheet)).toHaveCount(0);
		await canvas.getByRole('button', { name: 'Redo', exact: true }).click();
		await expect(strokes(firstSheet)).toHaveCount(1);
	});

	await test.step('a rectangle with a fill picked from the Fill row comes out filled', async () => {
		await canvas.getByRole('button', { name: 'Rectangle', exact: true }).first().click();
		await canvas.getByRole('radio', { name: 'Fill 1', exact: true }).click();
		await drag(page, firstSheet, [0.15, 0.55], [0.35, 0.75]);
		await expect(firstSheet.locator('svg[class*="_layer_"] > g > rect[fill="#dcebd9"]')).toHaveCount(1);
	});

	await test.step('the filled box picks from its middle, goes to the back, and comes to the front again', async () => {
		const shapes = firstSheet.locator('svg[class*="_layer_"] > g > *');
		const tags = async (): Promise<string[]> => shapes.evaluateAll((elements) => elements.map((element) => element.tagName.toLowerCase()));
		// Drawn after the stroke, so it starts on top.
		await expect.poll(tags).toEqual(['path', 'rect']);
		await canvas.getByRole('button', { name: 'Select', exact: true }).first().click();
		const box = await firstSheet.boundingBox();
		await page.mouse.click(box!.x + box!.width * 0.25, box!.y + box!.height * 0.65);
		await canvas.getByRole('button', { name: 'Send to back', exact: true }).click();
		await expect.poll(tags).toEqual(['rect', 'path']);
		await page.keyboard.press('Control+Shift+BracketRight');
		await expect.poll(tags).toEqual(['path', 'rect']);
		await page.keyboard.press('Escape');
		// Back to the pen for the rest of the journey.
		await canvas.getByRole('button', { name: 'Pen', exact: true }).first().click();
	});

	await test.step('add a second page from the page pill', async () => {
		await canvas.getByRole('button', { name: /^Pages: Page 1 \/ 1$/ }).click();
		await canvas.getByRole('button', { name: 'Add a page after this one' }).first().click();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(2);
		// The stroke stays on the first page.
		await expect(strokes(firstSheet)).toHaveCount(1);
		await canvas.getByRole('button', { name: 'Close pages' }).click();
	});

	await test.step('save: the drawing is kept, and reopening it shows the stroke', async () => {
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
		const card = page.locator('[class*="_card_"]').filter({ hasText: title });
		await expect(card).toBeVisible({ timeout: 30_000 });
		// The card's picture is the drawing itself (a PNG made from the markup), not the placeholder
		// (an SVG) and not the empty skeleton.
		await expect.poll(
			async () => (await card.locator('img[class*="drawingThumbnail"]').getAttribute('src').catch(() => null))?.slice(0, 15) ?? null,
			{ timeout: 30_000 },
		).toBe('data:image/png;');
		await card.click();
		await expect(page.locator(EDITOR_OPEN)).toBeVisible();
		await expect(canvas.locator('[data-pdf-page]')).toHaveCount(2);
		await expect(strokes(canvas.locator('[data-pdf-page]').first())).toHaveCount(1);
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	});
});
