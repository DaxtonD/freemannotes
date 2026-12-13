import { test, expect } from './support/fixtures';
import type { Locator } from '@playwright/test';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Editing markup once it's down: select, copy and paste, nudge with the arrow keys, delete, undo,
 * type a text note, and cut and paste it.
 *
 * A safety net for carving PdfViewer.tsx (selection, typing and the clipboard moved into
 * markup/useMarkupEditing.ts, which the drawing editor shares). No other journey copies, pastes,
 * nudges or types a note.
 *
 * NOTE ON DATA: leaves an `[e2e]` note with a small PDF on it in the dev database. Dev only.
 */

/** The rectangles drawn on page 1 (not the dashed selection outline: nothing is selected when counted). */
function rects(viewer: Locator): Locator {
	return viewer.locator('[data-pdf-page="1"] svg[class*="_layer_"] > g > rect');
}

async function rectXs(viewer: Locator): Promise<number[]> {
	return rects(viewer).evaluateAll((elements) => elements.map((element) => Number(element.getAttribute('x'))).sort((a, b) => a - b));
}

test('markup can be selected, copied, pasted, nudged, deleted, undone, typed and cut', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `editing-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] pdf editing ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(2, `Editing ${stamp}`));
	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await expect(viewer.getByRole('button', { name: 'Done' })).toBeVisible();
	const sheet = viewer.locator('[data-pdf-page="1"]');
	const box = await sheet.boundingBox();
	expect(box).not.toBeNull();
	const at = (fx: number, fy: number): { x: number; y: number } => ({ x: box!.x + box!.width * fx, y: box!.y + box!.height * fy });

	await test.step('draw a rectangle', async () => {
		await viewer.getByRole('button', { name: 'Rectangle', exact: true }).first().click();
		const from = at(0.2, 0.15);
		const to = at(0.45, 0.3);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 8 });
		await page.mouse.up();
		await expect(rects(viewer)).toHaveCount(1);
	});

	await test.step('select it, copy, paste: a second one, picked', async () => {
		await viewer.getByRole('button', { name: 'Select', exact: true }).first().click();
		const edge = at(0.325, 0.15);
		await page.mouse.click(edge.x, edge.y);
		await page.keyboard.press('Control+c');
		await page.keyboard.press('Control+v');
		await expect(rects(viewer)).toHaveCount(2);
	});

	await test.step('Shift+arrow nudges the picked one 10 units', async () => {
		const before = await rectXs(viewer);
		await page.keyboard.press('Shift+ArrowRight');
		await expect.poll(async () => {
			const after = await rectXs(viewer);
			const moved = after.filter((x) => !before.includes(x));
			const gone = before.filter((x) => !after.includes(x));
			return moved.length === 1 && gone.length === 1 ? Math.round((moved[0] - gone[0]) * 10) / 10 : null;
		}).toBe(10);
	});

	await test.step('Delete takes it away, and Ctrl+Z brings it back', async () => {
		await page.keyboard.press('Delete');
		await expect(rects(viewer)).toHaveCount(1);
		await page.keyboard.press('Control+z');
		await expect(rects(viewer)).toHaveCount(2);
	});

	await test.step('type a note; Escape saves it', async () => {
		await viewer.getByRole('button', { name: 'Text', exact: true }).first().click();
		// Left of the rectangles and still on screen (the page runs well below the window).
		const spot = at(0.15, 0.4);
		await page.mouse.click(spot.x, spot.y);
		const editor = viewer.locator('[data-markup-text-editor="true"]').first();
		await expect(editor).toBeVisible();
		await page.keyboard.type(`carve check ${stamp}`);
		await page.keyboard.press('Escape');
		await expect(viewer.locator('[data-markup-text-editor="true"]')).toHaveCount(0);
		await expect(sheet.locator('[class*="_textItem_"]', { hasText: `carve check ${stamp}` })).toBeVisible();
	});

	await test.step('cut the note, and paste it back', async () => {
		await viewer.getByRole('button', { name: 'Select', exact: true }).first().click();
		const note = sheet.locator('[class*="_textItem_"]', { hasText: `carve check ${stamp}` });
		const noteBox = await note.boundingBox();
		expect(noteBox).not.toBeNull();
		await page.mouse.click(noteBox!.x + 8, noteBox!.y + noteBox!.height / 2);
		await page.keyboard.press('Control+x');
		await expect(note).toHaveCount(0);
		await page.keyboard.press('Control+v');
		await expect(sheet.locator('[class*="_textItem_"]', { hasText: `carve check ${stamp}` })).toBeVisible();
	});
});
