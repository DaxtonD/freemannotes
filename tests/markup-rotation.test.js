'use strict';

// Free rotation (shared by PDF markup and drawings): rectangles, ellipses, text and symbols turn to
// any angle about the centre of their own box. The box stays the upright one; everything that
// touches it (picking, the page box, the handles, resizing, the PDF) reads it turned.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument } = require('pdf-lib');
const { isMarkup, markupRotation, normalizeRotation } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const {
	fromBoxFrame,
	hitTestMarkup,
	markupBounds,
	markupHandles,
	pickMarkup,
	resizeMarkup,
	snapRotation,
	turnQuarter,
	withHeightKeepingTopLeft,
} = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { turnMatrix } = require('../src/components/NoteDocuments/markup/exportMarkupPdf.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const base = { id: 'a', page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
// A long thin bar, 100 by 10, its centre at (50, 5). Turned 90° it stands upright, x 45-55, y -45-55.
const bar = (extra = {}) => ({ ...base, kind: 'rect', x: 0, y: 0, w: 100, h: 10, ...extra });
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.01, `${message ?? ''} ${actual} vs ${expected}`);
const closePoint = (actual, expected) => {
	close(actual.x, expected.x, 'x');
	close(actual.y, expected.y, 'y');
};

describe('free rotation: the stored angle', () => {
	it('normalises to 0 up to 360, to a tenth, and anything nonsensical is upright', () => {
		assert.equal(normalizeRotation(370), 10);
		assert.equal(normalizeRotation(-90), 270);
		assert.equal(normalizeRotation(359.96), 0);
		assert.equal(normalizeRotation(12.345), 12.3);
		assert.equal(Object.is(normalizeRotation(-0.01), 0), true);
		assert.equal(normalizeRotation(Number.NaN), 0);
		assert.equal(markupRotation(bar({ rotation: 450 })), 90);
		assert.equal(markupRotation(bar({ rotation: 'sideways' })), 0);
		assert.equal(markupRotation({ ...base, kind: 'ink', points: [0, 0, 1, 1], rotation: 45 }), 0);
	});

	it('accepts a symbol at any angle, still not one with no angle at all', () => {
		const symbol = { ...base, kind: 'symbol', symbol: 'duplex', x: 0, y: 0, w: 20, h: 20 };
		assert.equal(isMarkup({ ...symbol, rotation: 45 }), true);
		assert.equal(isMarkup({ ...symbol, rotation: 'left' }), false);
		assert.equal(isMarkup(symbol), false);
		// A rectangle with a broken angle is still a rectangle (drawn upright), not dropped.
		assert.equal(isMarkup(bar({ rotation: 'left' })), true);
	});

	it('a quarter turn keeps its own angle and wraps round', () => {
		assert.equal(turnQuarter(bar({ rotation: 30 })).rotation, 120);
		assert.equal(turnQuarter({ ...base, kind: 'symbol', symbol: 'duplex', x: 0, y: 0, w: 20, h: 20, rotation: 270 }).rotation, 0);
		assert.equal(turnQuarter(bar()).rotation, 90);
	});
});

describe('free rotation: picking and the page box', () => {
	it('hits a turned box where it is drawn, not where its upright box is', () => {
		const filled = bar({ rotation: 90, fill: '#dcebd9' });
		assert.equal(hitTestMarkup(filled, 50, 40, 0), true);
		assert.equal(hitTestMarkup(filled, 90, 5, 0), false);
		// The outline too: the turned right-hand long edge runs down x = 55.
		assert.equal(hitTestMarkup(bar({ rotation: 90 }), 55, 30, 1), true);
		assert.equal(hitTestMarkup(bar({ rotation: 90 }), 90, 0, 1), false);
		// An unfilled one picks from its inside on the second pass, turned the same way.
		assert.equal(pickMarkup([bar({ rotation: 90 })], 50, 40, 0)?.id, 'a');
		assert.equal(pickMarkup([bar({ rotation: 90 })], 90, 5, 0), null);
	});

	it('the page box is round the turned corners', () => {
		const bounds = markupBounds(bar({ rotation: 90 }));
		close(bounds.x, 45);
		close(bounds.y, -45);
		close(bounds.w, 10);
		close(bounds.h, 100);
		assert.deepEqual(markupBounds(bar()), { x: 0, y: 0, w: 100, h: 10 });
	});
});

describe('free rotation: the handles', () => {
	it('puts the rotate handle above the top, and turns every handle with the box', () => {
		const upright = markupHandles(bar(), 1);
		assert.deepEqual(upright.find((handle) => handle.handle === 'rotate'), { handle: 'rotate', x: 50, y: -28 });
		const turned = markupHandles(bar({ rotation: 90 }), 1);
		// Its top now faces right, so the handle is 28 px off the right-hand side of the standing bar.
		closePoint(turned.find((handle) => handle.handle === 'rotate'), { x: 83, y: 5 });
		closePoint(turned.find((handle) => handle.handle === 'nw'), { x: 55, y: -45 });
		closePoint(turned.find((handle) => handle.handle === 'se'), { x: 45, y: 55 });
	});

	it('text gets its two side handles and a rotate handle', () => {
		const text = { ...base, kind: 'text', x: 0, y: 0, w: 100, h: 20, text: 'Hi', fontSize: 14 };
		assert.deepEqual(markupHandles(text, 1).map((handle) => handle.handle), ['w', 'e', 'rotate']);
	});
});

