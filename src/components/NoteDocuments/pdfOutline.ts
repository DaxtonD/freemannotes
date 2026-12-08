// The PDF's own bookmarks (its "outline"). Plan sets exported from Revit, AutoCAD or Bluebeam
// usually carry one entry per sheet, "E-101 Lighting Plan - Level 1" and so on, which is a sheet
// index somebody already typed up for free. Shown read-only under the document's own bookmarks.

import type { PDFDocumentProxy } from 'pdfjs-dist';

export type PdfOutlineEntry = {
	title: string;
	/** 1-based page it goes to. Entries that go nowhere (web links, broken targets) are left out. */
	page: number;
	/** 0 for the top level, 1 for a child of that, and so on. */
	depth: number;
};

// An outline is nested and has no size limit; a generated one can run to thousands of entries.
// Past this the list has stopped being a quick way to get anywhere anyway.
const MAX_OUTLINE_ENTRIES = 500;

type OutlineNode = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>[number];

/** Turns a destination (a name, or the explicit [pageRef, ...] array) into a 1-based page number. */
async function pageOfDestination(pdf: PDFDocumentProxy, dest: OutlineNode['dest']): Promise<number | null> {
	try {
		const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
		if (!Array.isArray(explicit) || explicit.length === 0) return null;
		const target: unknown = explicit[0];
		// Most PDFs point at a page object; a few write a plain page index instead.
		if (typeof target === 'number') return Number.isInteger(target) && target >= 0 && target < pdf.numPages ? target + 1 : null;
		if (target && typeof target === 'object') return (await pdf.getPageIndex(target as Parameters<PDFDocumentProxy['getPageIndex']>[0])) + 1;
	} catch {
		// A broken destination is just an entry we can't follow.
	}
	return null;
}

/** The outline flattened in reading order, with each entry's page resolved. Empty when there isn't one. */
export async function readPdfOutline(pdf: PDFDocumentProxy): Promise<PdfOutlineEntry[]> {
	let outline: OutlineNode[] | null;
	try {
		outline = await pdf.getOutline();
	} catch (error) {
		console.warn('[pdf-viewer] could not read the PDF outline', error);
		return [];
	}
	const entries: PdfOutlineEntry[] = [];
	const walk = async (nodes: readonly OutlineNode[], depth: number): Promise<void> => {
		for (const node of nodes) {
			if (entries.length >= MAX_OUTLINE_ENTRIES) return;
			const page = node.dest ? await pageOfDestination(pdf, node.dest) : null;
			const title = (node.title ?? '').trim();
			if (page !== null && title) entries.push({ title, page, depth });
			// Children still count when their parent goes nowhere: a heading entry often has no target.
			if (node.items?.length) await walk(node.items, page !== null && title ? depth + 1 : depth);
		}
	};
	await walk(outline ?? [], 0);
	return entries;
}

/**
 * A title for each page the outline points at, so the thumbnails and the overlay picker can say
 * "E-101 Lighting Plan" too, not only the bookmarks panel. Where several entries land on one page
 * the deepest wins: plan sets nest sheets under a discipline heading ("Electrical" > "E-101 ...")
 * that points at the same page as its first sheet, and the sheet is the name you want. Ties go to
 * the first in reading order. Pages nothing points at get no title rather than the previous one's.
 */
export function outlineTitlesByPage(entries: readonly PdfOutlineEntry[]): Map<number, string> {
	const titles = new Map<number, string>();
	const depths = new Map<number, number>();
	for (const entry of entries) {
		const known = depths.get(entry.page);
		if (known !== undefined && known >= entry.depth) continue;
		titles.set(entry.page, entry.title);
		depths.set(entry.page, entry.depth);
	}
	return titles;
}

/**
 * The names people see on pages: their own (shared in the markup) over the PDF's. Hands back the
 * same map when the PDF has none to add, so nothing downstream re-renders for nothing.
 */
export function withOutlineTitles(
	names: ReadonlyMap<number, string>,
	outlineTitles: ReadonlyMap<number, string>,
): ReadonlyMap<number, string> {
	if (outlineTitles.size === 0) return names;
	const merged = new Map(outlineTitles);
	for (const [page, name] of names) merged.set(page, name);
	return merged;
}
