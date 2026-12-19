import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { ensureWritableWorkspace, loginReusingSession } from './support/app';

/**
 * A photo somebody adds to a note shows up for everyone else who has it open, without them closing
 * and reopening the app (his report, 2026-12-18).
 *
 * Two browsers, one note. The second one is the collaborator: first with its live connection
 * working, then with that connection silently dead, which is what a phone has after it's been in
 * the background or changed networks: the socket still says it's open and nothing arrives on it.
 * Coming back to the app has to notice and catch up.
 *
 * NOTE ON DATA: leaves `[e2e]` notes with 1x1 images in the dev database. Dev only, never production.
 */

const EDITOR_OPEN = '.test-harness-root.editor-open';
const EDITOR_TITLE = '[class*="editorTitleInput"]';
const EDITOR_BODY = '.tiptap.ProseMirror';
const EDITOR_SAVE = '[class*="editorActions"] button';
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type SearchResponse = { results: Array<{ docId: string }> };

async function findDocId(page: Page, title: string): Promise<string> {
	let docId = '';
	await expect.poll(async () => {
		const response = await page.request.get(`/api/search?q=${encodeURIComponent(title)}`);
		docId = ((await response.json()) as SearchResponse).results[0]?.docId ?? '';
		return docId;
	}, { timeout: 120_000 }).not.toBe('');
	return docId;
}

/** What the other person's app does when they add a photo. */
async function addPhoto(page: Page, docId: string, name: string): Promise<void> {
	// From inside the page, so it carries the Origin the server insists on for uploads.
	const status = await page.evaluate(async (args) => {
		const blob = await (await fetch(args.png)).blob();
		const form = new FormData();
		form.append('docId', args.docId);
		form.append('file', new File([blob], args.name, { type: 'image/png' }));
		return (await fetch('/api/note-media', { method: 'POST', body: form })).status;
	}, { png: TINY_PNG, docId, name });
	expect(status).toBeLessThan(300);
}

