'use strict';

// Page sizes for drawings (Advanced mode, chosen per page in the Pages panel): the size list, which
// listed size a page is, the warning before a smaller size cuts part of the drawing off, and the
// resize itself on a real Yjs doc, Undo included. The drawing stays put from the top-left corner.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const {
	PAGE_SIZES,
	drawingFallsOffPage,
	matchPageSize,
	pageOrientation,
	pageSizeDimensions,
} = require('../src/components/NoteDocuments/markup/pageSizes.ts');
const { buildSheets, resizeBlankPageIn } = require('../src/components/NoteDocuments/markup/markupSheets.ts');
const {
	DRAWING_FIRST_PAGE,
	DRAWING_PAGE_HEIGHT,
	DRAWING_PAGE_WIDTH,
	drawingBlankPages,
	impliedPagesToStore,
} = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const base = { author: { id: 'u', name: 'U' }, createdAt: 1, updatedAt: 1, color: '#000000', layerId: 'base' };
const rect = (x, y, w, h) => ({ ...base, id: `r${x}-${y}`, kind: 'rect', page: DRAWING_FIRST_PAGE.page, x, y, w, h, width: 2 });
const line = (x1, y1, x2, y2, width = 2) => ({ ...base, id: `l${x1}-${y1}`, kind: 'line', page: DRAWING_FIRST_PAGE.page, x1, y1, x2, y2, width });

describe('page sizes', () => {
	it('lists every size he picked, stored portrait, in points', () => {
		assert.deepEqual(PAGE_SIZES.map((size) => size.id), ['letter', 'legal', 'tabloid', 'a4', 'a3', 'archC', 'archD', 'archE']);
		for (const size of PAGE_SIZES) assert.ok(size.width < size.height, `${size.id} is portrait`);
		const tabloid = PAGE_SIZES.find((size) => size.id === 'tabloid');
		assert.deepEqual([tabloid.width, tabloid.height], [11 * 72, 17 * 72]);
		const archD = PAGE_SIZES.find((size) => size.id === 'archD');
		assert.deepEqual([archD.width, archD.height], [24 * 72, 36 * 72]);
	});

	it("knows a drawing's first page is Letter landscape", () => {
		assert.equal(matchPageSize(DRAWING_PAGE_WIDTH, DRAWING_PAGE_HEIGHT).id, 'letter');
		assert.equal(pageOrientation(DRAWING_PAGE_WIDTH, DRAWING_PAGE_HEIGHT), 'landscape');
		assert.equal(pageOrientation(612, 792), 'portrait');
	});

	it('matches A4 written to slightly different rounding, and nothing for a size off the list', () => {
		assert.equal(matchPageSize(595, 842).id, 'a4');
		assert.equal(matchPageSize(842, 595.28).id, 'a4');
		assert.equal(matchPageSize(700, 700), null);
	});

	it('turns a listed size landscape by swapping its sides', () => {
		assert.deepEqual(pageSizeDimensions('legal', 'portrait'), { width: 612, height: 1008 });
		assert.deepEqual(pageSizeDimensions('legal', 'landscape'), { width: 1008, height: 612 });
		assert.equal(pageSizeDimensions('nope', 'portrait'), null);
	});
});

describe('the warning before a smaller page', () => {
	it('says nothing for an empty page or a drawing that still fits', () => {
		assert.equal(drawingFallsOffPage([], 100, 100), false);
		assert.equal(drawingFallsOffPage([rect(20, 20, 200, 100)], 612, 792), false);
	});

	it('warns when turning a landscape page portrait would cut off the right-hand side', () => {
		const drawing = [rect(20, 20, 100, 100), rect(650, 40, 100, 80)];
		assert.equal(drawingFallsOffPage(drawing, 792, 612), false);
		assert.equal(drawingFallsOffPage(drawing, 612, 792), true);
	});

	it('warns for the bottom edge too', () => {
		assert.equal(drawingFallsOffPage([rect(20, 500, 100, 100)], 792, 560), true);
	});

	it("doesn't count a line drawn right along the edge as falling off", () => {
		// A 0.6-unit line at x = 612: its own thickness pokes 0.3 past the edge.
		assert.equal(drawingFallsOffPage([line(612, 10, 612, 300, 0.6)], 612, 792), false);
		assert.equal(drawingFallsOffPage([line(620, 10, 620, 300, 0.6)], 612, 792), true);
	});
});

