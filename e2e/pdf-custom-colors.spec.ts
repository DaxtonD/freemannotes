import { test, expect } from './support/fixtures';
import type { Locator } from '@playwright/test';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Custom colours in the markup tool bar and on layers (his ask, 2026-12-08: "Some people are
 * picky - they need bright yellow for lighting"). The custom slot opens the app's own colour
 * picker (since 2026-12-11, not the browser's native dialog): type the hex, press Apply.
 */

async function pickCustom(swatch: Locator, color: string): Promise<void> {
	const page = swatch.page();
	const slot = await swatch.getAttribute('data-custom-color');
	const picker = page.locator(`[data-markup-color-picker="${slot}"]`);
	if (!(await picker.isVisible())) await swatch.click();
	await expect(picker).toBeVisible();
	await picker.getByLabel('Hex color').fill(color);
	await picker.getByRole('button', { name: 'Apply' }).click();
	await expect(picker).toHaveCount(0);
}

test('the pen and a layer take a custom colour, and the slot remembers it', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	await openFreshSavedNote(page, `[e2e] custom colours ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, `colours-${stamp}.pdf`, letterPdf(1, `Colours ${stamp}`));
	const sheet = viewer.locator('[data-pdf-page="1"]');
	await viewer.getByRole('button', { name: 'Markup', exact: true }).click();
	await viewer.getByRole('button', { name: 'Pen', exact: true }).first().click();
	const penCustom = viewer.locator('[data-custom-color="pen"]');

	await test.step('a custom pen colour draws in that colour', async () => {
		await pickCustom(penCustom, '#ffd400');
		await expect(penCustom).toHaveAttribute('aria-checked', 'true');
		const box = await sheet.boundingBox();
		await page.mouse.move(box!.x + 150, box!.y + 300);
		await page.mouse.down();
		for (let step = 1; step <= 8; step += 1) await page.mouse.move(box!.x + 150 + step * 20, box!.y + 300 + step * 5);
		await page.mouse.up();
		await expect(sheet.locator('[stroke="#ffd400"]').first()).toBeVisible();
	});

	await test.step('the slot keeps it: a palette colour, then one tap back to the custom one', async () => {
		await viewer.getByRole('radio', { name: 'Color 1', exact: true }).click();
		await expect(penCustom).toHaveAttribute('aria-checked', 'false');
		await penCustom.click();
		await expect(penCustom).toHaveAttribute('aria-checked', 'true');
		await expect(penCustom).toHaveCSS('background-color', 'rgb(255, 212, 0)');
	});

	await test.step('a layer takes a custom colour, and the pen follows the layer being drawn on', async () => {
		await viewer.getByRole('button', { name: 'Layers', exact: true }).click();
		await viewer.getByRole('button', { name: 'Options for Base' }).click();
		await pickCustom(viewer.locator('[data-custom-color="layer"]'), '#00c2ff');
		await expect(viewer.locator('[data-custom-color="layer"]')).toHaveAttribute('aria-checked', 'true');
		await expect(penCustom).toHaveCSS('background-color', 'rgb(0, 194, 255)');
		await expect(penCustom).toHaveAttribute('aria-checked', 'true');
	});
});
