'use strict';

// Line styles (shared by PDF markup and drawings): pen strokes, lines, arrows, rectangles and
// ellipses can be dashed or dotted. Absent is solid; anything unknown is solid too, and never makes
// a markup vanish. The page, the thumbnail and the PDF all use the same dash pattern.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
const { isMarkup, lineDashArray, markupDash } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const base = { id: 'a', page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
const line = (extra = {}) => ({ ...base, kind: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...extra });

describe('line styles: reading them', () => {
	it('reads dashed and dotted, and solid for anything else', () => {
		assert.equal(markupDash(line({ dash: 'dashed' })), 'dashed');
		assert.equal(markupDash(line({ dash: 'dotted' })), 'dotted');
		assert.equal(markupDash(line()), null);
		assert.equal(markupDash(line({ dash: 'wavy' })), null);
	});

	it('never gives a highlighter, a cloud or a symbol a line style', () => {
		assert.equal(markupDash({ ...base, kind: 'ink', points: [0, 0, 5, 5], highlighter: true, dash: 'dashed' }), null);
		assert.equal(markupDash({ ...base, kind: 'cloud', points: [0, 0, 5, 0, 5, 5], arc: 4, dash: 'dashed' }), null);
		assert.equal(markupDash({ ...base, kind: 'symbol', symbol: 'duplex', x: 0, y: 0, w: 10, h: 10, rotation: 0, dash: 'dashed' }), null);
		assert.equal(markupDash({ ...base, kind: 'ink', points: [0, 0, 5, 5], dash: 'dotted' }), 'dotted');
	});

	it("doesn't drop a markup over a line style it doesn't know", () => {
		assert.equal(isMarkup(line({ dash: 'wavy' })), true);
		assert.equal(isMarkup({ ...base, kind: 'rect', x: 0, y: 0, w: 10, h: 10, dash: 42 }), true);
	});

	it('sizes the pattern by the stroke width', () => {
		assert.deepEqual(lineDashArray('dashed', 2), [6, 6]);
		assert.deepEqual(lineDashArray('dotted', 2), [0, 5]);
		assert.equal(lineDashArray(null, 2), null);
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

describe('line styles: in the PDF', () => {
	it('draws a dashed line dashed and a solid one solid', async () => {
		const page = DRAWING_FIRST_PAGE.page;
		const dashedDoc = new Y.Doc();
		dashedDoc.getMap('markups').set('d', line({ id: 'd', page, x1: 100, y1: 100, x2: 300, y2: 100, dash: 'dashed' }));
		const solidDoc = new Y.Doc();
		solidDoc.getMap('markups').set('s', line({ id: 's', page, x1: 100, y1: 100, x2: 300, y2: 100 }));
		// A dash pattern is the `d` operator: [on off] phase d.
		assert.match(await firstPageOperators(await buildDrawingPdf(dashedDoc, 'dashed.pdf')), /\[6 6\] 0 d/);
		assert.doesNotMatch(await firstPageOperators(await buildDrawingPdf(solidDoc, 'solid.pdf')), /\[[\d. ]+\] 0 d/);
	});
});
