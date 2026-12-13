import type { Locator, Page } from '@playwright/test';
import { ensureWritableWorkspace } from './app';
import { expect } from './fixtures';

// Shared by the PDF viewer specs: a real PDF built in memory, the pdf.js worker served so it runs
// on localhost, a fresh saved note to attach it to, and opening it in the viewer.
//
// NOTE ON DATA: every spec using these leaves an `[e2e]` note with a small PDF on it in the dev
// database. Dev only.

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
const EDITOR_SAVE = '[class*="bottomDockRightActions"] button';

/**
 * A real PDF of `pages` Letter pages, with a correct cross-reference table. `outline` gives it its
 * own bookmarks, one per page in order, the way a plan set exported from Revit or Bluebeam has a
 * "E-101 Lighting Plan" entry per sheet. Titles go in as PDF literal strings: no brackets or slashes.
 * `marks` puts small text at points on every page (PDF points, origin bottom left), like the
 * circuit tags beside receptacles on an electrical plan. A mark with a `page` goes on that page only.
 */
export function letterPdf(pages: number, label: string, outline: readonly string[] = [], marks: ReadonlyArray<{ text: string; x: number; y: number; page?: number }> = []): Buffer {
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
		const content = `BT /F1 36 Tf 72 700 Td (${label} page ${index + 1}) Tj ET${marks.filter((mark) => !mark.page || mark.page === index + 1).map((mark) => ` BT /F1 10 Tf ${mark.x} ${mark.y} Td (${mark.text}) Tj ET`).join('')}`;
		const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
		kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${stream} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
	}
	objects[1] = `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`;
	const titles = outline.slice(0, pages);
	if (titles.length > 0) {
		const root = add('OUTLINES');
		const first = objects.length + 1;
		titles.forEach((title, index) => {
			const id = first + index;
			const siblings = `${index > 0 ? ` /Prev ${id - 1} 0 R` : ''}${index < titles.length - 1 ? ` /Next ${id + 1} 0 R` : ''}`;
			add(`<< /Title (${title}) /Parent ${root} 0 R /Dest [${kids[index]} 0 R /Fit]${siblings} >>`);
		});
		objects[root - 1] = `<< /Type /Outlines /First ${first} 0 R /Last ${first + titles.length - 1} 0 R /Count ${titles.length} >>`;
		objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${root} 0 R >>`;
	}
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
export async function serveWorkerLocally(page: Page, localOrigin: string): Promise<void> {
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

export async function openFreshSavedNote(page: Page, title: string): Promise<void> {
	await ensureWritableWorkspace(page);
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

/** Attach `pdf` to the open note as `fileName` and open it in the viewer. Returns the viewer. */
export async function uploadAndOpenPdf(page: Page, fileName: string, pdf: Buffer): Promise<Locator> {
	const tab = page.locator('[role="tab"]:visible', { hasText: 'Documents' }).first();
	if (!(await tab.isVisible())) await page.locator('button[aria-label="Attachments dock"]:visible').first().click();
	await tab.click();
	await page.locator('input[type="file"][multiple]').first().setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: pdf });
	await expect(page.locator('button[aria-label="Rename document"]:visible')).toHaveCount(1, { timeout: 60_000 });
	await page.getByRole('button', { name: `Open: ${fileName}` }).first().click();
	const viewer = page.getByRole('dialog', { name: fileName });
	await expect(viewer.locator('[data-pdf-page="1"]')).toBeVisible({ timeout: 60_000 });
	return viewer;
}
