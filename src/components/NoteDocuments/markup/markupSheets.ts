import type * as Y from 'yjs';

// Blank pages, added to a PDF in its markup rather than as a new version of the file, and the
// list of sheets the viewer shows: the PDF's own pages in order, with any blank pages slotted in
// after the page they were added after.
//
// (The only Yjs here is a type: resizeBlankPageIn works on the map markupStore hands it.)
//
// Markup only records `page: number`, so a blank page needs a page number of its own that no real
// page and no other blank page will ever have. It can't be "one more than the last page": two
// people adding a page offline would both make page 13, and once they sync, their sketches land on
// one sheet with nothing to say which was whose. So the number is random and far above any real
// page count, and the order on screen is kept separately (`after`, then when it was added).

export type BlankPaper = 'plain' | 'graph';

export type BlankPage = {
	id: string;
	/** Its page number in the markup. Random, at or above BLANK_PAGE_MIN, never reused. */
	page: number;
	/** The real page it comes after (0: before the first page). */
	after: number;
	/** Page units, same as the sheet it was added next to. */
	width: number;
	height: number;
	paper: BlankPaper;
	createdAt: number;
};

/** One sheet as the viewer shows it, in reading order. */
export type Sheet = {
	/** The markup page number: the PDF page number for a real page, the blank page's own otherwise. */
	page: number;
	/** The PDF page to draw, or null for a blank page. */
	pdfPage: number | null;
	width: number;
	height: number;
	blank: BlankPage | null;
};

/** Well above any real PDF's page count, so a blank page's number can't be mistaken for one. */
export const BLANK_PAGE_MIN = 1_000_000;
const BLANK_PAGE_SPREAD = 2 ** 30;

export function isBlankPageNumber(page: number): boolean {
	return page >= BLANK_PAGE_MIN;
}

export function newBlankPageNumber(random: () => number = Math.random): number {
	return BLANK_PAGE_MIN + Math.floor(random() * BLANK_PAGE_SPREAD);
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isBlankPage(value: unknown): value is BlankPage {
	if (!value || typeof value !== 'object') return false;
	const blank = value as Partial<BlankPage>;
	return typeof blank.id === 'string'
		&& isNumber(blank.page)
		&& Number.isInteger(blank.page)
		&& isBlankPageNumber(blank.page)
		&& isNumber(blank.after)
		&& blank.after >= 0
		&& isNumber(blank.width)
		&& blank.width > 0
		&& isNumber(blank.height)
		&& blank.height > 0
		&& (blank.paper === 'plain' || blank.paper === 'graph')
		&& isNumber(blank.createdAt);
}

export type ResizeBlankPageArgs = {
	/** The blank page's markup page number. */
	page: number;
	width: number;
	height: number;
	/** Pages to store first if they aren't yet: resizing a drawing's implied first page stores it. */
	alsoStore?: readonly BlankPage[];
};

/**
 * Gives a blank page a new size (markupStore.resizeBlankPage runs this in one transaction). Only
 * the page's own entry changes: markup is placed in page units from the top-left corner, so
 * everything drawn on it stays exactly where it was.
 */
export function resizeBlankPageIn(blankPages: Y.Map<BlankPage>, args: ResizeBlankPageArgs): void {
	const { page, width, height } = args;
	if (!isNumber(width) || !isNumber(height) || width <= 0 || height <= 0) return;
	for (const extra of args.alsoStore ?? []) {
		if (!blankPages.has(extra.id)) blankPages.set(extra.id, extra);
	}
	for (const [id, blank] of Array.from(blankPages.entries())) {
		if (!isBlankPage(blank) || blank.page !== page) continue;
		if (blank.width === width && blank.height === height) continue;
		blankPages.set(id, { ...blank, width, height });
	}
}

/**
 * The sheets in reading order: each real page, then the blank pages added after it, oldest first.
 * A blank page "after" a page this version doesn't have (it can't happen today, but markup is
 * shared data) goes at the end rather than disappearing with whatever was drawn on it. Should two
 * blank pages ever share a number, the first keeps it and the other is left out rather than
 * having two sheets fight over the same markup.
 */
export function buildSheets(pdfSizes: readonly { width: number; height: number }[], blanks: readonly BlankPage[]): Sheet[] {
	const ordered = [...blanks].sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
	const byAfter = new Map<number, BlankPage[]>();
	const seen = new Set<number>();
	for (const blank of ordered) {
		if (seen.has(blank.page)) continue;
		seen.add(blank.page);
		const after = blank.after <= pdfSizes.length ? blank.after : pdfSizes.length;
		const group = byAfter.get(after) ?? [];
		group.push(blank);
		byAfter.set(after, group);
	}
	const sheets: Sheet[] = [];
	const addBlanks = (after: number): void => {
		for (const blank of byAfter.get(after) ?? []) {
			sheets.push({ page: blank.page, pdfPage: null, width: blank.width, height: blank.height, blank });
		}
	};
	addBlanks(0);
	pdfSizes.forEach((size, index) => {
		sheets.push({ page: index + 1, pdfPage: index + 1, width: size.width, height: size.height, blank: null });
		addBlanks(index + 1);
	});
	return sheets;
}

// ── Graph paper ──
//
// Quarter-inch squares at the sheet's own scale (18 points), with every fourth line heavier, the
// way engineering pads come. In page units, so the grid zooms with the page like everything else.

export const GRAPH_SQUARE_UNITS = 18;
export const GRAPH_MAJOR_EVERY = 4;
export const GRAPH_MINOR_COLOR = '#c7d7ea';
export const GRAPH_MAJOR_COLOR = '#93b3d6';
export const GRAPH_MINOR_WIDTH = 0.35;
export const GRAPH_MAJOR_WIDTH = 0.7;

/** Every grid line on a sheet, split into light and heavy, each as [x1, y1, x2, y2]. */
export function graphLines(width: number, height: number): { minor: number[][]; major: number[][] } {
	const minor: number[][] = [];
	const major: number[][] = [];
	for (let index = 1; index * GRAPH_SQUARE_UNITS < width; index += 1) {
		const x = index * GRAPH_SQUARE_UNITS;
		(index % GRAPH_MAJOR_EVERY === 0 ? major : minor).push([x, 0, x, height]);
	}
	for (let index = 1; index * GRAPH_SQUARE_UNITS < height; index += 1) {
		const y = index * GRAPH_SQUARE_UNITS;
		(index % GRAPH_MAJOR_EVERY === 0 ? major : minor).push([0, y, width, y]);
	}
	return { minor, major };
}
