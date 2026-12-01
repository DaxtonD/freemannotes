import { test, expect } from './support/fixtures';
import type { Page, Route } from '@playwright/test';
import { loginReusingSession } from './support/app';

/**
 * Global search on desktop: the box in the header and the results panel under it.
 *
 * Written against the inline App.tsx version before search moved into a hook and
 * a component. That move is the biggest carve yet, and the pieces most likely to
 * break quietly are the ones nothing throws for: the filter chips counting
 * against the wrong set, a chip selection surviving into the next query, the
 * panel's "click outside closes me" listener, and four different "open this"
 * buttons each wired to the right action. So each of those is exercised.
 *
 * The server's answer is faked, which is a deliberate trade (CONTRIBUTING, "fake a
 * server's answer only when the real one would cost something"). A real answer
 * that covers two workspaces, two note types, a document hit, an image hit and a
 * link hit means seeding all of that on the test account and keeping it there.
 * The faked results still go through the app's real pipeline: the device's own
 * index is searched too, the two are merged, sorted and grouped by the app's code.
 * The query is a nonsense word so the device's index contributes nothing and the
 * screen is fully predictable.
 *
 * Nothing faked here can reach the server: results carry no workspace to switch
 * to and no note to open, so "open the note" ends at closing the search.
 *
 * Text selectors appear below only for strings that come from this file's own
 * fake data (titles, file names, workspace names). Nothing keys on translated copy.
 *
 * Mobile search is a different surface (full screen, its own history entry) and is
 * tested on a real phone, like everything else mobile.
 */

const QUERY = 'zqxjvprobe';

const ALPHA = { kind: 'workspace', label: 'E2E Alpha', workspaceId: 'e2e-ws-alpha' };
const BETA = { kind: 'workspace', label: 'E2E Beta', workspaceId: 'e2e-ws-beta' };

const DOCUMENT = {
	id: 'e2e-doc-1',
	docId: 'e2e-ws-alpha:e2e-note-2',
	sourceWorkspaceId: 'e2e-ws-alpha',
	sourceNoteId: 'e2e-note-2',
	fileName: 'e2e-search.txt',
	fileExtension: 'txt',
	mimeType: 'text/plain',
	byteSize: 28,
	pageCount: null,
	previewWidth: null,
	previewHeight: null,
	thumbnailWidth: null,
	thumbnailHeight: null,
	ocrStatus: 'COMPLETE',
	ocrText: 'text inside the e2e document',
	ocrError: null,
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z',
	originalUrl: '',
	previewUrl: '',
	thumbnailUrl: '',
};

const LINK_URL = 'about:blank#e2e-search-link';

function fakeResult(overrides: Record<string, unknown>) {
	return {
		archived: false,
		type: 'text',
		matchKinds: ['note'],
		collaboratorMatches: [],
		collectionMatches: [],
		labelMatches: [],
		snippet: '',
		imageCount: 0,
		thumbnailUrl: null,
		updatedAt: '2026-01-01T00:00:00.000Z',
		// No workspace and no note to open: see the top of the file.
		openWorkspaceId: null,
		openNoteId: null,
		folderName: null,
		...overrides,
	};
}

const RESULTS = [
	fakeResult({
		docId: 'e2e-ws-alpha:e2e-note-1',
		noteId: 'e2e-note-1',
		title: 'E2E Alpha note',
		group: ALPHA,
		snippet: `before ${QUERY} after`,
	}),
	fakeResult({
		docId: 'e2e-ws-alpha:e2e-note-2',
		noteId: 'e2e-note-2',
		title: 'E2E Alpha document note',
		group: ALPHA,
		matchKinds: ['document'],
		documentMatches: [{ document: DOCUMENT, snippet: `${QUERY} in a file`, matchedText: false }],
	}),
	fakeResult({
		docId: 'e2e-ws-beta:e2e-note-3',
		noteId: 'e2e-note-3',
		title: 'E2E Beta checklist',
		type: 'checklist',
		group: BETA,
		matchKinds: ['link', 'imageName'],
		imageMatches: [{ id: 'e2e-img-1', fileName: 'e2e.png', originalUrl: '', thumbnailUrl: '', snippet: `${QUERY}.png` }],
		linkMatches: [{ url: LINK_URL, title: 'E2E link', hostname: 'example.test', imageUrl: null }],
	}),
];

