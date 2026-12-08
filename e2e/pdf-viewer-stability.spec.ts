import { test, expect } from './support/fixtures';
import type { Locator } from '@playwright/test';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally } from './support/pdf';

/**
 * The PDF stays where it is on screen while the viewer's own furniture comes and goes.
 *
 * His report (2026-12-07, desktop): picking up the markup pencil pushed the PDF down a toolbar's
 * height, and opening Comments or Layers slid it half a panel to the left. Each of those is
 * measured here as the first page's position on screen before and after, which has to match.
 *
 * PDFs need pdf.js's worker. On localhost the dev server hands out the worker's URL on the public
 * dev origin, which a browser here won't run (cross-origin) or import (no CORS header), so this
 * spec serves that request from the local dev server instead (support/pdf.ts). pdf.js then runs it on the page
 * itself (its "fake worker" fallback): slower, and exactly the same rendering and layout.
 *
 * NOTE ON DATA: leaves an `[e2e]` note with a small PDF on it in the dev database. Dev only.
 */

type Box = { x: number; y: number };

/** Where page `number` is on screen, after two frames so any layout effect has had its say. */
async function pageAt(viewer: Locator, number: number): Promise<Box> {
	await viewer.page().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	const box = await viewer.locator(`[data-pdf-page="${number}"]`).boundingBox();
	expect(box, `page ${number} on screen`).not.toBeNull();
	return { x: Math.round(box!.x), y: Math.round(box!.y) };
}

async function expectStill(viewer: Locator, number: number, before: Box, what: string): Promise<void> {
	const after = await pageAt(viewer, number);
	expect.soft(Math.abs(after.x - before.x), `${what}: moved sideways (${before.x} -> ${after.x})`).toBeLessThanOrEqual(1);
	expect.soft(Math.abs(after.y - before.y), `${what}: moved up/down (${before.y} -> ${after.y})`).toBeLessThanOrEqual(1);
}

test('the PDF stays put when the markup toolbar and side panels open and close', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `stable-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] pdf stability ${stamp}`);

	const tab = page.locator('[role="tab"]:visible', { hasText: 'Documents' }).first();
	if (!(await tab.isVisible())) await page.locator('button[aria-label="Attachments dock"]:visible').first().click();
	await tab.click();
	await page.locator('input[type="file"][multiple]').first().setInputFiles({
		name: fileName,
		mimeType: 'application/pdf',
		buffer: letterPdf(4, `Stable ${stamp}`),
	});
	await expect(page.locator('button[aria-label="Rename document"]:visible')).toHaveCount(1, { timeout: 60_000 });
	await page.getByRole('button', { name: `Open: ${fileName}` }).first().click();
	const viewer = page.getByRole('dialog', { name: fileName });
	await expect(viewer.locator('[data-pdf-page="2"]')).toBeVisible({ timeout: 60_000 });
	const markupButton = viewer.getByRole('button', { name: 'Markup', exact: true });
	await expect(markupButton).toBeVisible({ timeout: 30_000 });

	// Part-way down the document, so there is scroll both ways.
	await viewer.locator('[class*="_scroller_"]').evaluate((scroller) => {
		scroller.scrollTop = 600;
	});
	const page1 = await pageAt(viewer, 1);

	await test.step('markup toolbar', async () => {
		await markupButton.click();
		await expect(viewer.getByRole('button', { name: 'Done' })).toBeVisible();
		await expectStill(viewer, 1, page1, 'toolbar opening');
		// Switching tools brings the options row in and out.
		for (const tool of ['Pen', 'Select', 'Highlighter']) {
			const button = viewer.getByRole('button', { name: tool, exact: true }).first();
			if (await button.isVisible().catch(() => false)) {
				await button.click();
				await expectStill(viewer, 1, page1, `switching to ${tool}`);
			}
		}
		await markupButton.click();
		await expect(viewer.getByRole('button', { name: 'Done' })).toHaveCount(0);
		await expectStill(viewer, 1, page1, 'toolbar closing');
	});

	await test.step('comments and layers panel', async () => {
		const comments = viewer.getByRole('button', { name: /^Comments/ });
		await comments.click();
		await expect(comments).toHaveAttribute('aria-pressed', 'true');
		await expectStill(viewer, 1, page1, 'comments opening');
		await viewer.getByRole('button', { name: 'Layers', exact: true }).click();
		await expectStill(viewer, 1, page1, 'layers tab');
		await viewer.getByRole('button', { name: 'Layers', exact: true }).click();
		await expectStill(viewer, 1, page1, 'panel closing');
	});

	await test.step('page panel', async () => {
		const pagesButton = viewer.getByRole('button', { name: 'Pages', exact: true });
		await pagesButton.click();
		await expect(pagesButton).toHaveAttribute('aria-pressed', 'true');
		await expectStill(viewer, 1, page1, 'page panel opening');
		await pagesButton.click();
		await expectStill(viewer, 1, page1, 'page panel closing');
	});

	await test.step('everything at once, then nothing', async () => {
		await markupButton.click();
		await viewer.getByRole('button', { name: /^Comments/ }).click();
		await viewer.getByRole('button', { name: 'Pages', exact: true }).click();
		await expectStill(viewer, 1, page1, 'toolbar + both panels');
		await viewer.getByRole('button', { name: 'Pages', exact: true }).click();
		await viewer.getByRole('button', { name: /^Comments/ }).click();
		await markupButton.click();
		await expectStill(viewer, 1, page1, 'all closed again');
	});
});
