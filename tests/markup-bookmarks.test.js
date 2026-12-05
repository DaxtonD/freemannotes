'use strict';

// Tests for markup/markupBookmarks.ts: what counts as a bookmark when read back out of the markup
// doc, the order they're listed in, and the view maths. The maths is the part that matters: a
// bookmark made zoomed in on one screen has to land on the same AREA on another screen, and on the
// same screen it has to come back at exactly the zoom it was made at.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
	defaultBookmarkName,
	isPdfBookmark,
	MAX_BOOKMARK_NAME_LENGTH,
	sameBookmarks,
	sortBookmarks,
	viewFromRects,
	zoomForView,
} = require('../src/components/NoteDocuments/markup/markupBookmarks.ts');

function bookmark(overrides = {}) {
	return { id: 'b1', name: 'Panel LP-2', page: 3, x: 0.5, y: 0.5, w: 0.4, h: 0.3, createdAt: 1, updatedAt: 1, ...overrides };
}

// A viewer, laid out the way PdfViewer lays out pages: every page is fitPageWidth * zoom wide.
function screen(viewWidth, viewHeight, fitPageWidth, pageAspect) {
	return { viewWidth, viewHeight, fitPageWidth, pageAspect, minZoom: 1, maxZoom: 64 };
}

/** The view a bookmark captures at `zoom`, looking at page-fraction point (cx, cy). */
function captureAt(page, zoom, cx, cy, s) {
	const pageWidth = s.fitPageWidth * zoom;
	const pageHeight = pageWidth * s.pageAspect;
	// Put the page so that (cx, cy) sits in the middle of a view whose top-left is (0, 0).
	const pageRect = { left: s.viewWidth / 2 - cx * pageWidth, top: s.viewHeight / 2 - cy * pageHeight, width: pageWidth, height: pageHeight };
	return viewFromRects(page, pageRect, { left: 0, top: 0, width: s.viewWidth, height: s.viewHeight });
}

describe('bookmark validation', () => {
	it('accepts a well-formed bookmark', () => {
		assert.equal(isPdfBookmark(bookmark()), true);
		assert.equal(isPdfBookmark(bookmark({ author: { id: 'u1', name: 'Dax' } })), true);
	});

	it('skips anything a broken or future client wrote that does not look like one', () => {
		assert.equal(isPdfBookmark(null), false);
		assert.equal(isPdfBookmark('E-601'), false);
		assert.equal(isPdfBookmark(bookmark({ id: '' })), false);
		assert.equal(isPdfBookmark(bookmark({ page: 0 })), false);
		assert.equal(isPdfBookmark(bookmark({ page: 2.5 })), false);
		assert.equal(isPdfBookmark(bookmark({ x: Number.NaN })), false);
		assert.equal(isPdfBookmark(bookmark({ w: 0 })), false);
		assert.equal(isPdfBookmark(bookmark({ h: -1 })), false);
		assert.equal(isPdfBookmark(bookmark({ name: 42 })), false);
		assert.equal(isPdfBookmark(bookmark({ updatedAt: undefined })), false);
	});
});

describe('bookmark order', () => {
	it('lists by page, then down the page, then across', () => {
		const sorted = sortBookmarks([
			bookmark({ id: 'c', page: 5, y: 0.1 }),
			bookmark({ id: 'b', page: 2, y: 0.9 }),
			bookmark({ id: 'a', page: 2, y: 0.2, x: 0.8 }),
			bookmark({ id: 'a2', page: 2, y: 0.2, x: 0.1 }),
		]);
		assert.deepEqual(sorted.map((item) => item.id), ['a2', 'a', 'b', 'c']);
	});

	it('breaks exact ties the same way on every device', () => {
		const one = sortBookmarks([bookmark({ id: 'y' }), bookmark({ id: 'x' })]);
		const two = sortBookmarks([bookmark({ id: 'x' }), bookmark({ id: 'y' })]);
		assert.deepEqual(one.map((item) => item.id), ['x', 'y']);
		assert.deepEqual(two.map((item) => item.id), ['x', 'y']);
	});

	it('counts as unchanged only when the same bookmarks are in the same state', () => {
		const list = [bookmark({ id: 'a' }), bookmark({ id: 'b' })];
		assert.equal(sameBookmarks(list, [bookmark({ id: 'a' }), bookmark({ id: 'b' })]), true);
		assert.equal(sameBookmarks(list, [bookmark({ id: 'a' }), bookmark({ id: 'b', updatedAt: 2 })]), false);
		assert.equal(sameBookmarks(list, [bookmark({ id: 'a' })]), false);
	});
});

