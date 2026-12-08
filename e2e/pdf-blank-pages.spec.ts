import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Blank pages, added in the markup (his ask, 2026-12-07): from the page panel, after any page, the
 * same size as that page, plain or graph paper. They show where they were added, take markup like
 * any page, and removing one (two presses) takes its markup with it, which Undo brings back.
 * Export is covered in tests/markup-blank-pages-export.test.js.
 */

test('a graph paper page goes in after page 1, takes markup, and comes out again', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `blank-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] blank pages ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(2, `Blank ${stamp}`));
	const sheetNumbers = async (): Promise<string[]> => viewer.locator('[data-pdf-page]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-blank-page') ?? node.getAttribute('data-pdf-page') ?? ''));

	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Pages', exact: true }).click();

	await test.step('add graph paper after page 1', async () => {
		await viewer.getByRole('button', { name: 'Add a page after this one' }).first().click();
		await viewer.getByRole('button', { name: 'Graph paper' }).click();
		await expect(viewer.locator('[data-blank-page="graph"]')).toHaveCount(1);
		expect(await sheetNumbers()).toEqual(['1', 'graph', '2']);
		// Same size as page 1, and the panel counts it: 3 pages now.
		const [first, added] = await Promise.all([viewer.locator('[data-pdf-page="1"]').boundingBox(), viewer.locator('[data-blank-page]').boundingBox()]);
		expect(Math.round(added!.width)).toBe(Math.round(first!.width));
		expect(Math.round(added!.height)).toBe(Math.round(first!.height));
		await expect(viewer.getByRole('button', { name: /^Page 3$/ })).toBeVisible();
	});

	await test.step('draw on it', async () => {
		await viewer.getByRole('button', { name: 'Pen', exact: true }).first().click();
		const sheet = viewer.locator('[data-blank-page]');
		await sheet.scrollIntoViewIfNeeded();
		const box = await sheet.boundingBox();
		const viewport = page.viewportSize()!;
		const top = Math.max(box!.y, 0) + 80;
		const left = box!.x + box!.width / 3;
		expect(top).toBeLessThan(viewport.height - 40);
		await page.mouse.move(left, top);
		await page.mouse.down();
		for (let step = 1; step <= 8; step += 1) await page.mouse.move(left + step * 15, top + step * 6);
		await page.mouse.up();
		await expect(sheet.locator('svg path').first()).toBeVisible();
	});

	await test.step('remove it (two presses), then Undo', async () => {
		await viewer.getByRole('button', { name: 'Remove this added page' }).click();
		const confirm = viewer.getByRole('button', { name: 'Remove page and its markup' });
		// Its words sit inside it: they used to spill out of a 26px pill (his screenshot, 2026-12-08).
		const spill = await confirm.evaluate((button) => {
			const range = document.createRange();
			range.selectNodeContents(button);
			const text = range.getBoundingClientRect();
			const box = button.getBoundingClientRect();
			return Math.max(box.left - text.left, text.right - box.right, box.top - text.top, text.bottom - box.bottom);
		});
		expect(spill).toBeLessThanOrEqual(0.5);
		await confirm.click();
		await expect(viewer.locator('[data-blank-page]')).toHaveCount(0);
		expect(await sheetNumbers()).toEqual(['1', '2']);
		await viewer.getByRole('button', { name: 'Undo', exact: true }).first().click();
		await expect(viewer.locator('[data-blank-page="graph"]')).toHaveCount(1);
		await expect(viewer.locator('[data-blank-page] svg path').first()).toBeVisible();
	});
});
