import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * Renaming an attached document and an attached image, then finding each by its new name.
 *
 * The rename goes through the real buttons and dialog in the editor's attachments sheet; the
 * search goes to the server's own /api/search, so this checks the name was stored where search
 * reads it, not just drawn on this screen.
 *
 * Also pinned down here, from his first try of 1.30.0 on desktop:
 * - using the dialog must not close the attachments flyout behind it;
 * - a drag-select in the name field that ends over the dimmed backdrop must not close the dialog;
 * - the new name must still be there AFTER the server has confirmed it, in the flyout and in the
 *   sidebar's Documents view, not only in the instant before (that version showed it, then lost it
 *   to a list fetched before the rename landed);
 * - a PDF open in the viewer takes a rename made elsewhere without reloading under its reader.
 *
 * NOTE ON DATA: like note-persistence.spec.ts, this leaves `[e2e]` notes behind in the dev
 * database, with a small text file, a tiny PDF and a 1x1 image on them. Dev only, never production.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
/** New note: discard (X) then save; the last one is save (or close, on a saved note). See note-persistence.spec.ts. */
const EDITOR_SAVE = '[class*="editorActions"] button';
/** A 1x1 PNG: the smallest thing the server's image pipeline will accept. */
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A real one-page PDF, built with a correct cross-reference table so every reader takes it. */
function tinyPdf(text: string): Buffer {
	const content = `BT /F1 18 Tf 24 100 Td (${text}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	];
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

type SearchResponse = {
	results: Array<{
		docId: string;
		documentMatches?: Array<{ document: { id: string; fileName: string; originalFileName?: string } }>;
		imageMatches?: Array<{ id: string; fileName: string }>;
	}>;
};

async function search(page: Page, query: string): Promise<SearchResponse> {
	const response = await page.request.get(`/api/search?q=${encodeURIComponent(query)}`);
	expect(response.ok()).toBe(true);
	return response.json() as Promise<SearchResponse>;
}

async function openAttachmentsTab(page: Page, tab: 'Documents' | 'Images'): Promise<void> {
	const tabButton = page.locator('[role="tab"]:visible', { hasText: tab }).first();
	if (!(await tabButton.isVisible())) {
		await page.locator('button[aria-label="Attachments dock"]:visible').first().click();
	}
	await tabButton.click();
}

/** A saved note the server already knows about, open in the editor. */
async function openFreshSavedNote(page: Page, title: string): Promise<void> {
	await page.locator('.top-action-primary').click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	await page.locator(EDITOR_TITLE).fill(title);
	await page.locator(EDITOR_BODY).click();
	await page.keyboard.type('attachments to rename');
	await page.locator(EDITOR_SAVE).last().click();
	await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	const card = page.locator('[class*="_card_"]').filter({ hasText: title });
	await expect(card).toBeVisible({ timeout: 30_000 });
	// The card shows from this device's own copy at once; attaching needs the server to have
	// the note (until then it answers 403 and the upload waits in the queue, as it should).
	// Server search finding the note is the observable sign that it does.
	await expect.poll(async () => (await search(page, title)).results.length, { timeout: 120_000 }).toBeGreaterThan(0);
	await card.click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
}

/**
 * Rename through the dialog the way a person does on desktop: click into the field, drag-select
 * its text past the dialog's edge, type, Save. Waits for the server to have taken it.
 */
async function renameVia(page: Page, buttonName: string, newName: string): Promise<void> {
	await page.locator(`button[aria-label="${buttonName}"]:visible`).first().click();
	const dialog = page.getByRole('dialog', { name: buttonName });
	await expect(dialog).toBeVisible();
	const field = dialog.getByRole('textbox', { name: 'Name' });

	// Pressing inside the dialog leaves the flyout behind it open. Its open class, not mere
	// visibility: a flyout sliding shut is still "visible" for a moment.
	const openFlyout = page.locator('aside[class*="mediaFlyoutOpen"]');
	await expect(openFlyout).toHaveCount(1);
	await field.click();
	await expect(openFlyout).toHaveCount(1);

	// A drag-select that runs off the dialog and lets go over the backdrop is a selection, not a
	// click on the backdrop.
	const box = (await field.boundingBox())!;
	await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x - 60, box.y + box.height + 80, { steps: 6 });
	await page.mouse.up();
	await expect(dialog).toBeVisible();
	await expect(openFlyout).toHaveCount(1);

	await field.fill(newName);
	const renamed = page.waitForResponse((response) => response.request().method() === 'PATCH' && response.ok());
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
	await renamed;
}

test('rename an attached document and image, and find them by their new names', async ({ page }) => {
	test.setTimeout(300_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const stamp = Date.now().toString(36);
	const title = `[e2e] rename ${stamp}`;
	const documentFile = `minutes-${stamp}.txt`;
	await openFreshSavedNote(page, title);

	let docId = '';
	await test.step('rename a document', async () => {
		await openAttachmentsTab(page, 'Documents');
		await page.locator('input[type="file"][multiple]').first().setInputFiles({
			name: documentFile,
			mimeType: 'text/plain',
			buffer: Buffer.from(`Minutes of the meeting, ${stamp}.`),
		});
		// Renaming waits for the upload to land: a queued upload has no server record to name.
		await expect(page.locator('button[aria-label="Rename document"]:visible')).toHaveCount(1, { timeout: 60_000 });
		await renameVia(page, 'Rename document', `Board minutes ${stamp}`);

		// Still the new name once the server has confirmed it and the list has been fetched again,
		// with the file's own extension kept, and the old name gone.
		await expect(page.getByText(`Board minutes ${stamp}.txt`).first()).toBeVisible();
		await page.waitForResponse((response) => response.url().includes('/api/note-documents?docId=') && response.ok(), { timeout: 15_000 }).catch(() => undefined);
		await expect(page.getByText(`Board minutes ${stamp}.txt`).first()).toBeVisible();
		await expect(page.getByText(documentFile, { exact: true })).toHaveCount(0);

		// Stored, and searchable by the new name and by the original file name.
		await expect.poll(async () => {
			const found = await search(page, `Board minutes ${stamp}`);
			return found.results.flatMap((result) => result.documentMatches ?? []).map((match) => match.document.fileName);
		}, { timeout: 30_000 }).toContain(`Board minutes ${stamp}.txt`);
		const byOriginal = await search(page, `minutes-${stamp}`);
		const match = byOriginal.results.find((result) => (result.documentMatches ?? []).length > 0);
		expect(match?.documentMatches?.[0].document.originalFileName).toBe(documentFile);
		docId = match?.docId ?? '';
	});

	await test.step('rename an image', async () => {
		expect(docId).toBeTruthy();
		// Straight to the API: the photo dialog is its own journey. The server refuses a write
		// without a same-origin Origin header, which a browser adds and a test request doesn't.
		const upload = await page.request.post('/api/note-media', {
			headers: { Origin: new URL(page.url()).origin },
			multipart: {
				docId,
				file: { name: 'Image 1.png', mimeType: 'image/png', buffer: TINY_PNG },
			},
		});
		expect(upload.ok(), `${upload.status()} ${await upload.text()}`).toBe(true);
		await openAttachmentsTab(page, 'Images');
		await expect(page.locator('button[aria-label="Rename image"]:visible')).toHaveCount(1, { timeout: 30_000 });
		await renameVia(page, 'Rename image', `Front door ${stamp}`);
		await page.waitForResponse((response) => response.url().includes('/api/note-media?docId=') && response.ok(), { timeout: 15_000 }).catch(() => undefined);
		await expect(page.getByText(`Front door ${stamp}`).first()).toBeVisible();

		await expect.poll(async () => {
			const found = await search(page, `Front door ${stamp}`);
			return found.results.flatMap((result) => result.imageMatches ?? []).map((image) => image.fileName);
		}, { timeout: 30_000 }).toContain(`Front door ${stamp}.png`);
	});

	await test.step("the sidebar's Documents view shows the new name", async () => {
		// Fold the attachments flyout away first; open, it sits over the editor's close button.
		await page.locator('[data-note-editor-media-dock-trigger="true"]:visible').first().click();
		await expect(page.locator('aside[class*="mediaFlyoutOpen"]')).toHaveCount(0);
		await page.locator(EDITOR_SAVE).last().click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
		await page.locator('[data-sidebar-entry="documents"] > button.app-sidebar-link').click();
		await expect(page.getByText(`Board minutes ${stamp}.txt`).first()).toBeVisible({ timeout: 30_000 });
		await expect(page.getByText(documentFile, { exact: true })).toHaveCount(0);
	});
});

test('a PDF open in the viewer takes a rename made elsewhere, without reloading', async ({ page }) => {
	test.setTimeout(300_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const stamp = Date.now().toString(36);
	const originalName = `document-${stamp}.pdf`;
	const newName = `wiringplan-${stamp}`;
	await openFreshSavedNote(page, `[e2e] open pdf rename ${stamp}`);

	await openAttachmentsTab(page, 'Documents');
	await page.locator('input[type="file"][multiple]').first().setInputFiles({
		name: originalName,
		mimeType: 'application/pdf',
		buffer: tinyPdf(`Wiring ${stamp}`),
	});
	await expect(page.locator('button[aria-label="Rename document"]:visible')).toHaveCount(1, { timeout: 60_000 });
	await page.getByRole('button', { name: `Open: ${originalName}` }).first().click();
	const viewer = page.getByRole('dialog', { name: originalName });
	// The real viewer, not the "loading" placeholder shown while its code arrives (same role, same
	// name): only the real one has the download/share menu in its header.
	await expect(viewer.locator('button[aria-label="Download or share"], button[aria-label="Download"]').first()).toBeVisible({ timeout: 30_000 });
	// Mark the viewer's own element. If the rename made it remount (and reload the PDF under
	// whoever is marking it up), the mark is gone.
	await viewer.evaluate((element) => element.setAttribute('data-e2e-same-viewer', 'yes'));

	// Somebody else renames it: straight to the server, not through this device's rename queue, so
	// the only way this screen can learn of it is the server's broadcast.
	const documentId = await page.evaluate(async (name) => {
		const response = await fetch(`/api/search?q=${encodeURIComponent(name)}`, { credentials: 'include' });
		const body = await response.json() as SearchResponse;
		return body.results.flatMap((result) => result.documentMatches ?? []).find((match) => match.document.fileName === name)?.document.id ?? '';
	}, originalName);
	expect(documentId).toBeTruthy();
	const renamed = await page.request.patch(`/api/note-documents/${documentId}`, {
		headers: { Origin: new URL(page.url()).origin, 'Content-Type': 'application/json' },
		data: { name: newName },
	});
	expect(renamed.ok(), `${renamed.status()} ${await renamed.text()}`).toBe(true);
	const body = await renamed.json() as { document: { fileName: string; latestVersionId: string } };
	expect(body.document.fileName).toBe(`${newName}.pdf`);

	const renamedViewer = page.getByRole('dialog', { name: `${newName}.pdf` });
	await expect(renamedViewer).toBeVisible({ timeout: 30_000 });
	await expect(renamedViewer.locator('h2')).toHaveText(`${newName}.pdf`);
	await expect(renamedViewer).toHaveAttribute('data-e2e-same-viewer', 'yes');
});