test('a photo added by someone else appears without reopening the app', async ({ page, browser }) => {
	test.setTimeout(300_000);
	await loginReusingSession(page);
	await ensureWritableWorkspace(page);
	const title = `[e2e] photo push ${Date.now().toString(36)}`;
	await page.locator('.top-action-primary').click();
	await expect(page.locator(EDITOR_OPEN)).toBeVisible();
	await page.locator(EDITOR_TITLE).fill(title);
	await page.locator(EDITOR_BODY).click();
	await page.keyboard.type('photos to come');
	await page.locator(EDITOR_SAVE).last().click();
	await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
	const docId = await findDocId(page, title);

	// The collaborator's browser. Sockets up to number `deadUpTo` stop delivering while still open.
	const other = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 1440, height: 900 } });
	let deadUpTo = 0;
	let sockets = 0;
	let lost = 0;
	await other.routeWebSocket(/\/ws\/metadata/, (ws) => {
		sockets += 1;
		const mine = sockets;
		const server = ws.connectToServer();
		// Only connections that were up when they went quiet are dead; a new one works.
		server.onMessage((message) => {
			if (mine <= deadUpTo) lost += 1;
			else ws.send(message);
		});
		ws.onMessage((message) => {
			if (mine > deadUpTo) server.send(message);
		});
	});
	// Their network, when a step wants it bad: answers that come back late, or a request that fails.
	let slowMs = 0;
	let failNext = 0;
	let listsAsked = 0;
	await other.route(/\/api\/note-media\?/, async (route) => {
		listsAsked += 1;
		if (failNext > 0) {
			failNext -= 1;
			await route.abort('timedout');
			return;
		}
		const wait = slowMs;
		// Answered now, delivered later: what a slow link does.
		const response = await route.fetch();
		if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		await route.fulfill({ response }).catch(() => undefined);
	});
	// The cause of his report: one photo slow to load marked the connection "poor", and a poor
	// connection was treated as no connection, so the list was never asked for again.
	let slowPhotos = true;
	await other.route(/\/uploads\/.*\.(webp|png|jpe?g)/i, async (route) => {
		if (slowPhotos) await new Promise((resolve) => setTimeout(resolve, 9_000));
		await route.continue().catch(() => undefined);
	});
	const collaborator = await other.newPage();
	await collaborator.addInitScript(() => {
		window.addEventListener('freemannotes:observed-connection-quality-change', () => {
			(window as Window & { __sawSlowPhoto?: boolean }).__sawSlowPhoto = true;
		});
	});
	await collaborator.goto('/');
	const card = collaborator.locator('[class*="_card_"]').filter({ hasText: title });
	await expect(card).toBeVisible({ timeout: 90_000 });
	await card.click();
	await expect(collaborator.locator(EDITOR_OPEN)).toBeVisible();
	await collaborator.locator('button[aria-label="Attachments dock"]:visible').first().click();
	await collaborator.locator('[role="tab"]:visible', { hasText: 'Images' }).first().click();
	const photos = collaborator.locator('aside[class*="mediaFlyoutOpen"] img');
	await expect(photos).toHaveCount(0);

	await test.step('with the connection up, it arrives', async () => {
		await addPhoto(page, docId, 'first.png');
		await expect(photos).toHaveCount(1, { timeout: 15_000 });
	});

	await test.step('after a photo that was slow to load, the next one still arrives', async () => {
		await collaborator.waitForFunction(() => (window as Window & { __sawSlowPhoto?: boolean }).__sawSlowPhoto === true, undefined, { timeout: 30_000 });
		slowPhotos = false;
		await addPhoto(page, docId, 'after-a-slow-one.png');
		await expect(photos).toHaveCount(2, { timeout: 15_000 });
	});

	await test.step('with the connection silently dead, coming back to the app catches up', async () => {
		deadUpTo = sockets;
		await addPhoto(page, docId, 'second.png');
		// The announcement went out and never arrived, so nothing can have changed here yet.
		await expect.poll(() => lost, { timeout: 15_000 }).toBeGreaterThan(0);
		await expect(photos).toHaveCount(2);
		// Off to another app and back.
		await collaborator.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
			Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await expect(photos).toHaveCount(3, { timeout: 30_000 });
	});

	await test.step('two photos close together on a slow link both arrive', async () => {
		slowMs = 2_500;
		const asked = listsAsked;
		await addPhoto(page, docId, 'third.png');
		await expect.poll(() => listsAsked, { timeout: 15_000 }).toBeGreaterThan(asked);
		// The list on its way back was written before this one existed.
		await addPhoto(page, docId, 'fourth.png');
		await expect(photos).toHaveCount(5, { timeout: 20_000 });
		slowMs = 0;
	});

	await test.step('a check that fails on a bad signal is tried again', async () => {
		failNext = 1;
		const before = await photos.count();
		await addPhoto(page, docId, 'fifth.png');
		await expect.poll(() => failNext, { timeout: 15_000 }).toBe(0);
		await expect.poll(() => photos.count(), { timeout: 30_000 }).toBeGreaterThan(before);
	});

	await test.step('a photo shows up on the card in the grid too', async () => {
		await collaborator.locator('button[aria-label="Attachments dock"]:visible').first().click();
		await collaborator.locator(EDITOR_SAVE).last().click();
		await expect(collaborator.locator(EDITOR_OPEN)).toHaveCount(0);
		// Nothing but a title, so the card shows its photos.
		const photoTitle = `${title} card`;
		await page.locator('.top-action-primary').click();
		await page.locator(EDITOR_TITLE).fill(photoTitle);
		await page.locator(EDITOR_SAVE).last().click();
		await expect(page.locator(EDITOR_OPEN)).toHaveCount(0);
		const cardDocId = await findDocId(page, photoTitle);
		const photoCard = collaborator.locator('[class*="_card_"]').filter({ hasText: photoTitle });
		await expect(photoCard).toBeVisible({ timeout: 30_000 });
		await addPhoto(page, cardDocId, 'on-the-card.png');
		await expect(photoCard.locator('img')).not.toHaveCount(0, { timeout: 20_000 });
	});

	await other.close();
});
