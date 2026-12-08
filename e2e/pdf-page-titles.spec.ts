import { test, expect } from './support/fixtures';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Page titles from the PDF's own bookmarks (his ask, 2026-12-08): the bookmarks panel already listed
 * "E-101 Lighting Plan" and friends, but the page thumbnails and the overlay picker only said
 * "Page 2". Now a page nobody has named shows the PDF's title, a name given in the markup still
 * wins, and renaming starts from the title on show. The picking rule is unit-tested
 * (tests/pdf-outline-titles.test.js); this is the real viewer reading a real outline.
 */

// The last one is long on purpose: a select is as wide as its longest option.
const TITLES = ['E-101 Lighting Plan', 'E-201 Power Plan', 'M-101 MECHANICAL PLAN - LEVEL 1 - AREA A - NORTH WING EXPANSION'];

test('the PDF bookmark titles name the thumbnails and the overlay picker', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `titles-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] page titles ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(3, `Titles ${stamp}`, TITLES));

	await test.step('thumbnails show the titles', async () => {
		await viewer.getByRole('button', { name: 'Pages', exact: true }).click();
		for (const title of TITLES) await expect(viewer.getByRole('button', { name: title, exact: true })).toBeVisible({ timeout: 30_000 });
	});

	await test.step('a name given here wins, and clearing it brings the title back', async () => {
		await viewer.getByRole('button', { name: TITLES[0], exact: true }).click();
		const input = viewer.getByLabel('Rename page 1');
		await expect(input).toHaveValue(TITLES[0]);
		await input.fill('North wing lighting');
		await input.press('Enter');
		await expect(viewer.getByRole('button', { name: 'North wing lighting', exact: true })).toBeVisible();
		await viewer.getByRole('button', { name: 'North wing lighting', exact: true }).click();
		await viewer.getByLabel('Rename page 1').fill('');
		await viewer.getByLabel('Rename page 1').press('Enter');
		await expect(viewer.getByRole('button', { name: TITLES[0], exact: true })).toBeVisible();
	});

	await test.step('the overlay picker and the overlay row use them too', async () => {
		await viewer.getByRole('button', { name: /^Comments/ }).click();
		await viewer.getByRole('button', { name: 'Layers', exact: true }).click();
		const picker = viewer.getByLabel('Page to overlay');
		await expect(picker.locator('option')).toHaveText(['Page to overlay', `Page 2: ${TITLES[1]}`, `Page 3: ${TITLES[2]}`]);
		// The long title doesn't stretch the picker out of its panel.
		const [pickerBox, sectionBox] = await Promise.all([
			picker.boundingBox(),
			viewer.getByRole('region', { name: 'Sheet overlays' }).boundingBox(),
		]);
		expect(pickerBox!.x + pickerBox!.width).toBeLessThanOrEqual(sectionBox!.x + sectionBox!.width + 0.5);
		// Picking the page is enough: it goes straight to setup, and Add to layers puts it in the list.
		await picker.selectOption('2');
		await expect(viewer.locator('[data-overlay-setup="new"]')).toContainText(`Page 2: ${TITLES[1]}`);
		await viewer.getByRole('button', { name: 'Add to layers' }).click();
		await expect(viewer.locator('[data-overlay-row]')).toContainText(`Page 2: ${TITLES[1]}`);
	});
});
