'use strict';

// Tests for NoteDocuments/markup/exportDrawingPdf.ts: a drawing note exported as a PDF. A drawing
// has no PDF of its own, so every page goes in as a blank page of an empty PDF, through the same
// writer that marks up documents.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { PDFDocument } = require('pdf-lib');
const { buildDrawingPdf } = require('../src/components/NoteDocuments/markup/exportDrawingPdf.ts');
const { DRAWING_FIRST_PAGE } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const base = (id, page, createdAt) => ({ id, page, color: '#111827', width: 3, createdAt, updatedAt: createdAt });

describe('drawing PDF export', () => {
	it('exports the implied first page with what is drawn on it', async () => {
		const doc = new Y.Doc();
		const markups = doc.getMap('markups');
		markups.set('a', { ...base('a', DRAWING_FIRST_PAGE.page, 1), kind: 'rect', x: 100, y: 100, w: 200, h: 100 });
		markups.set('b', { ...base('b', DRAWING_FIRST_PAGE.page, 2), kind: 'ink', points: [10, 10, 60, 40, 120, 20] });
		markups.set('c', { ...base('c', DRAWING_FIRST_PAGE.page, 3), kind: 'text', x: 400, y: 300, w: 160, h: 24, text: 'Kitchen island', fontSize: 14 });
		const bytes = await buildDrawingPdf(doc, 'kitchen.pdf');
		const pdf = await PDFDocument.load(bytes);
		assert.equal(pdf.getPageCount(), 1);
		assert.deepEqual(pdf.getPage(0).getSize(), { width: 792, height: 612 });
	});

	it('exports every stored page in order, an empty one included', async () => {
		const doc = new Y.Doc();
		const second = { id: 'p2', page: 1_000_123, after: 0, width: 612, height: 792, paper: 'plain', createdAt: 1_000 };
		doc.getMap('blankPages').set(DRAWING_FIRST_PAGE.id, DRAWING_FIRST_PAGE);
		doc.getMap('blankPages').set(second.id, second);
		doc.getMap('markups').set('a', { ...base('a', second.page, 1), kind: 'ellipse', x: 50, y: 50, w: 100, h: 80 });
		const pdf = await PDFDocument.load(await buildDrawingPdf(doc, 'two.pdf'));
		assert.equal(pdf.getPageCount(), 2);
		assert.deepEqual(pdf.getPage(0).getSize(), { width: 792, height: 612 });
		assert.deepEqual(pdf.getPage(1).getSize(), { width: 612, height: 792 });
	});
});
