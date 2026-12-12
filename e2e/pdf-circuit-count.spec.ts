import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * The circuit quick count (his ask, 2026-12-10): pick part of an electrical plan and get its
 * circuit labels sorted, counted and grouped by shared neutral, with a table per power source on
 * the sheet. A box, a shape tapped out point by point, and a tap on a label to put it in or take
 * it out, because real prints are too congested for one rectangle.
 */

const LETTER = { width: 612, height: 792 };
const ROOM = [
	{ text: 'PP-101:4', x: 120, y: 480 },
	{ text: 'PP-101:2', x: 220, y: 470 },
	{ text: 'PP-101:6', x: 140, y: 420 },
	{ text: 'PP-101:4', x: 230, y: 410 },
	{ text: '2M:9', x: 180, y: 450 },
];
const ELSEWHERE = [
	{ text: 'PP-101:30', x: 450, y: 640 },
	{ text: 'PP-101:32', x: 470, y: 590 },
];

test('picking an area lists its circuits, puts a table per panel on the sheet, and takes taps', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	await openFreshSavedNote(page, `[e2e] circuit count ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, `circuits-${stamp}.pdf`, letterPdf(1, `Circuits ${stamp}`, [], [...ROOM, ...ELSEWHERE]));
	const sheet = viewer.locator('[data-pdf-page="1"]');
	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Count circuits', exact: true }).first().click();
	const box = await sheet.boundingBox();
	const onScreen = (x: number, y: number) => ({
		x: box!.x + (x / LETTER.width) * box!.width,
		y: box!.y + ((LETTER.height - y) / LETTER.height) * box!.height,
	});
	const card = viewer.getByRole('region', { name: 'Circuits in this area' });
	const tables = sheet.locator('[class*="textTable"]');

	await test.step('a box counts what is inside it, with a table per power source', async () => {
		const from = onScreen(90, 520);
		const to = onScreen(330, 380);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
		await page.mouse.move(to.x, to.y);
		await page.mouse.up();
		await expect(card).toContainText('4 circuits from 5 labels');
		await expect(card.locator('li')).toHaveText(['2M:9, N', 'PP-101:2, 4, 6, N']);
		await expect(tables).toHaveCount(2);
		await expect(tables.filter({ hasText: '2M' })).toHaveCount(1);
	});

	await test.step('the tables follow the card, and can be taken away', async () => {
		await card.getByRole('button', { name: /PP-101:6/ }).click();
		await expect(card.locator('li')).toHaveText(['2M:9, N', 'PP-101:2, 4, N', 'PP-101:6, N']);
		await expect(tables.filter({ hasText: 'PP-101' })).toContainText('6, N');
		await card.getByRole('button', { name: 'Remove the tables' }).click();
		await expect(tables).toHaveCount(0);
		await card.getByRole('button', { name: 'Add tables to the sheet' }).click();
		await expect(tables).toHaveCount(2);
	});

	await test.step('tapping a label takes it out, and tapping it again puts it back', async () => {
		const label = onScreen(184, 453);
		await page.mouse.click(label.x, label.y);
		await expect(card).toContainText('3 circuits from 4 labels');
		await expect(tables).toHaveCount(1);
		await page.mouse.click(label.x, label.y);
		await expect(card).toContainText('4 circuits from 5 labels');
	});

	await test.step('a shape tapped out point by point picks just what is inside it', async () => {
		for (const [x, y] of [[430, 665], [540, 665], [540, 625], [430, 625]]) {
			const at = onScreen(x, y);
			await page.mouse.click(at.x, at.y);
		}
		await expect(card).toContainText('Shape: 4 points');
		await page.keyboard.press('Enter');
		await expect(card).toContainText('1 circuits from 1 labels');
		await expect(card.locator('li')).toHaveText(['PP-101:30, N']);
	});

	await test.step('"Add more areas" adds a box to what is picked, no Shift needed (phones have none)', async () => {
		await card.getByRole('button', { name: 'Add more areas' }).click();
		const from = onScreen(90, 520);
		const to = onScreen(330, 380);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y);
		await page.mouse.up();
		await expect(card).toContainText('5 circuits from 6 labels');
	});

	await test.step('the card folds down to its title, and Esc puts the count away', async () => {
		await card.getByRole('button', { name: 'Fold the card down' }).click();
		await expect(card.locator('li')).toHaveCount(0);
		await card.getByRole('button', { name: 'Open the card' }).click();
		await expect(card.locator('li')).not.toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(card).toHaveCount(0);
	});
});

test('a sheet overlaid on the page counts too, unless switched off', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	await openFreshSavedNote(page, `[e2e] circuit count overlay ${stamp}`);
	// Power on page 1, lighting on page 2. Both Letter, so the overlay starts exactly on top.
	const marks = [{ text: 'PP-101:2', x: 150, y: 600, page: 1 }, { text: 'LP-1:7', x: 220, y: 610, page: 2 }];
	const viewer = await uploadAndOpenPdf(page, `circuit-overlay-${stamp}.pdf`, letterPdf(2, `Overlay count ${stamp}`, [], marks));
	const sheet = viewer.locator('[data-pdf-page="1"]');
	await viewer.getByRole('button', { name: /^Comments/ }).click();
	await viewer.getByRole('button', { name: 'Layers', exact: true }).click();
	await viewer.getByLabel('Page to overlay').selectOption('2');
	await expect(sheet.locator('[data-overlay-id] canvas')).toHaveCount(1, { timeout: 30_000 });
	await viewer.locator('[data-overlay-setup]').getByRole('button', { name: 'Add to layers' }).click();
	await expect(viewer.locator('[data-overlay-row]')).toHaveCount(1);

	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Count circuits', exact: true }).first().click();
	const box = await sheet.boundingBox();
	const onScreen = (x: number, y: number) => ({
		x: box!.x + (x / LETTER.width) * box!.width,
		y: box!.y + ((LETTER.height - y) / LETTER.height) * box!.height,
	});
	const card = viewer.getByRole('region', { name: 'Circuits in this area' });
	const from = onScreen(100, 650);
	const to = onScreen(330, 570);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(to.x, to.y);
	await page.mouse.up();
	await expect(card).toContainText('2 circuits from 2 labels');
	await expect(card.locator('li')).toHaveText(['LP-1:7, N', 'PP-101:2, N']);
	const switchOverlays = card.getByRole('checkbox', { name: /Count the overlaid sheets too/ });
	await expect(switchOverlays).toBeChecked();
	await switchOverlays.uncheck();
	await expect(card).toContainText('1 circuits from 1 labels');
	await expect(card.locator('li')).toHaveText(['PP-101:2, N']);
	// Back on for whoever counts next on this device.
	await switchOverlays.check();
	await expect(card).toContainText('2 circuits from 2 labels');
});
