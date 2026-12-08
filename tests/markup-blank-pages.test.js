'use strict';

// Blank pages added in the markup (markup/markupSheets.ts): the order the viewer shows sheets in,
// page numbers that can't collide when two people add a page offline, and the graph paper grid.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const {
	BLANK_PAGE_MIN,
	GRAPH_MAJOR_EVERY,
	GRAPH_SQUARE_UNITS,
	buildSheets,
	graphLines,
	isBlankPage,
	isBlankPageNumber,
	newBlankPageNumber,
} = require('../src/components/NoteDocuments/markup/markupSheets.ts');

const LETTER = { width: 612, height: 792 };
const blank = (patch) => ({ id: 'b', page: BLANK_PAGE_MIN + 7, after: 1, width: 612, height: 792, paper: 'plain', createdAt: 100, ...patch });

describe('sheet order', () => {
	it('is the PDF on its own when nothing was added', () => {
		const sheets = buildSheets([LETTER, LETTER], []);
		assert.deepEqual(sheets.map((sheet) => [sheet.page, sheet.pdfPage]), [[1, 1], [2, 2]]);
	});

	it('puts a blank page after the page it was added after, and before page 1 for after 0', () => {
		const sheets = buildSheets([LETTER, LETTER, LETTER], [
			blank({ id: 'x', page: BLANK_PAGE_MIN + 1, after: 2 }),
			blank({ id: 'y', page: BLANK_PAGE_MIN + 2, after: 0 }),
		]);
		assert.deepEqual(sheets.map((sheet) => sheet.page), [BLANK_PAGE_MIN + 2, 1, 2, BLANK_PAGE_MIN + 1, 3]);
		assert.equal(sheets[3].pdfPage, null);
		assert.equal(sheets[3].blank.id, 'x');
	});

	it('keeps several after the same page in the order they were added', () => {
		const sheets = buildSheets([LETTER], [
			blank({ id: 'late', page: BLANK_PAGE_MIN + 1, createdAt: 300 }),
			blank({ id: 'early', page: BLANK_PAGE_MIN + 2, createdAt: 200 }),
		]);
		assert.deepEqual(sheets.map((sheet) => sheet.blank?.id ?? sheet.page), [1, 'early', 'late']);
	});

	it('never loses a blank page that points past the end; it goes last', () => {
		const sheets = buildSheets([LETTER], [blank({ after: 9 })]);
		assert.deepEqual(sheets.map((sheet) => sheet.page), [1, BLANK_PAGE_MIN + 7]);
	});

	it('gives a page number to one sheet only, even if two blank pages somehow share it', () => {
		const sheets = buildSheets([LETTER], [blank({ id: 'a', createdAt: 1 }), blank({ id: 'b', createdAt: 2 })]);
		assert.equal(sheets.filter((sheet) => sheet.page === BLANK_PAGE_MIN + 7).length, 1);
		assert.equal(sheets[1].blank.id, 'a');
	});

	it('uses the blank page its own size, not the PDF\'s', () => {
		const sheets = buildSheets([LETTER], [blank({ width: 1224, height: 792 })]);
		assert.deepEqual([sheets[1].width, sheets[1].height], [1224, 792]);
	});
});

describe('blank page numbers', () => {
	it('sit far above any real page, so markup on one is never read as markup on a real page', () => {
		for (let index = 0; index < 200; index += 1) {
			const page = newBlankPageNumber();
			assert.ok(isBlankPageNumber(page));
			assert.ok(Number.isSafeInteger(page));
		}
		assert.ok(!isBlankPageNumber(9999));
	});

	it('do not collide when two devices add a page offline and then sync', () => {
		// Each device adds "a page after page 3" with no knowledge of the other.
		const left = new Y.Doc();
		const right = new Y.Doc();
		let seed = 0.123;
		const add = (doc, id) => {
			seed = (seed * 9301 + 0.49297) % 1;
			doc.getMap('blankPages').set(id, blank({ id, page: newBlankPageNumber(() => seed), after: 3 }));
		};
		add(left, 'from-left');
		add(right, 'from-right');
		Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
		Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
		const pages = Array.from(left.getMap('blankPages').values()).map((entry) => entry.page);
		assert.equal(pages.length, 2);
		assert.notEqual(pages[0], pages[1]);
		assert.deepEqual(
			Array.from(right.getMap('blankPages').values()).map((entry) => entry.page).sort(),
			pages.slice().sort(),
		);
	});

	it('are checked when they come back from storage', () => {
		assert.ok(isBlankPage(blank()));
		assert.ok(!isBlankPage(blank({ page: 12 })), 'a real page number');
		assert.ok(!isBlankPage(blank({ paper: 'lined' })));
		assert.ok(!isBlankPage(blank({ width: 0 })));
		assert.ok(!isBlankPage(blank({ after: -1 })));
	});
});

describe('graph paper', () => {
	it('is quarter-inch squares with every fourth line heavier, across and down', () => {
		const { minor, major } = graphLines(72, 36);
		// 72 wide: lines at 18, 36, 54 (none on the edge). 36 tall: a line at 18.
		assert.deepEqual(minor.map((line) => line.slice(0, 2)), [[18, 0], [36, 0], [54, 0], [0, 18]]);
		assert.equal(major.length, 0);
		const letter = graphLines(612, 792);
		assert.ok(letter.major.every(([x1, y1, x2, y2]) => (x1 === x2 ? x1 : y1) % (GRAPH_SQUARE_UNITS * GRAPH_MAJOR_EVERY) === 0));
		assert.ok(letter.minor.length > letter.major.length * 2);
	});
});
