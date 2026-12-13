import { test, expect } from './support/fixtures';
import type { Locator } from '@playwright/test';
import { loginReusingSession } from './support/app';
import { letterPdf, openFreshSavedNote, serveWorkerLocally, uploadAndOpenPdf } from './support/pdf';

/**
 * Getting around a PDF: Ctrl+wheel zooms in 15% steps around the mouse, the zoom buttons step by
 * 25%, the percentage resets to fit-width, and closing the viewer remembers the page you were on.
 *
 * Written as a safety net for carving PdfViewer.tsx (zoom, scroll and layout moved into
 * sheet/useSheetViewport.ts, which the drawing editor shares). None of the other PDF journeys
 * zoom with the wheel or reopen a document.
 *
 * NOTE ON DATA: leaves an `[e2e]` note with a small PDF on it in the dev database. Dev only.
 */

async function settle(viewer: Locator): Promise<void> {
	await viewer.page().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

test('Ctrl+wheel and the zoom buttons step the zoom, and the viewer reopens on the same page', async ({ page, baseURL }) => {
	test.setTimeout(300_000);
	await serveWorkerLocally(page, new URL(baseURL ?? 'http://localhost:5173').origin);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const fileName = `zoom-${stamp}.pdf`;
	await openFreshSavedNote(page, `[e2e] pdf zoom ${stamp}`);
	const viewer = await uploadAndOpenPdf(page, fileName, letterPdf(4, `Zoom ${stamp}`));
	await expect(viewer.locator('[data-pdf-page="2"]')).toBeVisible({ timeout: 60_000 });
	const scroller = viewer.locator('[class*="_scroller_"]');
	const zoomValue = viewer.getByRole('button', { name: 'Fit to width' });
	await expect(zoomValue).toHaveText('100%');

	await test.step('Ctrl+wheel: one notch is one 15% step, around the mouse', async () => {
		const box = await scroller.boundingBox();
		expect(box).not.toBeNull();
		const x = box!.x + box!.width / 2;
		const y = box!.y + box!.height / 3;
		await page.mouse.move(x, y);
		// What's under the mouse before the zoom, as a fraction of the page it's on.
		const under = async (): Promise<{ page: number; fx: number; fy: number }> => viewer.evaluate((root, point) => {
			const host = Array.from(root.querySelectorAll<HTMLElement>('[data-pdf-page]')).find((element) => {
				const rect = element.getBoundingClientRect();
				return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
			});
			if (!host) return { page: 0, fx: 0, fy: 0 };
			const rect = host.getBoundingClientRect();
			return { page: Number(host.dataset.pdfPage), fx: (point.x - rect.left) / rect.width, fy: (point.y - rect.top) / rect.height };
		}, { x, y });
		const before = await under();
		await page.keyboard.down('Control');
		await page.mouse.wheel(0, -100);
		await page.keyboard.up('Control');
		await expect(zoomValue).toHaveText('115%');
		await settle(viewer);
		const after = await under();
		expect(after.page, 'the same page stays under the mouse').toBe(before.page);
		expect(Math.abs(after.fx - before.fx), 'the spot under the mouse stays put (x)').toBeLessThan(0.02);
		expect(Math.abs(after.fy - before.fy), 'the spot under the mouse stays put (y)').toBeLessThan(0.02);
		await page.keyboard.down('Control');
		await page.mouse.wheel(0, -100);
		await page.keyboard.up('Control');
		await expect(zoomValue).toHaveText('132%');
	});

	await test.step('the buttons step by 25%, and the percentage resets to fit-width', async () => {
		await viewer.getByRole('button', { name: 'Zoom in' }).click();
		await expect(zoomValue).toHaveText('165%');
		await viewer.getByRole('button', { name: 'Zoom out' }).click();
		await expect(zoomValue).toHaveText('132%');
		await zoomValue.click();
		await expect(zoomValue).toHaveText('100%');
		await expect(viewer.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
	});

	await test.step('closing remembers the page you were on', async () => {
		await settle(viewer);
		await scroller.evaluate((element) => {
			const target = element.querySelector<HTMLElement>('[data-pdf-page="3"]');
			if (target) element.scrollTop = target.offsetTop + 40;
		});
		await expect(viewer.getByText(/^Page 3 \/ 4$/)).toBeVisible();
		// The position is saved once scrolling has been still for half a second.
		await page.waitForTimeout(900);
		await viewer.getByRole('button', { name: 'Close' }).click();
		await expect(viewer).toHaveCount(0);
		await page.getByRole('button', { name: `Open: ${fileName}` }).first().click();
		const reopened = page.getByRole('dialog', { name: fileName });
		await expect(reopened.getByText(/^Page 3 \/ 4$/)).toBeVisible({ timeout: 60_000 });
	});
});
