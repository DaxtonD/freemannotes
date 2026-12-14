'use strict';

// Filled rectangles and ellipses (shared by PDF markup and drawings): what counts as a fill, that
// a filled box is solid for picking and erasing while an outline isn't, what the tools draw with,
// and that a filled box goes through the PDF export.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument } = require('pdf-lib');
const { markupFill, isMarkup } = require('../src/components/NoteDocuments/markup/markupTypes.ts');
const { hitTestMarkup } = require('../src/components/NoteDocuments/markup/markupGeometry.ts');
const { styleForTool } = require('../src/components/NoteDocuments/markup/markupPrefs.ts');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const box = (kind, extra = {}) => ({ id: kind, kind, page: 1, color: '#111827', width: 3, x: 100, y: 100, w: 200, h: 100, createdAt: 1, updatedAt: 1, ...extra });

describe('box fill', () => {
	it('reads a #rrggbb fill, and anything else as none', () => {
		assert.equal(markupFill(box('rect', { fill: '#dcebd9' })), '#dcebd9');
		assert.equal(markupFill(box('ellipse', { fill: '#D6E4F7' })), '#D6E4F7');
		assert.equal(markupFill(box('rect')), null);
		assert.equal(markupFill(box('rect', { fill: 'red' })), null);
		assert.equal(markupFill(box('rect', { fill: 7 })), null);
		// Only boxes fill.
		assert.equal(markupFill({ ...box('line'), x1: 0, y1: 0, x2: 1, y2: 1, fill: '#dcebd9' }), null);
	});

	it('keeps a box with a fill it does not understand (the outline still shows)', () => {
		assert.equal(isMarkup(box('rect', { fill: 'linear-gradient(red, blue)' })), true);
	});

	it('makes a filled box solid for picking and erasing; an outline is only its edge', () => {
		const middle = [200, 150];
		assert.equal(hitTestMarkup(box('rect', { fill: '#dcebd9' }), ...middle, 2), true);
		assert.equal(hitTestMarkup(box('rect'), ...middle, 2), false);
		assert.equal(hitTestMarkup(box('ellipse', { fill: '#dcebd9' }), ...middle, 2), true);
		assert.equal(hitTestMarkup(box('ellipse'), ...middle, 2), false);
		// The edge picks either way; outside the box picks neither.
		assert.equal(hitTestMarkup(box('rect'), 100, 150, 2), true);
		assert.equal(hitTestMarkup(box('rect', { fill: '#dcebd9' }), 40, 40, 2), false);
		// An ellipse's bounding-box corner is outside the ellipse, filled or not.
		assert.equal(hitTestMarkup(box('ellipse', { fill: '#dcebd9' }), 104, 104, 2), false);
	});

	it('gives rectangles and ellipses the remembered fill, and nothing else a fill', () => {
		const prefs = { penColor: '#111827', penWidth: 3, highlighterColor: '#facc15', highlighterWidth: 18, boxFill: '#f7e7c2' };
		assert.equal(styleForTool(prefs, 'rect').fill, '#f7e7c2');
		assert.equal(styleForTool(prefs, 'ellipse').fill, '#f7e7c2');
		assert.equal(styleForTool({ ...prefs, boxFill: null }, 'rect').fill, null);
		assert.equal('fill' in styleForTool(prefs, 'pen'), false);
		assert.equal('fill' in styleForTool(prefs, 'line'), false);
	});

	it('exports filled boxes to PDF', async () => {
		const doc = new Y.Doc();
		doc.getMap('markups').set('a', { ...box('rect', { fill: '#dcebd9' }), page: DRAWING_FIRST_PAGE.page });
		doc.getMap('markups').set('b', { ...box('ellipse', { fill: '#d6e4f7' }), id: 'b', page: DRAWING_FIRST_PAGE.page, x: 400 });
		const pdf = await PDFDocument.load(await buildDrawingPdf(doc, 'filled.pdf'));
		assert.equal(pdf.getPageCount(), 1);
	});
});
