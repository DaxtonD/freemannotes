import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * The circuit quick count (his ask, 2026-12-10): drag a box over a room on an electrical plan and
 * get its circuit labels, sorted and counted, grouped by shared neutral. A label outside the box
 * stays out, a label seen twice counts once, and tapping a circuit gives it its own neutral.
 */

const LETTER = { width: 612, height: 792 };
const ROOM = [
	{ text: 'PP-101:4', x: 120, y: 480 },
	{ text: 'PP-101:2', x: 220, y: 470 },
	{ text: 'PP-101:6', x: 140, y: 420 },
	{ text: 'PP-101:4', x: 230, y: 410 },
];
const ELSEWHERE = { text: 'PP-101:30', x: 450, y: 150 };

test('dragging a box over a room lists its circuits, grouped by shared neutral', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	await openFreshSavedNote(page, `[e2e] circuit count ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, `circuits-${stamp}.pdf`, letterPdf(1, `Circuits ${stamp}`, [], [...ROOM, ELSEWHERE]));
	const sheet = viewer.locator('[data-pdf-page="1"]');
	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Count circuits', exact: true }).first().click();
	const box = await sheet.boundingBox();
	const onScreen = (x: number, y: number) => ({
		x: box!.x + (x / LETTER.width) * box!.width,
		y: box!.y + ((LETTER.height - y) / LETTER.height) * box!.height,
	});
	const card = viewer.getByRole('region', { name: 'Circuits in this area' });

	await test.step('the box counts what is inside it and nothing else', async () => {
		const from = onScreen(90, 520);
		const to = onScreen(330, 380);
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
		await page.mouse.move(to.x, to.y);
		await page.mouse.up();
		await expect(card).toContainText('3 circuits from 4 labels');
		await expect(card.locator('li')).toHaveText(['PP-101:2, 4, 6, N']);
		await expect(card).not.toContainText('PP-101:30');
	});

	await test.step('a circuit with its own neutral stands alone', async () => {
		await card.getByRole('button', { name: /PP-101:6/ }).click();
		await expect(card.locator('li')).toHaveText(['PP-101:2, 4, N', 'PP-101:6, N']);
	});

	await test.step('single phase pairs them, and Esc puts the count away', async () => {
		await card.getByRole('button', { name: 'Three phase' }).click();
		await card.getByRole('button', { name: /PP-101:6/ }).click();
		await card.getByRole('button', { name: 'Single phase' }).click();
		await expect(card.locator('li')).toHaveText(['PP-101:2, 4, N', 'PP-101:6, N']);
		await page.keyboard.press('Escape');
		await expect(card).toHaveCount(0);
	});
});