async function fakeSearchServer(route: Route): Promise<void> {
	const query = new URL(route.request().url()).searchParams.get('q') ?? '';
	await route.fulfill({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify({ query, results: RESULTS, count: RESULTS.length }),
	});
}

function searchParts(page: Page) {
	const panel = page.locator('.global-search-results--sticky');
	return {
		input: page.locator('.app-header-search .app-header-search-input'),
		clearButton: page.locator('.app-header-search-clear'),
		panel,
		title: panel.locator('.global-search-results-title'),
		meta: panel.locator('.global-search-results-meta'),
		degraded: panel.locator('.global-search-results-degraded'),
		empty: panel.locator('.global-search-results-empty'),
		error: panel.locator('.global-search-results-error'),
		groups: panel.locator('.global-search-results-group'),
		cards: panel.locator('.global-search-result-card'),
		marks: panel.locator('.global-search-result-snippet mark'),
		matches: panel.locator('.global-search-result-match'),
		facetsToggle: panel.locator('.global-search-facets-toggle'),
		facetsToggleCount: panel.locator('.global-search-facets-toggle-count'),
		facetsPanel: panel.locator('.global-search-facets'),
		facetRows: panel.locator('.global-search-facet-row'),
		chips: panel.locator('.global-search-facets .global-search-facet'),
		emptyChips: panel.locator('.global-search-facets .global-search-facet--empty'),
		clearFilters: panel.locator('.global-search-facet--clear'),
	};
}

async function search(page: Page, query = QUERY) {
	const parts = searchParts(page);
	await parts.input.fill(query);
	await expect(parts.panel).toBeVisible();
	await expect(parts.cards).toHaveCount(RESULTS.length);
	return parts;
}

async function expectSearchClosed(page: Page): Promise<void> {
	const parts = searchParts(page);
	await expect(parts.panel).toHaveCount(0);
	await expect(parts.input).toHaveValue('');
}