describe('bookmark names', () => {
	it("uses the page's own name when it has one", () => {
		assert.equal(defaultBookmarkName(12, 'E-601 Panel Schedules', 'Page'), 'E-601 Panel Schedules');
	});

	it('falls back to the page number', () => {
		assert.equal(defaultBookmarkName(12, undefined, 'Page'), 'Page 12');
		assert.equal(defaultBookmarkName(12, '   ', 'Página'), 'Página 12');
	});

	it('never suggests a name longer than a bookmark may have', () => {
		assert.equal(defaultBookmarkName(1, 'x'.repeat(200), 'Page').length, MAX_BOOKMARK_NAME_LENGTH);
	});
});

describe('bookmark views', () => {
	it('remembers the middle of the screen in page fractions', () => {
		const view = captureAt(4, 1, 0.25, 0.6, screen(1000, 800, 1000, 1.3));
		assert.equal(view.page, 4);
		assert.ok(Math.abs(view.x - 0.25) < 1e-9);
		assert.ok(Math.abs(view.y - 0.6) < 1e-9);
	});

	it('refuses a page or view with no size', () => {
		assert.equal(viewFromRects(1, { left: 0, top: 0, width: 0, height: 100 }, { left: 0, top: 0, width: 100, height: 100 }), null);
		assert.equal(viewFromRects(1, { left: 0, top: 0, width: 100, height: 100 }, { left: 0, top: 0, width: 100, height: 0 }), null);
	});

	it('comes back at the zoom it was made at, on the same screen', () => {
		const s = screen(1600, 900, 1500, 24 / 36);
		for (const zoom of [1, 2.5, 4, 17.3]) {
			const view = captureAt(1, zoom, 0.8, 0.2, s);
			assert.ok(Math.abs(zoomForView(view, s) - zoom) < 1e-9, `zoom ${zoom}`);
		}
	});

	it('shows at least the same area on a phone as it did on a wide monitor', () => {
		const monitor = screen(1600, 900, 1500, 24 / 36);
		const phone = screen(390, 700, 366, 24 / 36);
		const view = captureAt(1, 4, 0.8, 0.2, monitor);
		const zoom = zoomForView(view, phone);
		const pageWidth = phone.fitPageWidth * zoom;
		const pageHeight = pageWidth * phone.pageAspect;
		// The phone shows this much of the page each way: never less than the bookmark's area.
		assert.ok(phone.viewWidth / pageWidth >= view.w - 1e-9);
		assert.ok(phone.viewHeight / pageHeight >= view.h - 1e-9);
		// ...and exactly fills one of the two, rather than zooming out further than it needs to.
		const fillsWidth = Math.abs(phone.viewWidth / pageWidth - view.w) < 1e-9;
		const fillsHeight = Math.abs(phone.viewHeight / pageHeight - view.h) < 1e-9;
		assert.ok(fillsWidth || fillsHeight);
	});

	it('stays inside the zoom limits', () => {
		const s = screen(1000, 800, 1000, 1.3);
		assert.equal(zoomForView({ w: 50, h: 50 }, s), 1, 'a view of more than the whole page is just fit-width');
		assert.equal(zoomForView({ w: 0.0001, h: 0.0001 }, s), 64);
		assert.equal(zoomForView({ w: 0.5, h: 0.5 }, { ...s, fitPageWidth: 0 }), 1);
	});
});
