import type * as Y from 'yjs';
import { buildMarkedUpPdf } from './exportMarkupPdf';
import { loadPdfjs } from './loadPdfjs';
import { sortByLayer } from './markupLayers';
import { DEFAULT_OVERLAY_OPACITY } from './markupOverlays';
import { readMarkupContents } from './markupStore';

/**
 * A document's PDF with its markup drawn in, from a markup doc that isn't open in the viewer. The
 * workspace export uses it. Everything goes in, resolved comments too: an export is for keeping, so
 * leaving something out would be the wrong way to be wrong.
 */
export async function buildMarkedUpCopy(args: { pdf: Blob; markup: Y.Doc; fileName: string; t: (key: string) => string }): Promise<Uint8Array> {
	const pdfBytes = new Uint8Array(await args.pdf.arrayBuffer());
	const contents = readMarkupContents(args.markup);
	// pdf.js takes over the bytes it's handed, so it gets a copy and pdf-lib keeps the original.
	const loading = (await loadPdfjs()).getDocument({ data: pdfBytes.slice(), isEvalSupported: false });
	try {
		return await buildMarkedUpPdf({
			pdfBytes,
			pages: await loading.promise,
			items: sortByLayer(contents.items, contents.layers),
			replies: contents.replies,
			includeResolved: true,
			fileName: args.fileName,
			t: args.t,
			pageScales: contents.pageScales,
			blankPages: contents.blankPages,
			overlays: contents.overlays.map((overlay) => ({ overlay, opacity: DEFAULT_OVERLAY_OPACITY })),
			noScaleLabel: args.t('documents.markupNoScale'),
		});
	} finally {
		void loading.destroy();
	}
}
