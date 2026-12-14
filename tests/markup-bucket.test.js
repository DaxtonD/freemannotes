'use strict';

// The fill bucket (drawings only): a tap fills the innermost box or ellipse you can see at that
// spot, or, on empty page, colours the page. The page colour is the note's drawingBackgroundColor,
// and it shows in the PDF export too.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const { pickFillTarget } = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');

const base = { page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
const rect = (id, x, y, w, h, extra = {}) => ({ ...base, id, kind: 'rect', x, y, w, h, ...extra });
const ellipse = (id, x, y, w, h, extra = {}) => ({ ...base, id, kind: 'ellipse', x, y, w, h, ...extra });
const idAt = (items, x, y) => pickFillTarget(items, x, y)?.id ?? null;

describe('fill bucket: which shape a tap fills', () => {
	const big = rect('big', 0, 0, 200, 200);
	const small = rect('small', 50, 50, 40, 40);

	it('fills the small box inside a big one, whichever was drawn first', () => {
		assert.equal(idAt([small, big], 60, 60), 'small');
		assert.equal(idAt([big, small], 60, 60), 'small');
	});

	it('fills the big one outside the small one, and nothing off both', () => {
		assert.equal(idAt([small, big], 150, 150), 'big');
		assert.equal(idAt([small, big], 250, 250), null);
	});

	it("can't reach a box hidden under a filled one", () => {
		const coverAbove = rect('cover', 0, 0, 200, 200, { fill: '#dcebd9' });
		assert.equal(idAt([small, coverAbove], 60, 60), 'cover');
	});

	it('sees a filled box through an outline drawn over it', () => {
		const filledSmall = rect('small', 50, 50, 40, 40, { fill: '#d6e4f7' });
		assert.equal(idAt([filledSmall, big], 60, 60), 'small');
	});

	it("an ellipse's corner is outside it", () => {
		const round = ellipse('round', 0, 0, 100, 100);
		assert.equal(idAt([round], 50, 50), 'round');
		assert.equal(idAt([round], 5, 5), null);
	});

	it('a turned box is filled where it shows, not where it was upright', () => {
		// 100 by 10, centre (50, 5); turned 90° it stands x 45-55, y -45-55.
		const bar = rect('bar', 0, 0, 100, 10, { rotation: 90 });
		assert.equal(idAt([bar], 50, -30), 'bar');
		assert.equal(idAt([bar], 90, 5), null);
	});

	it('ignores everything that is not a box or an ellipse', () => {
		const stroke = { ...base, id: 'ink', kind: 'ink', points: [0, 0, 100, 100] };
		assert.equal(idAt([stroke], 50, 50), null);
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

describe('fill bucket: the page colour in the PDF', () => {
	it('paints a coloured page under everything, and leaves a white one alone', async () => {
		const coloured = new Y.Doc();
		coloured.getMap('metadata').set('drawingBackgroundColor', '#31496d');
		const white = new Y.Doc();
		white.getMap('metadata').set('drawingBackgroundColor', '#ffffff');
		const colouredOps = await firstPageOperators(await buildDrawingPdf(coloured, 'navy.pdf'));
		const whiteOps = await firstPageOperators(await buildDrawingPdf(white, 'white.pdf'));
		// #31496d is 49/255, 73/255, 109/255 as a fill colour, then a filled path (pdf-lib draws a
		// rectangle as four lines and `f`, not `re`). A white page draws nothing at all.
		assert.match(colouredOps, /0\.19\d* 0\.28\d* 0\.42\d* rg/);
		assert.match(colouredOps, /\nh\nf\n/);
		assert.doesNotMatch(whiteOps, / rg\n/);
	});
});
