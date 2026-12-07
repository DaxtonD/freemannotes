import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * Renaming an attached document and an attached image, then finding each by its new name.
 *
 * The rename goes through the real buttons and dialog in the editor's attachments sheet; the
 * search goes to the server's own /api/search, so this checks the name was stored where search
 * reads it, not just drawn on this screen.
 *
 * NOTE ON DATA: like note-persistence.spec.ts, this leaves an `[e2e]` note behind in the dev
 * database, with a small text file and a 1x1 image on it. Run it against dev, never production.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
/** New note: discard (X) then save; the last one is save. See note-persistence.spec.ts. */
const EDITOR_SAVE = '[class*="bottomDockRightActions"] button';
/** A 1x1 PNG: the smallest thing the server's image pipeline will accept. */
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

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

async function renameVia(page: Page, buttonName: string, newName: string): Promise<void> {
	await page.locator(`button[aria-label="${buttonName}"]:visible`).first().click();
	const dialog = page.getByRole('dialog', { name: buttonName });
	await expect(dialog).toBeVisible();
	await dialog.getByRole('textbox', { name: 'Name' }).fill(newName);
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toHaveCount(0);
}

test('rename an attached document and image, and find them by their new names', async ({ page }) => {
	test.setTimeout(300_000);
	await loginReusingSession(page);
	const stamp = Date.now().toString(36);
	const title = `[e2e] rename ${stamp}`;
	const documentFile = `minutes-${stamp}.txt`;

	await test.step('a saved note to attach things to', async () => {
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
	});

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
		// Shown at once, with the file's own extension kept.
		await expect(page.getByText(`Board minutes ${stamp}.txt`).first()).toBeVisible();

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
		await expect(page.getByText(`Front door ${stamp}`).first()).toBeVisible();

		await expect.poll(async () => {
			const found = await search(page, `Front door ${stamp}`);
			return found.results.flatMap((result) => result.imageMatches ?? []).map((image) => image.fileName);
		}, { timeout: 30_000 }).toContain(`Front door ${stamp}.png`);
	});
});
