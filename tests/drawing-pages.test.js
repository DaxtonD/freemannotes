'use strict';

// Tests for NoteDocuments/markup/drawingPages.ts: a drawing note's pages. A drawing is markup on
// blank pages with no PDF, so every page is "after 0" and buildSheets orders them by createdAt.
// The first page is implied (never written on open) until a second page is added.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
	DRAWING_FIRST_PAGE,
	drawingBlankPages,
	drawingPageInsert,
	isImpliedFirstPage,
} = require('../src/components/NoteDocuments/markup/drawingPages.ts');
const { buildSheets } = require('../src/components/NoteDocuments/markup/markupSheets.ts');

const page = (id, number, createdAt) => ({ id, page: number, after: 0, width: 792, height: 612, paper: 'plain', createdAt });

describe('drawing pages', () => {
	it('shows the implied first page when nothing is stored', () => {
		assert.deepEqual(drawingBlankPages([]), [DRAWING_FIRST_PAGE]);
		assert.equal(isImpliedFirstPage([]), true);
		const stored = [page('a', 1_000_001, 5)];
		assert.equal(drawingBlankPages(stored), stored);
		assert.equal(isImpliedFirstPage(stored), false);
	});

	it('stores the first page alongside the second, and puts the new one after it', () => {
		const insert = drawingPageInsert([], DRAWING_FIRST_PAGE.page, 1_000);
		assert.deepEqual(insert.alsoStore, [DRAWING_FIRST_PAGE]);
		assert.equal(insert.createdAt, 1_000);
		const sheets = buildSheets([], [DRAWING_FIRST_PAGE, page('b', 1_000_002, insert.createdAt)]);
		assert.deepEqual(sheets.map((sheet) => sheet.page), [DRAWING_FIRST_PAGE.page, 1_000_002]);
	});

	it('stores nothing extra once pages are stored', () => {
		const stored = [DRAWING_FIRST_PAGE, page('b', 1_000_002, 1_000)];
		assert.deepEqual(drawingPageInsert(stored, 1_000_002, 2_000).alsoStore, []);
	});

	it('puts a page added in the middle between its neighbours', () => {
		const stored = [DRAWING_FIRST_PAGE, page('b', 1_000_002, 1_000), page('c', 1_000_003, 2_000)];
		const insert = drawingPageInsert(stored, DRAWING_FIRST_PAGE.page, 3_000);
		assert.equal(insert.createdAt, 500);
		const sheets = buildSheets([], [...stored, page('d', 1_000_004, insert.createdAt)]);
		assert.deepEqual(sheets.map((sheet) => sheet.page), [DRAWING_FIRST_PAGE.page, 1_000_004, 1_000_002, 1_000_003]);
	});

	it('goes last after the last page, even with this device’s clock behind', () => {
		const stored = [DRAWING_FIRST_PAGE, page('b', 1_000_002, 5_000)];
		assert.equal(drawingPageInsert(stored, 1_000_002, 3_000).createdAt, 5_001);
		assert.equal(drawingPageInsert(stored, 1_000_002, 9_000).createdAt, 9_000);
	});
});
