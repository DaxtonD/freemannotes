'use strict';

// The Shapes tool (drawings in Advanced mode, and PDF markup): triangles and diamonds are
// rectangles drawn as that shape, rounded corners are a rectangle's option, and polygons and
// polylines are pen strokes drawn point to point. Each stays readable by an app from before shapes
// (a plain rectangle, a smoothed pen stroke) instead of vanishing.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const {
	isMarkup,
	isPolygon,
	isRoundable,
	markupBoxShape,
	markupFill,
	markupRounded,
} = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const {
	boxShapePath,
	boxShapePoints,
	hitTestMarkup,
	inkMarkupPath,
	markupHandles,
	pickFillTarget,
	pickMarkup,
	resizeMarkup,
} = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const base = { page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
const box = (extra = {}) => ({ ...base, id: 'b', kind: 'rect', x: 0, y: 0, w: 100, h: 80, ...extra });
const ink = (extra = {}) => ({ ...base, id: 'i', kind: 'ink', points: [0, 0, 100, 0, 100, 100, 0, 100], ...extra });

describe('shapes: reading them', () => {
	it('reads a triangle and a diamond, and a plain rectangle for anything else', () => {
		assert.equal(markupBoxShape(box({ shape: 'triangle' })), 'triangle');
		assert.equal(markupBoxShape(box({ shape: 'diamond' })), 'diamond');
		assert.equal(markupBoxShape(box()), null);
		assert.equal(markupBoxShape(box({ shape: 'hexagon' })), null);
		// Only a rectangle can be one.
		assert.equal(markupBoxShape(box({ kind: 'ellipse', shape: 'triangle' })), null);
	});

	it('keeps every shape a valid markup, so older apps draw it rather than drop it', () => {
		assert.equal(isMarkup(box({ shape: 'triangle' })), true);
		assert.equal(isMarkup(box({ shape: 'something-newer' })), true);
		assert.equal(isMarkup(box({ rounded: true })), true);
		assert.equal(isMarkup(ink({ straight: true, closed: true, fill: '#d6e4f7' })), true);
	});

	it('rounds only a plain rectangle', () => {
		assert.equal(markupRounded(box({ rounded: true })), true);
		assert.equal(markupRounded(box()), false);
		assert.equal(markupRounded(box({ rounded: true, shape: 'diamond' })), false);
		assert.equal(isRoundable(box({ shape: 'triangle' })), false);
		assert.equal(isRoundable(box({ kind: 'ellipse' })), false);
	});

	it('fills a polygon, but not a polyline or a freehand stroke', () => {
		assert.equal(markupFill(ink({ straight: true, closed: true, fill: '#d6e4f7' })), '#d6e4f7');
		assert.equal(markupFill(ink({ straight: true, fill: '#d6e4f7' })), null);
		assert.equal(markupFill(ink({ fill: '#d6e4f7' })), null);
		// A "polygon" of two points encloses nothing.
		assert.equal(isPolygon(ink({ straight: true, closed: true, points: [0, 0, 10, 10] })), false);
	});
});

describe('shapes: outlines', () => {
	it('puts a triangle point up in its box, and a diamond on its side midpoints', () => {
		assert.deepEqual(boxShapePoints({ x: 0, y: 0, w: 100, h: 80 }, 'triangle'), [50, 0, 100, 80, 0, 80]);
		assert.deepEqual(boxShapePoints({ x: 0, y: 0, w: 100, h: 80 }, 'diamond'), [50, 0, 100, 40, 50, 80, 0, 40]);
	});

	it('draws a rounded rectangle with corner arcs, and a plain one not at all', () => {
		const rounded = boxShapePath(box({ rounded: true }));
		// A fifth of the shorter side (80): 16.
		assert.match(rounded, /^M16 0L84 0A16 16 0 0 1 100 16/);
		assert.equal(rounded.match(/A/g).length, 4);
		assert.equal(boxShapePath(box()), null);
	});

	it('draws a polygon or polyline point to point, and freehand smoothed', () => {
		assert.equal(inkMarkupPath(ink({ straight: true, closed: true })), 'M0 0L100 0L100 100L0 100Z');
		assert.equal(inkMarkupPath(ink({ straight: true })), 'M0 0L100 0L100 100L0 100');
		assert.match(inkMarkupPath(ink()), /Q/);
	});
});

describe('shapes: picking, erasing and filling', () => {
	it("picks a triangle by its own edges, not its box's corners", () => {
		const triangle = box({ shape: 'triangle' });
		// On the left slope (from (50,0) down to (0,80)), and on the base.
		assert.equal(hitTestMarkup(triangle, 25, 40, 1), true);
		assert.equal(hitTestMarkup(triangle, 50, 80, 1), true);
		// The box's top-left corner is empty space for a triangle.
		assert.equal(hitTestMarkup(triangle, 2, 2, 1), false);
		assert.equal(pickMarkup([triangle], 5, 5, 1), null);
		assert.equal(pickMarkup([triangle], 50, 60, 1), triangle);
	});

	it('treats a filled triangle as solid', () => {
		assert.equal(hitTestMarkup(box({ shape: 'triangle' }), 50, 60, 1), false);
		assert.equal(hitTestMarkup(box({ shape: 'triangle', fill: '#dcebd9' }), 50, 60, 1), true);
	});

	it('closes a polygon for picking but leaves a polyline open', () => {
		// The closing edge runs (0,100) back to (0,0).
		assert.equal(hitTestMarkup(ink({ straight: true, closed: true }), 0, 50, 1), true);
		assert.equal(hitTestMarkup(ink({ straight: true }), 0, 50, 1), false);
	});

	it('fills the innermost shape under the bucket, polygons included', () => {
		const big = box({ id: 'big', w: 200, h: 200 });
		const diamond = box({ id: 'diamond', x: 50, y: 50, w: 100, h: 100, shape: 'diamond' });
		const polygon = ink({ id: 'poly', straight: true, closed: true, points: [90, 90, 110, 90, 110, 110, 90, 110] });
		assert.equal(pickFillTarget([big, diamond, polygon], 100, 100).id, 'poly');
		// Inside the diamond's box but outside the diamond: the big box underneath.
		assert.equal(pickFillTarget([big, diamond], 55, 55).id, 'big');
		// A polyline holds no paint.
		assert.equal(pickFillTarget([ink({ straight: true, points: [0, 0, 100, 0, 100, 100, 0, 100] })], 50, 50), null);
	});
});

describe('shapes: editing', () => {
	it('gives a polygon a handle on every corner, and moves just that corner', () => {
		const polygon = ink({ straight: true, closed: true });
		assert.deepEqual(markupHandles(polygon).map((handle) => handle.handle), ['v0', 'v1', 'v2', 'v3']);
		const moved = resizeMarkup(polygon, 'v2', 120, 130, false);
		assert.deepEqual(moved.points, [0, 0, 100, 0, 120, 130, 0, 100]);
	});

	it('still stretches a freehand stroke by its corners', () => {
		assert.deepEqual(markupHandles(ink()).map((handle) => handle.handle), ['nw', 'ne', 'sw', 'se']);
	});
});

/** The first page's drawing operators, as text. */
async function firstPageOperators(bytes) {
	const pdf = await PDFDocument.load(bytes);
	const contents = pdf.getPage(0).node.Contents();
	if (!contents) return '';
	const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents];
	return streams
		.filter((stream) => stream instanceof PDFRawStream)
		.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
		.join('\n');
}

describe('shapes: in the PDF', () => {
	it('exports a triangle as three sides, not a rectangle', async () => {
		const page = DRAWING_FIRST_PAGE.page;
		const doc = new Y.Doc();
		doc.getMap('markups').set('t', box({ id: 't', page, x: 100, y: 100, w: 100, h: 80, shape: 'triangle' }));
		const operators = await firstPageOperators(await buildDrawingPdf(doc, 'triangle.pdf'));
		// A closed path of a move and two lines, in page units (the y flip is a transform before it).
		assert.match(operators, /150 100 m\n200 180 l\n100 180 l\nh/);
	});

	it('exports a filled polygon filled', async () => {
		const page = DRAWING_FIRST_PAGE.page;
		const doc = new Y.Doc();
		doc.getMap('markups').set('p', ink({ id: 'p', page, straight: true, closed: true, fill: '#d6e4f7', points: [100, 100, 200, 100, 150, 180] }));
		const operators = await firstPageOperators(await buildDrawingPdf(doc, 'polygon.pdf'));
		// The fill colour (#d6e4f7), then a filled path.
		assert.match(operators, /0\.83\d* 0\.89\d* 0\.96\d* rg/);
		assert.match(operators, /\nh\nf\n/);
	});
});