test.describe('global search (desktop)', () => {
	test.beforeEach(async ({ page }) => {
		await page.route('**/api/search?**', fakeSearchServer);
		await loginReusingSession(page);
	});

	test('typing shows the results grouped by workspace, with the query highlighted, and Escape clears it', async ({ page }) => {
		const parts = searchParts(page);
		const request = page.waitForRequest((r) => r.url().includes('/api/search?'));
		await parts.input.fill(QUERY);
		expect(new URL((await request).url()).searchParams.get('q')).toBe(QUERY);

		await expect(parts.panel).toBeVisible();
		await expect(parts.title).toHaveText(QUERY);
		await expect(parts.cards).toHaveCount(3);
		await expect(parts.meta).toContainText('3');
		await expect(parts.groups).toHaveCount(2);
		await expect(parts.groups.nth(0)).toContainText('E2E Alpha');
		await expect(parts.groups.nth(1)).toContainText('E2E Beta');
		await expect(parts.marks.first()).toHaveText(QUERY);
		// The document, image and link hits each get their own row under their note.
		await expect(parts.matches).toHaveCount(3);
		await expect(parts.error).toHaveCount(0);
		await expect(parts.degraded).toHaveCount(0);

		await parts.input.press('Escape');
		await expectSearchClosed(page);
	});

	test('the clear button empties the box and closes the results', async ({ page }) => {
		const parts = await search(page);
		await parts.clearButton.click();
		await expectSearchClosed(page);
	});

	test('filter chips narrow the results, count live, clear, and reset for a new query', async ({ page }) => {
		const parts = await search(page);

		await expect(parts.facetsPanel).toHaveCount(0);
		await expect(parts.facetsToggle).toBeEnabled();
		await expect(parts.facetsToggle).toHaveAttribute('aria-expanded', 'false');
		await parts.facetsToggle.click();
		await expect(parts.facetsToggle).toHaveAttribute('aria-expanded', 'true');
		// Where, what kind, and why it matched: each has two or more chips here.
		await expect(parts.facetRows).toHaveCount(3);
		await expect(parts.emptyChips).toHaveCount(0);
		await expect(parts.clearFilters).toHaveCount(0);

		const betaChip = parts.chips.filter({ hasText: 'E2E Beta' });
		await betaChip.click();
		await expect(betaChip).toHaveAttribute('aria-pressed', 'true');
		await expect(parts.cards).toHaveCount(1);
		await expect(parts.cards.first()).toContainText('E2E Beta checklist');
		await expect(parts.facetsToggleCount).toHaveText('1');
		await expect(parts.clearFilters).toBeVisible();
		// Counted against the OTHER axes' selections only: Alpha keeps its 2, so you can
		// still switch to it, while "text notes" drops to zero (Beta has none) and greys out.
		await expect(parts.chips.filter({ hasText: 'E2E Alpha' })).toContainText('2');
		await expect(parts.emptyChips.first()).toBeDisabled();

		await parts.clearFilters.click();
		await expect(parts.cards).toHaveCount(3);
		await expect(parts.facetsToggleCount).toHaveCount(0);
		await expect(parts.clearFilters).toHaveCount(0);

		// A selection must not survive into a new query, where it could hide everything.
		await betaChip.click();
		await expect(parts.cards).toHaveCount(1);
		await parts.input.fill(`${QUERY} again`);
		await expect(parts.title).toHaveText(`${QUERY} again`);
		await expect(parts.cards).toHaveCount(3);
		await expect(parts.facetsToggleCount).toHaveCount(0);

		// Whether the chips panel is open, on the other hand, carries over to the next search.
		await parts.input.press('Escape');
		await expectSearchClosed(page);
		await search(page);
		await expect(parts.facetsToggle).toHaveAttribute('aria-expanded', 'true');
		await expect(parts.facetRows).toHaveCount(3);
	});

	test('a press inside the results keeps them; a press anywhere else closes the search', async ({ page }) => {
		const parts = await search(page);

		// Positive control first, so a listener that closed on every press can't pass.
		await parts.panel.locator('.global-search-results-header').click();
		await expect(parts.panel).toBeVisible();
		await parts.input.click();
		await expect(parts.panel).toBeVisible();

		// The logo in the header: outside the search, and does nothing of its own.
		await page.locator('.app-header-logo-stack').click({ force: true });
		await expectSearchClosed(page);
	});

	test('picking a result closes the search', async ({ page }) => {
		const parts = await search(page);
		await parts.cards.filter({ hasText: 'E2E Alpha note' }).click();
		await expectSearchClosed(page);
	});

	test('a document hit closes the search and opens the document itself', async ({ page }) => {
		const parts = await search(page);
		await parts.matches.filter({ hasText: DOCUMENT.fileName }).click();
		await expectSearchClosed(page);
		const viewer = page.locator(`[role="dialog"][aria-label="${DOCUMENT.fileName}"]`);
		await expect(viewer).toBeVisible();
		await expect(viewer).toContainText(DOCUMENT.ocrText);
	});

	test('an image hit closes the search and opens that note\'s images', async ({ page }) => {
		const parts = await search(page);
		await parts.matches.filter({ hasText: 'e2e.png' }).click();
		await expectSearchClosed(page);
		await expect(page.locator('[role="dialog"][aria-label="E2E Beta checklist"]')).toBeVisible();
	});

	test('a link hit closes the search and opens the link in a new tab', async ({ page, context }) => {
		const parts = await search(page);
		const newTab = context.waitForEvent('page');
		await parts.matches.filter({ hasText: 'E2E link' }).click();
		const tab = await newTab;
		expect(tab.url()).toBe(LINK_URL);
		await tab.close();
		await expectSearchClosed(page);
	});

	test('with the server unreachable, the device\'s own results show and say so', async ({ page }) => {
		// Registered after the fake, so it takes precedence.
		await page.route('**/api/search?**', (route) => route.abort());
		const parts = searchParts(page);
		await parts.input.fill(QUERY);

		await expect(parts.panel).toBeVisible();
		// The device has nothing for a nonsense word, the server didn't answer, and the
		// panel says exactly that: an empty list labelled as this device's results, not
		// an error, and not a spinner forever.
		await expect(parts.degraded).toBeVisible();
		await expect(parts.empty).toBeVisible();
		await expect(parts.error).toHaveCount(0);
		await expect(parts.cards).toHaveCount(0);
	});
});
