import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Placing symbols (his ask, 2026-12-08): the picked shape rides under the mouse, a Space TAP turns
 * it 90° (a Space HOLD with a drag is still the hand tool), a click puts it down as shown, and the
 * tool bar's Turn button does the same for a phone. With the select tool, Space turns the selected
 * symbol. Placed symbols carry their turn as `rotate(<deg> ...)` on their group.
 */

test('a symbol follows the mouse, turns with Space or the Turn button, and goes down as shown', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	await openFreshSavedNote(page, `[e2e] symbol placing ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, `symbols-${stamp}.pdf`, letterPdf(2, `Symbols ${stamp}`));
	const sheet = viewer.locator('[data-pdf-page="1"]');
	const turned = (degrees: number) => sheet.locator(`g[transform^="rotate(${degrees} "]`);
	const turnButton = viewer.locator('[data-symbol-rotate]');
	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Symbol', exact: true }).first().click();
	const box = await sheet.boundingBox();
	const at = { x: box!.x + 200, y: box!.y + 260 };

	await test.step('the shape rides under the mouse before anything is placed', async () => {
		await expect(turnButton).toHaveAttribute('data-symbol-rotate', '0');
		await page.mouse.move(at.x, at.y);
		await page.mouse.move(at.x + 4, at.y + 4);
		await expect(sheet.locator('svg svg')).toHaveCount(1);
	});

	await test.step('a Space tap turns it, and a click puts it down turned', async () => {
		await page.keyboard.press('Space');
		await expect(turnButton).toHaveAttribute('data-symbol-rotate', '90');
		await page.mouse.move(at.x + 6, at.y + 6);
		await expect(turned(90)).toHaveCount(1);
		await page.mouse.click(at.x + 6, at.y + 6);
		// The placed one plus the preview of the next, which stays under the mouse.
		await expect(turned(90)).toHaveCount(2);
		// Off the page the preview goes, and what's left is the one that was placed.
		await page.mouse.move(box!.x - 40, box!.y + 260);
		await expect(turned(90)).toHaveCount(1);
	});

	await test.step('Space held with a drag is the hand tool, not a turn', async () => {
		const scroller = viewer.locator('[data-markup-tool]');
		const from = await scroller.evaluate((node) => node.scrollTop);
		await page.keyboard.down('Space');
		await page.mouse.move(at.x, at.y + 200);
		await page.mouse.down();
		await page.mouse.move(at.x, at.y + 150, { steps: 4 });
		await page.mouse.move(at.x, at.y + 100, { steps: 4 });
		await page.mouse.up();
		await page.keyboard.up('Space');
		expect(await scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(from + 50);
		await expect(turnButton).toHaveAttribute('data-symbol-rotate', '90');
	});

	await test.step('the Turn button turns the next one too (the phone way)', async () => {
		await turnButton.click();
		await expect(turnButton).toHaveAttribute('data-symbol-rotate', '180');
		// Space with the Turn button still focused turns once, not twice.
		await page.keyboard.press('Space');
		await expect(turnButton).toHaveAttribute('data-symbol-rotate', '270');
	});

	await test.step('with the select tool, Space turns the selected symbol', async () => {
		await viewer.getByRole('button', { name: 'Select', exact: true }).first().click();
		const placed = turned(90).first();
		const placedBox = await placed.boundingBox();
		await page.mouse.click(placedBox!.x + placedBox!.width / 2, placedBox!.y + placedBox!.height / 2);
		await page.keyboard.press('Space');
		await expect(turned(180).first()).toBeVisible();
		await expect(turned(90)).toHaveCount(0);
	});

	await test.step('pick it up, turn it with Space mid-drag, put it down', async () => {
		const placedBox = await turned(180).first().boundingBox();
		const grab = { x: placedBox!.x + placedBox!.width / 2, y: placedBox!.y + placedBox!.height / 2 };
		await page.mouse.move(grab.x, grab.y);
		await page.mouse.down();
		await page.mouse.move(grab.x + 30, grab.y + 10, { steps: 4 });
		await page.keyboard.press('Space');
		await page.mouse.move(grab.x + 60, grab.y + 20, { steps: 4 });
		await page.mouse.up();
		const moved = await turned(270).first().boundingBox();
		expect(moved).not.toBeNull();
		await expect(turned(180)).toHaveCount(0);
		expect(moved!.x).toBeGreaterThan(placedBox!.x + 40);
	});
});