describe('resizing a page', () => {
	const setup = () => {
		const doc = new Y.Doc();
		const pages = doc.getMap('blankPages');
		const items = doc.getMap('markups');
		const origin = { local: true };
		const undo = new Y.UndoManager([pages, items], { trackedOrigins: new Set([origin]), captureTimeout: 0 });
		const run = (fn) => doc.transact(fn, origin);
		return { doc, pages, items, undo, run };
	};

	it("stores the implied first page at its new size, and Undo takes it back to nothing stored", () => {
		const { pages, undo, run } = setup();
		const stored = () => Array.from(pages.values());
		assert.deepEqual(impliedPagesToStore(stored()), [DRAWING_FIRST_PAGE]);
		run(() => resizeBlankPageIn(pages, { page: DRAWING_FIRST_PAGE.page, width: 792, height: 1224, alsoStore: impliedPagesToStore(stored()) }));
		assert.equal(pages.size, 1);
		const first = pages.get(DRAWING_FIRST_PAGE.id);
		assert.deepEqual([first.width, first.height, first.page, first.createdAt], [792, 1224, DRAWING_FIRST_PAGE.page, 0]);
		// Shown as Tabloid portrait now.
		const sheets = buildSheets([], drawingBlankPages(stored()));
		assert.deepEqual([sheets[0].width, sheets[0].height], [792, 1224]);
		undo.undo();
		assert.equal(pages.size, 0);
		assert.deepEqual(drawingBlankPages(stored()), [DRAWING_FIRST_PAGE]);
	});

	it('changes only that page, leaves what is drawn alone, and is one Undo step', () => {
		const { pages, items, undo, run } = setup();
		const second = { id: 'b', page: 1_000_002, after: 0, width: 792, height: 612, paper: 'graph', createdAt: 5 };
		run(() => {
			pages.set(DRAWING_FIRST_PAGE.id, DRAWING_FIRST_PAGE);
			pages.set(second.id, second);
			items.set('r', rect(650, 40, 100, 80));
		});
		undo.clear();
		run(() => resizeBlankPageIn(pages, { page: second.page, width: 612, height: 792 }));
		assert.deepEqual(pages.get('b'), { ...second, width: 612, height: 792 });
		assert.deepEqual(pages.get(DRAWING_FIRST_PAGE.id), DRAWING_FIRST_PAGE);
		assert.deepEqual([items.get('r').x, items.get('r').y], [650, 40]);
		assert.equal(undo.undoStack.length, 1);
		undo.undo();
		assert.deepEqual(pages.get('b'), second);
	});

	it('ignores a size that is no size at all, and the size it already is', () => {
		const { pages, undo, run } = setup();
		run(() => pages.set(DRAWING_FIRST_PAGE.id, DRAWING_FIRST_PAGE));
		undo.clear();
		run(() => resizeBlankPageIn(pages, { page: DRAWING_FIRST_PAGE.page, width: 0, height: 792 }));
		run(() => resizeBlankPageIn(pages, { page: DRAWING_FIRST_PAGE.page, width: Number.NaN, height: 792 }));
		run(() => resizeBlankPageIn(pages, { page: DRAWING_FIRST_PAGE.page, width: DRAWING_PAGE_WIDTH, height: DRAWING_PAGE_HEIGHT }));
		assert.deepEqual(pages.get(DRAWING_FIRST_PAGE.id), DRAWING_FIRST_PAGE);
		assert.equal(undo.undoStack.length, 0);
	});
});
