import type * as Y from 'yjs';
import { readDrawingBackgroundColorFromMetadata } from '../../../core/drawingBackground';
import { drawingBlankPages, drawingMarkups } from './drawingPages';
import { orderedLayers, sortByLayer } from './markupLayers';
import { isBlankPage, type BlankPage } from './markupSheets';
import { compareMarkupStack } from './markupTypes';

// A drawing note as a PDF: its pages, with what's drawn on them, through the same writer that marks
// up a document's PDF (exportMarkupPdf.ts). A drawing has no PDF of its own, so the writer gets an
// empty one and every page goes in as one of its blank pages, the way it adds blank pages to a
// marked-up document. Loaded lazily by core/export/exportNote.ts.

export async function buildDrawingPdf(doc: Y.Doc, fileName: string): Promise<Uint8Array> {
	const [lib, { buildMarkedUpPdf }] = await Promise.all([import('pdf-lib'), import('./exportMarkupPdf')]);
	// addDefaultPage: false, or pdf-lib quietly adds a blank page to a document that has none.
	const empty = await (await lib.PDFDocument.create()).save({ addDefaultPage: false });
	const stored = Array.from(doc.getMap<BlankPage>('blankPages').values()).filter(isBlankPage);
	const layers = orderedLayers(doc.getMap('layers').values());
	return buildMarkedUpPdf({
		pdfBytes: empty,
		// Only ever asked for a real page of the source PDF, and the empty one has none.
		pages: { getPage: () => Promise.reject(new Error('a drawing has no PDF pages')) },
		// Bottom layer first, so a top layer prints on top, as in the document export.
		items: sortByLayer(drawingMarkups(doc).filter((item) => item.kind !== 'comment').sort(compareMarkupStack), layers),
		replies: [],
		includeResolved: false,
		fileName,
		// Only the comment summary page uses it, and drawings have no comments.
		t: (key) => key,
		blankPages: drawingBlankPages(stored),
		blankPageColor: readDrawingBackgroundColorFromMetadata(doc.getMap('metadata')),
	});
}
