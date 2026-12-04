// Bookmarks on a PDF: named views to jump straight back to. Until these existed, the way to get
// around a big plan set quickly was to drop a comment on each place you kept going back to and
// open it from the comments list, which is exactly the job of a bookmark, done with a comment.
//
// A bookmark is a VIEW, not just a page: the page, where on it you were looking and how much of it
// was on screen. "The panel schedule in the corner of E-601", not "E-601". That's what the comment
// trick gave, so a page-only bookmark would have been a step backwards on a 36" sheet.
//
// The view is kept in page fractions, never pixels or zoom levels. A bookmark made at 400% on a
// 27" monitor has to land on the same area on a phone, where 400% means something else entirely.
// So it remembers the area, and the device it's opened on works out the zoom that shows that area
// (zoomForView).
//
// Bookmarks live in the version's markup doc (markupStore.ts), like page names: shared with
// everyone on the document, synced live, offline-first, and scoped to this version, because page
// 12 of revision B is rarely page 12 of revision A. They're deliberately NOT on the markup undo
// stack: Ctrl+Z after a stroke shouldn't take away a bookmark you made five minutes earlier.

import type { MarkupAuthor } from './markupTypes';

export type PdfBookmark = {
	id: string;
	name: string;
	/** 1-based page number. */
	page: number;
	/** Centre of the view, in fractions of the page's width (x) and height (y). */
	x: number;
	y: number;
	/** How much of the page the view held, as fractions of its width and height. Over 1 when the
	 *  whole page fitted with room to spare. */
	w: number;
	h: number;
	createdAt: number;
	updatedAt: number;
	author?: MarkupAuthor;
};

/** Where a bookmark takes you: everything but its name and bookkeeping. */
export type BookmarkView = Pick<PdfBookmark, 'page' | 'x' | 'y' | 'w' | 'h'>;

/** Same as a page name: room for "Panel LP-2 schedule, north wall", short enough for the list. */
export const MAX_BOOKMARK_NAME_LENGTH = 80;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Checked on read like every other markup-doc value: anything a newer or broken client wrote that
 *  doesn't look like a bookmark is skipped rather than allowed to break the list. */
export function isPdfBookmark(value: unknown): value is PdfBookmark {
	if (!value || typeof value !== 'object') return false;
	const item = value as Partial<PdfBookmark>;
	return typeof item.id === 'string' && item.id.length > 0
		&& typeof item.name === 'string'
		&& isFiniteNumber(item.page) && Number.isInteger(item.page) && item.page >= 1
		&& isFiniteNumber(item.x) && isFiniteNumber(item.y)
		&& isFiniteNumber(item.w) && item.w > 0
		&& isFiniteNumber(item.h) && item.h > 0
		&& isFiniteNumber(item.createdAt) && isFiniteNumber(item.updatedAt);
}

/** Reading order: by page, then down the page, then across. Two devices always agree. */
export function sortBookmarks(bookmarks: Iterable<PdfBookmark>): PdfBookmark[] {
	return Array.from(bookmarks).sort((left, right) => left.page - right.page
		|| left.y - right.y
		|| left.x - right.x
		|| left.createdAt - right.createdAt
		|| (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/** Same bookmarks, same order, none changed: lets the viewer keep handing out the same array. */
export function sameBookmarks(left: readonly PdfBookmark[], right: readonly PdfBookmark[]): boolean {
	if (left === right) return true;
	if (left.length !== right.length) return false;
	return left.every((bookmark, index) => bookmark.id === right[index].id && bookmark.updatedAt === right[index].updatedAt);
}

/** The page's own name if it has one ("E-601 Panel Schedules"), else "Page 12". */
export function defaultBookmarkName(page: number, pageName: string | undefined, pageLabel: string): string {
	const named = pageName?.trim();
	return (named || `${pageLabel} ${page}`).slice(0, MAX_BOOKMARK_NAME_LENGTH);
}

type RectLike = { left: number; top: number; width: number; height: number };

/** The view as it is on screen now: `pageRect` is the page's box, `viewRect` the visible part of the viewer. */
export function viewFromRects(page: number, pageRect: RectLike, viewRect: RectLike): BookmarkView | null {
	if (pageRect.width <= 0 || pageRect.height <= 0 || viewRect.width <= 0 || viewRect.height <= 0) return null;
	return {
		page,
		x: (viewRect.left + viewRect.width / 2 - pageRect.left) / pageRect.width,
		y: (viewRect.top + viewRect.height / 2 - pageRect.top) / pageRect.height,
		w: viewRect.width / pageRect.width,
		h: viewRect.height / pageRect.height,
	};
}

/**
 * The zoom that shows a bookmark's area on THIS screen. At zoom z a page is `fitPageWidth * z` wide
 * and `fitPageWidth * z * pageAspect` tall, so the screen holds `viewWidth / (fitPageWidth * z)` of
 * its width. Pick the largest z at which the whole saved area still fits both ways, so a bookmark
 * made on a wide monitor shows at least the same area on a tall phone, never a cropped piece of it.
 */
export function zoomForView(
	view: Pick<BookmarkView, 'w' | 'h'>,
	screen: { viewWidth: number; viewHeight: number; fitPageWidth: number; pageAspect: number; minZoom: number; maxZoom: number },
): number {
	const { viewWidth, viewHeight, fitPageWidth, pageAspect, minZoom, maxZoom } = screen;
	if (fitPageWidth <= 0 || pageAspect <= 0 || viewWidth <= 0 || viewHeight <= 0) return minZoom;
	const byWidth = viewWidth / (fitPageWidth * view.w);
	const byHeight = viewHeight / (fitPageWidth * pageAspect * view.h);
	const zoom = Math.min(byWidth, byHeight);
	if (!Number.isFinite(zoom)) return minZoom;
	return Math.min(maxZoom, Math.max(minZoom, zoom));
}
