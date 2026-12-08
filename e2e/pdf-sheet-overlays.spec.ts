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

	await test.step('lay page 2 over page 1: picking the page starts a draft in setup', async () => {
		await viewer.getByLabel('Page to overlay').selectOption('2');
		await expect(viewer.locator('[data-overlay-setup="new"]')).toBeVisible();
		await expect(sheet.locator('[data-overlay-id] canvas')).toHaveCount(1, { timeout: 30_000 });
		const [a, b, c, d, e, f] = await overlayMatrix(sheet);
		expect([a, b, c, d]).toEqual([1, 0, 0, 1]);
		expect(Math.abs(e) + Math.abs(f)).toBeLessThan(0.01);
	});

	// The walk-through over the page (2026-12-08): his ask after testing, because on a phone the
	// Layers panel vanished at the first tap and took the instructions with it, and on desktop the
	// sheet showed the grab hand as if it wanted dragging.
	const guide = viewer.locator('[data-overlay-align-guide]');
	const marks = sheet.locator('[data-align-mark]');

	await test.step('the guide walks through the picks, with a crosshair and a mark per pick', async () => {
		await viewer.getByRole('button', { name: 'Line up with 2 points' }).click();
		await expect(guide).toHaveAttribute('data-overlay-align-guide', 'picking');
		await expect(guide.getByRole('status')).toContainText('Tap point A on the overlay');
		await expect(sheet).toHaveCSS('cursor', 'crosshair');
		await expect(guide.getByRole('button', { name: 'Undo point' })).toBeDisabled();

		await tapAt(page, sheet, 100, 100);
		await expect(sheet.locator('[data-align-mark="overlay-A"]')).toHaveCount(1);
		await expect(guide.getByRole('status')).toContainText('Tap point B on the overlay');

		// B on top of A says nothing about angle or scale: refused on the spot, not after four taps.
		await tapAt(page, sheet, 102, 101);
		await expect(guide.getByRole('status')).toContainText('too close to A');
		await expect(marks).toHaveCount(1);

		await guide.getByRole('button', { name: 'Undo point' }).click();
		await expect(marks).toHaveCount(0);
		await expect(guide.getByRole('status')).toContainText('Tap point A on the overlay');
	});

	await test.step('line it up with two points', async () => {
		await tapAt(page, sheet, 100, 100);
		await tapAt(page, sheet, 300, 100);
		await tapAt(page, sheet, 150, 120);
		await expect(sheet.locator('[data-align-mark="sheet-A"]')).toHaveCount(1);
		await expect(guide.getByRole('status')).toContainText('tap where B belongs');
		await tapAt(page, sheet, 350, 120);
		await expect(guide).toHaveAttribute('data-overlay-align-guide', 'done');
		await expect(guide).toContainText('Lined up');
		await expect(marks).toHaveCount(0);
		// The card's own button adds it to the layers, setup and all.
		await guide.getByRole('button', { name: 'Add to layers' }).click();
		await expect(guide).toHaveCount(0);
		await expect(viewer.locator('[data-overlay-setup]')).toHaveCount(0);
		await expect(viewer.locator('[data-overlay-row]')).toHaveCount(1);
		const [a, b, c, d, e, f] = await overlayMatrix(sheet);
		// Taps land on whole screen pixels, so allow a pixel's worth of page units.
		expect(a).toBeCloseTo(1, 2);
		expect(Math.abs(b)).toBeLessThan(0.01);
		expect(Math.abs(c)).toBeLessThan(0.01);
		expect(d).toBeCloseTo(1, 2);
		expect(Math.abs(e - 50)).toBeLessThan(1.5);
		expect(Math.abs(f - 20)).toBeLessThan(1.5);
	});

	await test.step('dragging the sheet pans instead of picking, and Esc cancels without closing the viewer', async () => {
		const before = await overlayMatrix(sheet);
		await viewer.getByRole('button', { name: /^Overlay options/ }).click();
		await viewer.getByRole('button', { name: 'Line up and adjust' }).click();
		await expect(viewer.locator('[data-overlay-setup="edit"]')).toBeVisible();
		await viewer.getByRole('button', { name: 'Line up with 2 points' }).click();
		await tapAt(page, sheet, 120, 140);
		await expect(marks).toHaveCount(1);
		const scroller = viewer.locator('[data-overlay-aligning]');
		const scrolledFrom = await scroller.evaluate((node) => node.scrollTop);
		const box = await sheet.boundingBox();
		await page.mouse.move(box!.x + 200, box!.y + 300);
		await page.mouse.down();
		await page.mouse.move(box!.x + 200, box!.y + 260, { steps: 4 });
		await page.mouse.move(box!.x + 200, box!.y + 220, { steps: 4 });
		await page.mouse.up();
		expect(await scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(scrolledFrom + 40);
		await expect(marks).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(guide).toHaveCount(0);
		await expect(marks).toHaveCount(0);
		await expect(sheet).toBeVisible();
		expect(await overlayMatrix(sheet)).toEqual(before);
	});

	await test.step('nudge fine and coarse; Cancel throws the draft away, Save keeps it', async () => {
		const before = await overlayMatrix(sheet);
		await viewer.getByRole('button', { name: 'Move right' }).click();
		expect((await overlayMatrix(sheet))[4] - before[4]).toBeCloseTo(1, 1);
		await viewer.getByRole('radio', { name: 'Coarse' }).click();
		await viewer.getByRole('button', { name: 'Move right' }).click();
		expect((await overlayMatrix(sheet))[4] - before[4]).toBeCloseTo(11, 1);
		await viewer.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(viewer.locator('[data-overlay-setup]')).toHaveCount(0);
		expect(await overlayMatrix(sheet)).toEqual(before);
		await viewer.getByRole('button', { name: /^Overlay options/ }).click();
		await viewer.getByRole('button', { name: 'Line up and adjust' }).click();
		await viewer.getByRole('button', { name: 'Move down' }).click();
		await viewer.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(viewer.locator('[data-overlay-row]')).toHaveCount(1);
		// Coarse was still on: the setup remembers it between overlays.
		expect((await overlayMatrix(sheet))[5] - before[5]).toBeCloseTo(10, 1);
	});

	await test.step('hide and remove from its row', async () => {
		await viewer.getByRole('button', { name: 'Hide overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(0);
		await viewer.getByRole('button', { name: 'Show overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(1);
		await viewer.getByRole('button', { name: /^Overlay options/ }).click();
		await viewer.getByRole('button', { name: 'Remove overlay' }).click();
		await expect(sheet.locator('[data-overlay-id]')).toHaveCount(0);
	});
});