describe('free rotation: dragging handles', () => {
	it('the rotate handle points where the pointer is, sticks to square angles, and steps with Shift', () => {
		assert.equal(resizeMarkup(bar(), 'rotate', 150, 5, false).rotation, 90);
		assert.equal(resizeMarkup(bar(), 'rotate', 150, 8, false).rotation, 90);
		assert.equal(resizeMarkup(bar(), 'rotate', 150, 40, false).rotation, 109);
		assert.equal(resizeMarkup(bar(), 'rotate', 150, 40, true).rotation, 105);
		assert.equal(snapRotation(357.5, false), 0);
		// Anything that doesn't turn ignores it.
		const line = { ...base, kind: 'line', x1: 0, y1: 0, x2: 10, y2: 10 };
		assert.equal(resizeMarkup(line, 'rotate', 50, 50, false), line);
	});

	it('resizing a turned box keeps the opposite corner where it is on the page', () => {
		const turned = bar({ rotation: 90 });
		const anchorBefore = fromBoxFrame(turned, 0, 0);
		// Dropping the corner where it already is changes nothing.
		const same = resizeMarkup(turned, 'se', 45, 55, false);
		assert.deepEqual([same.x, same.y, same.w, same.h], [0, 0, 100, 10]);
		// 20 further along its (now vertical) length.
		const longer = resizeMarkup(turned, 'se', 45, 75, false);
		assert.deepEqual([longer.w, longer.h], [120, 10]);
		closePoint(fromBoxFrame(longer, longer.x, longer.y), anchorBefore);
		// A symbol scales from its anchor the same way.
		const symbol = { ...base, kind: 'symbol', symbol: 'duplex', x: 0, y: 0, w: 20, h: 10, rotation: 30 };
		const anchor = fromBoxFrame(symbol, symbol.x + symbol.w, symbol.y + symbol.h);
		const bigger = resizeMarkup(symbol, 'nw', -30, -30, false);
		assert.ok(bigger.w > symbol.w);
		close(bigger.w / bigger.h, 2, 'keeps its proportions');
		closePoint(fromBoxFrame(bigger, bigger.x + bigger.w, bigger.y + bigger.h), anchor);
	});

	it('upright, resizing is the plain resize it always was', () => {
		const flipped = resizeMarkup(bar(), 'se', -20, 30, false);
		assert.deepEqual([flipped.x, flipped.y, flipped.w, flipped.h], [-20, 0, 20, 30]);
		const square = resizeMarkup(bar(), 'se', 40, 10, true);
		assert.deepEqual([square.w, square.h], [40, 40]);
		const text = { ...base, kind: 'text', x: 10, y: 0, w: 100, h: 20, text: 'Hi', fontSize: 14 };
		assert.deepEqual([resizeMarkup(text, 'e', 150, 0, false).x, resizeMarkup(text, 'e', 150, 0, false).w], [10, 140]);
		assert.equal(resizeMarkup(text, 'e', 20, 0, false).w, 24);
		const narrower = resizeMarkup(text, 'w', 50, 0, false);
		assert.deepEqual([narrower.x, narrower.w], [50, 60]);
	});

	it('turned text that grows while it is typed keeps its top-left corner', () => {
		const text = { ...base, kind: 'text', x: 0, y: 0, w: 100, h: 20, text: 'Hi', fontSize: 14, rotation: 90 };
		const corner = fromBoxFrame(text, text.x, text.y);
		const taller = withHeightKeepingTopLeft(text, 40);
		assert.equal(taller.h, 40);
		closePoint(fromBoxFrame(taller, taller.x, taller.y), corner);
		assert.deepEqual(withHeightKeepingTopLeft({ ...text, rotation: 0 }, 40), { ...text, rotation: 0, h: 40 });
	});
});

describe('free rotation: the PDF', () => {
	it("turns about the same centre the page does (the PDF's y runs up)", () => {
		// The page draws viewer point (x, y) at PDF (x, -y); a turn about (cx, cy) has to land there too.
		const [a, b, c, d, e, f] = turnMatrix(30, 50, 5);
		const apply = (x, y) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
		const markup = bar({ rotation: 30 });
		for (const [x, y] of [[0, 0], [100, 0], [100, 10], [0, 10]]) {
			const viewer = fromBoxFrame(markup, x, y);
			closePoint(apply(x, -y), { x: viewer.x, y: -viewer.y });
		}
	});

	it('exports a drawing with turned shapes, text and a symbol', async () => {
		const doc = new Y.Doc();
		const markups = doc.getMap('markups');
		const page = DRAWING_FIRST_PAGE.page;
		markups.set('r', { ...base, id: 'r', page, kind: 'rect', x: 100, y: 100, w: 200, h: 100, rotation: 30, fill: '#dcebd9' });
		markups.set('e', { ...base, id: 'e', page, kind: 'ellipse', x: 300, y: 300, w: 80, h: 40, rotation: 45 });
		markups.set('t', { ...base, id: 't', page, kind: 'text', x: 400, y: 100, w: 160, h: 24, text: 'Turned', fontSize: 14, rotation: 270 });
		markups.set('s', { ...base, id: 's', page, kind: 'symbol', symbol: 'duplex', x: 500, y: 400, w: 30, h: 20, rotation: 60 });
		const pdf = await PDFDocument.load(await buildDrawingPdf(doc, 'turned.pdf'));
		assert.equal(pdf.getPageCount(), 1);
	});
});
