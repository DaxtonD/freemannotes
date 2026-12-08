'use strict';

// Sheet overlays in the marked-up PDF (markup/exportMarkupPdf.ts): the overlaid page goes onto the
// sheet as an embedded vector copy, on real and added pages alike, without adding pages.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, PDFName, PDFDict } = require('pdf-lib');
const { buildMarkedUpPdf } = require('../src/components/NoteDocuments/markup/exportMarkupPdf.ts');
const { BLANK_PAGE_MIN } = require('../src/components/NoteDocuments/markup/markupSheets.ts');

async function twoPagePdf() {
	const doc = await PDFDocument.create();
	doc.addPage([612, 792]).drawText('sheet one', { x: 72, y: 700 });
	doc.addPage([612, 792]).drawText('sheet two', { x: 72, y: 700 });
	return doc.save();
}

const viewports = {
	getPage: async () => ({ getViewport: () => ({ transform: [1, 0, 0, -1, 0, 792], width: 612, height: 792 }) }),
};

/** How many XObjects (embedded pages, images) a page draws. */
function xObjectCount(page) {
	const resources = page.node.Resources();
	const xObjects = resources && resources.lookupMaybe(PDFName.of('XObject'), PDFDict);
	return xObjects ? xObjects.keys().length : 0;
}

const overlay = (patch) => ({ id: 'o1', page: 1, sourcePage: 2, matrix: [1, 0, 0, 1, 50, 20], tint: '#1c64f2', createdAt: 1, ...patch });

describe('exporting sheet overlays', () => {
	it('draws the overlaid page onto the sheet as an embedded copy, adding no pages', async () => {
		const bytes = await buildMarkedUpPdf({
			pdfBytes: await twoPagePdf(),
			pages: viewports,
			items: [],
			replies: [],
			includeResolved: true,
			fileName: 'plan.pdf',
			t: (key) => key,
			overlays: [{ overlay: overlay(), opacity: 0.5 }],
		});
		const out = await PDFDocument.load(bytes);
		assert.equal(out.getPageCount(), 2);
		assert.equal(xObjectCount(out.getPage(0)), 1, 'page 1 carries the overlay');
		assert.equal(xObjectCount(out.getPage(1)), 0, 'page 2 is untouched');
	});

	it('works on an added blank page too', async () => {
		const blank = BLANK_PAGE_MIN + 9;
		const bytes = await buildMarkedUpPdf({
			pdfBytes: await twoPagePdf(),
			pages: viewports,
			items: [],
			replies: [],
			includeResolved: true,
			fileName: 'plan.pdf',
			t: (key) => key,
			blankPages: [{ id: 'b', page: blank, after: 2, width: 612, height: 792, paper: 'plain', createdAt: 1 }],
			overlays: [{ overlay: overlay({ page: blank, sourcePage: 1 }), opacity: 0.5 }],
		});
		const out = await PDFDocument.load(bytes);
		assert.equal(out.getPageCount(), 3);
		assert.equal(xObjectCount(out.getPage(2)), 1);
	});
});
