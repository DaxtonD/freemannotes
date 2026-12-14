import type * as Y from 'yjs';
import { BLANK_PAGE_MIN, type BlankPage } from './markupSheets';
import { isMarkup, type Markup } from './markupTypes';

// A drawing note's pages. A drawing is markup on blank pages (markupSheets.ts), kept in the note's
// own Yjs doc (markupStore.useDocMarkup), with no PDF anywhere.
//
// A drawing always has at least one page, but that page is never written just because someone
// opened the drawing: a doc with no pages stored shows DRAWING_FIRST_PAGE instead, and it's only
// stored once a second page is added (so the order holds). Writing it on open would be a change on
// every open, viewers included, and a device that hadn't synced yet could bring back a first page
// someone had deleted. Its id, number and createdAt are fixed, so two devices storing it at once
// store the very same entry.

/** Letter, landscape (11 × 8.5 in), in page units (points): the same scale as a PDF page. */
export const DRAWING_PAGE_WIDTH = 792;
export const DRAWING_PAGE_HEIGHT = 612;

export const DRAWING_FIRST_PAGE: BlankPage = {
	id: 'drawing-first-page',
	page: BLANK_PAGE_MIN,
	after: 0,
	width: DRAWING_PAGE_WIDTH,
	height: DRAWING_PAGE_HEIGHT,
	paper: 'plain',
	createdAt: 0,
};

/** The pages to show: what's stored, or the first page when nothing is. */
export function drawingBlankPages(stored: readonly BlankPage[]): readonly BlankPage[] {
	return stored.length > 0 ? stored : DRAWING_ONLY_FIRST_PAGE;
}
const DRAWING_ONLY_FIRST_PAGE: readonly BlankPage[] = [DRAWING_FIRST_PAGE];

/** Is the first page only implied (nothing stored yet)? Then adding a page stores it first. */
export function isImpliedFirstPage(stored: readonly BlankPage[]): boolean {
	return stored.length === 0;
}

/** What has to be stored before a page can be changed: the first page, while it's only implied. */
export function impliedPagesToStore(stored: readonly BlankPage[]): readonly BlankPage[] {
	return isImpliedFirstPage(stored) ? DRAWING_ONLY_FIRST_PAGE : NOTHING_TO_STORE;
}

/**
 * Where a page added after `afterPage` goes, and what to store with it.
 *
 * Every drawing page is "after 0" (there's no PDF), so buildSheets orders them by createdAt alone.
 * A new page in the middle takes the halfway point between its neighbours' createdAt; at the end,
 * now (or just past the last page, if this device's clock is behind). Halving has a limit: about
 * twenty pages squeezed into the same gap and the two ends meet, and the newest then sorts by id
 * beside its neighbour instead of exactly after it. Nobody draws twenty pages into one gap.
 *
 * alsoStore: the implied first page, when nothing is stored yet (see DRAWING_FIRST_PAGE).
 */
export function drawingPageInsert(
	stored: readonly BlankPage[],
	afterPage: number,
	now: number = Date.now(),
): { createdAt: number; alsoStore: readonly BlankPage[] } {
	const shown = [...drawingBlankPages(stored)].sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
	const alsoStore = impliedPagesToStore(stored);
	const index = shown.findIndex((blank) => blank.page === afterPage);
	const previous = shown[index >= 0 ? index : shown.length - 1];
	const next = index >= 0 ? shown[index + 1] : undefined;
	if (!previous) return { createdAt: now, alsoStore };
	if (!next) return { createdAt: Math.max(now, previous.createdAt + 1), alsoStore };
	return { createdAt: (previous.createdAt + next.createdAt) / 2, alsoStore };
}
const NOTHING_TO_STORE: readonly BlankPage[] = [];

/** Everything drawn in a drawing note's doc, checked like the markup store checks it. */
export function drawingMarkups(doc: Y.Doc): Markup[] {
	return Array.from(doc.getMap<Markup>('markups').values()).filter(isMarkup);
}

/** Anything drawn at all: an empty new drawing is discarded rather than saved. */
export function hasDrawingContent(doc: Y.Doc): boolean {
	return doc.getMap<Markup>('markups').size > 0;
}

/**
 * Changes whenever what's drawn changes: something added or removed changes the count, and every
 * edit (a move, a recolour, a resize) stamps updatedAt. Card thumbnails key on it.
 */
export function drawingContentKey(doc: Y.Doc): string {
	let count = 0;
	let latest = 0;
	for (const value of doc.getMap<Markup>('markups').values()) {
		count += 1;
		const updatedAt = Number((value as Partial<Markup> | undefined)?.updatedAt) || 0;
		if (updatedAt > latest) latest = updatedAt;
	}
	return `${count}:${latest}`;
}
