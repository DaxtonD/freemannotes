'use strict';

// The marked-up PDF puts blank pages added in the markup where the viewer shows them, at their own
// size, with their graph paper and whatever was drawn on them (markup/exportMarkupPdf.ts).

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { buildMarkedUpPdf } = require('../src/components/NoteDocuments/markup/exportMarkupPdf.ts');
const { BLANK_PAGE_MIN } = require('../src/components/NoteDocuments/markup/markupSheets.ts');

async function twoPagePdf() {
	const doc = await PDFDocument.create();
	doc.addPage([612, 792]);
	doc.addPage([612, 792]);
	return doc.save();
}

// What pdf.js would report for an unrotated page: scale-1 viewport, y flipped.
const viewports = (sizes) => ({
	getPage: async (number) => ({
		getViewport: () => ({ transform: [1, 0, 0, -1, 0, sizes[number - 1].height], width: sizes[number - 1].width, height: sizes[number - 1].height }),
	}),
});

const t = (key) => ({ 'documents.pageLabel': 'Page', 'documents.markupComments': 'Comments' }[key] ?? key);
const blankPage = BLANK_PAGE_MIN + 4242;

describe('exporting blank pages', () => {
	it('inserts them in reading order, at their own size, and draws their markup', async () => {
		const bytes = await buildMarkedUpPdf({
			pdfBytes: await twoPagePdf(),
			pages: viewports([{ width: 612, height: 792 }, { width: 612, height: 792 }]),
			items: [
				{ id: 'ink', kind: 'ink', page: blankPage, color: '#e02424', width: 2, points: [10, 10, 200, 200], createdAt: 1, updatedAt: 1 },
				{ id: 'c1', kind: 'comment', page: blankPage, color: '#1c64f2', width: 1, x: 50, y: 50, number: 1, text: 'on the blank page', status: 'open', createdAt: 2, updatedAt: 2 },
			],
			replies: [],
			includeResolved: true,
			fileName: 'plan.pdf',
			t,
			blankPages: [{ id: 'b1', page: blankPage, after: 1, width: 1224, height: 792, paper: 'graph', createdAt: 5 }],
		});
		const out = await PDFDocument.load(bytes);
		// Page 1, the blank page, page 2, then the comment summary.
		assert.equal(out.getPageCount(), 4);
		assert.deepEqual(out.getPage(1).getSize(), { width: 1224, height: 792 });
		assert.deepEqual(out.getPage(0).getSize(), { width: 612, height: 792 });
		assert.deepEqual(out.getPage(2).getSize(), { width: 612, height: 792 });
		// Something was drawn on the blank page: the grid and the ink.
		const contents = out.getPage(1).node.Contents();
		assert.ok(contents, 'the blank page has content');
	});

	it('exports blank pages even with nothing drawn anywhere', async () => {
		const bytes = await buildMarkedUpPdf({
			pdfBytes: await twoPagePdf(),
			pages: viewports([{ width: 612, height: 792 }, { width: 612, height: 792 }]),
			items: [],
			replies: [],
			includeResolved: true,
			fileName: 'plan.pdf',
			t,
			blankPages: [
				{ id: 'front', page: BLANK_PAGE_MIN + 1, after: 0, width: 612, height: 792, paper: 'plain', createdAt: 1 },
				{ id: 'end', page: BLANK_PAGE_MIN + 2, after: 2, width: 612, height: 792, paper: 'plain', createdAt: 1 },
			],
		});
		const out = await PDFDocument.load(bytes);
		assert.equal(out.getPageCount(), 4);
	});
});
