import { test, expect } from './support/fixtures';
import type { Locator, Page } from '@playwright/test';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Sheet overlays (his ask, 2026-12-07): another page of the same PDF over the one on screen,
 * see-through and tinted, lined up with two points, then nudged by hand. The maths is unit-tested
 * (tests/markup-overlays.test.js); this is the real viewer, with known numbers: both pages are
 * Letter, so the overlay starts exactly on top, and picking overlay points (100, 100) and
 * (300, 100) then sheet points (150, 120) and (350, 120) must shift it by (50, 20) at scale 1.
 */

async function tapAt(page: Page, sheet: Locator, x: number, y: number): Promise<void> {
	const box = await sheet.boundingBox();
	const scale = box!.width / 612;
	await page.mouse.click(box!.x + x * scale, box!.y + y * scale);
}

/** The overlay's CSS matrix, translated back into page units. */
async function overlayMatrix(sheet: Locator): Promise<number[]> {
	return sheet.locator('[data-overlay-id]').first().evaluate((node) => {
		const values = (node as HTMLElement).style.transform.match(/-?\d+(\.\d+)?(e-?\d+)?/g)?.map(Number) ?? [];
		const page = node.closest('[data-pdf-page]') as HTMLElement;
		const pxPerUnit = page.getBoundingClientRect().width / 612;
		return [values[0], values[1], values[2], values[3], values[4] / pxPerUnit, values[5] / pxPerUnit];
	});
}

test('a page laid over another lines up with two points and moves by hand', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `overlay-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] overlays ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(2, `Overlay ${stamp}`));
	const sheet = viewer.locator('[data-pdf-page="1"]');

	await viewer.getByRole('button', { name: /^Comments/ }).click();
	await viewer.getByRole('button', { name: 'Layers', exact: true }).click();

	await test.step('lay page 2 over page 1', async () => {
		await viewer.getByLabel('Page to overlay').selectOption('2');
		await viewer.getByRole('button', { name: 'Overlay', exact: true }).click();
		await expect(sheet.locator('[data-overlay-id] canvas')).toHaveCount(1, { timeout: 30_000 });
		const [a, b, c, d, e, f] = await overlayMatrix(sheet);
		expect([a, b, c, d]).toEqual([1, 0, 0, 1]);
		expect(Math.abs(e) + Math.abs(f)).toBeLessThan(0.01);
	});

	await test.step('line it up with two points', async () => {
		await viewer.getByRole('button', { name: 'Line up with 2 points' }).click();
		await tapAt(page, sheet, 100, 100);
		await tapAt(page, sheet, 300, 100);
		await tapAt(page, sheet, 150, 120);
		await tapAt(page, sheet, 350, 120);
		await expect(viewer.getByRole('button', { name: 'Line up with 2 points' })).toBeVisible();
		const [a, b, c, d, e, f] = await overlayMatrix(sheet);
		// Taps land on whole screen pixels, so allow a pixel's worth of page units.
		expect(a).toBeCloseTo(1, 2);
		expect(Math.abs(b)).toBeLessThan(0.01);
		expect(Math.abs(c)).toBeLessThan(0.01);
		expect(d).toBeCloseTo(1, 2);
		expect(Math.abs(e - 50)).toBeLessThan(1.5);
		expect(Math.abs(f - 20)).toBeLessThan(1.5);
	});

	await test.step('nudge, hide and remove', async () => {
		const before = await overlayMatrix(sheet);
		await viewer.getByRole('button', { name: 'Move (Shift: 10x) →' }).click();
		const after = await overlayMatrix(sheet);
		expect(after[4] - before[4]).toBeCloseTo(1, 1);
		await viewer.getByRole('button', { name: 'Hide overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(0);
		await viewer.getByRole('button', { name: 'Show overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(1);
		await viewer.getByRole('button', { name: 'Remove overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(0);
	});
});
