import { test, expect } from './support/fixtures';
import type { Page, Locator } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * The PDF stays where it is on screen while the viewer's own furniture comes and goes.
 *
 * His report (2026-12-07, desktop): picking up the markup pencil pushed the PDF down a toolbar's
 * height, and opening Comments or Layers slid it half a panel to the left. Each of those is
 * measured here as the first page's position on screen before and after, which has to match.
 *
 * PDFs need pdf.js's worker. On localhost the dev server hands out the worker's URL on the public
 * dev origin, which a browser here won't run (cross-origin) or import (no CORS header), so this
 * file serves that request from the local dev server instead. pdf.js then runs it on the page
 * itself (its "fake worker" fallback): slower, and exactly the same rendering and layout.
 *
 * NOTE ON DATA: leaves an `[e2e]` note with a small PDF on it in the dev database. Dev only.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
const EDITOR_SAVE = '[class*="bottomDockRightActions"] button';

/** A real PDF of `pages` Letter pages, with a correct cross-reference table. */
function letterPdf(pages: number, label: string): Buffer {
	const objects: string[] = [];
	const add = (body: string): number => {
		objects.push(body);
		return objects.length;
	};
	add('<< /Type /Catalog /Pages 2 0 R >>');
	add('PAGES');
	const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
	const kids: number[] = [];
	for (let index = 0; index < pages; index += 1) {
		const content = `BT /F1 36 Tf 72 700 Td (${label} page ${index + 1}) Tj ET`;
		const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
		kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${stream} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
	}
	objects[1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`;
	let out = '%PDF-1.4\n';
	const offsets: number[] = [];
	objects.forEach((body, index) => {
		offsets.push(out.length);
		out += `${index + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xrefAt = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
	out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
	return Buffer.from(out, 'latin1');
}

/**
 * Serve dev-server module requests aimed at the public dev origin (pdf.js's worker, and the Vite
 * client it imports) from the local dev server, with a CORS header so pdf.js can import them.
 */
async function serveWorkerLocally(page: Page, localOrigin: string): Promise<void> {
	const isDevModule = (url: URL): boolean => url.origin !== localOrigin
		&& (url.pathname.startsWith('/@') || url.pathname.startsWith('/node_modules/') || url.pathname.startsWith('/src/'));
	await page.route(isDevModule, async (route) => {
		const requested = new URL(route.request().url());
		const local = new URL(requested.pathname + requested.search, localOrigin);
		const response = await route.fetch({ url: local.toString() });
		await route.fulfill({
			response,
			headers: { ...response.headers(), 'access-control-allow-origin': '*' },
		});
	});
}

async function openFreshSavedNote(page: Page, title: string): Promise<void> {
	await page.locator('.top-action-primary').click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	await page.locator(EDITOR_TITLE).fill(title);
	await page.locator(EDITOR_BODY).click();
	await page.keyboard.type('a pdf to mark up');
	await page.locator(EDITOR_SAVE).last().click();
	await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	const card = page.locator('[class*="_card_"]').filter({ hasText: title });
	await expect(card).toBeVisible({ timeout: 30_000 });
	// Attaching needs the server to know the note; its search finding it is the sign that it does.
	await expect.poll(async () => {
		const response = await page.request.get(`/api/search?q=${encodeURIComponent(title)}`);
		const body = await response.json() as { results: unknown[] };
		return body.results.length;
	}, { timeout: 120_000 }).toBeGreaterThan(0);
	await card.click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
}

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
