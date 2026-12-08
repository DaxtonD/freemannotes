import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Junction boxes go down at their real size, and strut is dragged out to length.
 *
 * His ask (2026-12-07): box symbols front and top, true size when the sheet has a scale, and strut
 * dragged to length, so he can see on the drawing whether a box or a run actually fits. The
 * arithmetic is unit-tested (tests/markup-boxes-and-strut.test.js); this is the real viewer: the
 * scale picked from its own list, a box placed with a tap, a strut dragged out with the mouse.
 *
 * At 1" = 1'-0" a real inch is 72 / 12 = 6 page units, so a 6x6 box is 36 units across and
 * 1-5/8" strut is 9.75 units thick.
 */

const UNITS_PER_INCH_AT_ONE_INCH_TO_THE_FOOT = 6;

test('boxes are true size on a scaled sheet and strut is dragged to length', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `boxes-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] boxes and strut ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(1, `Boxes ${stamp}`));
	const sheet = viewer.locator('[data-pdf-page="1"]');

	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await expect(viewer.getByRole('button', { name: 'Done' })).toBeVisible();

	await test.step('set the sheet to 1" = 1\'-0"', async () => {
		await viewer.getByRole('button', { name: 'Length', exact: true }).first().click();
		const presets = viewer.locator('select:has(option[value="arch-1"])');
		// "Set scale" while the sheet has none.
		if (!(await presets.isVisible().catch(() => false))) await viewer.getByRole('button', { name: /Set scale|Page scale/ }).first().click();
		await presets.selectOption('arch-1');
	});

	const pickSymbol = async (name: string): Promise<void> => {
		await viewer.getByRole('button', { name: 'Symbol', exact: true }).first().click();
		await viewer.locator('[data-symbol-library-toggle="true"]').first().click();
		await viewer.getByRole('tab', { name: 'Boxes & strut' }).click();
		// By title, not a CSS attribute selector: the strut names carry an inch mark.
		await viewer.getByTitle(name, { exact: true }).first().click();
	};

	await test.step('a 6x6 box goes down 6 inches across', async () => {
		await pickSymbol('6×6×4 box, front');
		const box = await sheet.boundingBox();
		expect(box).not.toBeNull();
		await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 3);
		// The library definition's own box is 60 x 60 (ten units to the inch); placed, it is in page units.
		const placed = sheet.locator('svg svg[viewBox="0 0 60 60"]').first();
		await expect(placed).toBeVisible();
		const width = Number(await placed.getAttribute('width'));
		const height = Number(await placed.getAttribute('height'));
		expect(width).toBeCloseTo(6 * UNITS_PER_INCH_AT_ONE_INCH_TO_THE_FOOT, 1);
		expect(height).toBeCloseTo(6 * UNITS_PER_INCH_AT_ONE_INCH_TO_THE_FOOT, 1);
	});

	await test.step('strut is dragged out, level, at its real thickness', async () => {
		await pickSymbol('Strut, 1-5/8" deep, top');
		const box = await sheet.boundingBox();
		const startX = box!.x + box!.width * 0.25;
		// Below the box, and still inside the window: at fit width a Letter page runs off the bottom.
		const startY = box!.y + 450;
		await page.mouse.move(startX, startY);
		await page.mouse.down();
		// A few pixels off level on the way, as a hand would be; it should snap level.
		for (let step = 1; step <= 10; step += 1) await page.mouse.move(startX + step * 30, startY + step * 0.4);
		await page.mouse.up();
		const run = sheet.locator('path[stroke-linejoin="miter"]').first();
		await expect(run).toBeVisible();
		const numbers = ((await run.getAttribute('d')) ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
		expect(numbers.length).toBe(8);
		const [x0, y0, x1, y1, , y2] = numbers;
		// Corners 0 and 1 run along one edge (level), corners 1 and 2 cross it (its thickness).
		expect(Math.abs(y1 - y0)).toBeLessThan(0.02);
		expect(Math.abs(y2 - y1)).toBeCloseTo(1.625 * UNITS_PER_INCH_AT_ONE_INCH_TO_THE_FOOT, 1);
		expect(x1 - x0).toBeGreaterThan(50);
	});
});
