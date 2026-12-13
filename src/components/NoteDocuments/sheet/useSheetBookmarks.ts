import React from 'react';
import type { useI18n } from '../../../core/i18n';
import { defaultBookmarkName, type BookmarkView, type PdfBookmark } from '../markup/markupBookmarks';
import type { PdfMarkup } from '../markup/markupStore';
import { createMarkupId, type MarkupAuthor } from '../markup/markupTypes';

// Bookmarks (markup/markupBookmarks.ts): add one for the view on screen, rename, delete, and jump
// to one. Lifted out of PdfViewer.tsx as it was, so the drawing editor's bookmarks behave the same.
// Where the list is shown, and whether it's open, stays with the caller.

export function useSheetBookmarks(options: {
	markup: Pick<PdfMarkup, 'putBookmark' | 'removeBookmark'>;
	/** The view on screen as a bookmark would remember it (useSheetViewport). */
	captureBookmarkView: () => BookmarkView | null;
	goToView: (view: BookmarkView) => void;
	goToPage: (pageNumber: number) => void;
	/** What each page is called, for a new bookmark's default name. */
	pageNames: ReadonlyMap<number, string>;
	author: MarkupAuthor | null;
	t: ReturnType<typeof useI18n>['t'];
	setBookmarksOpen: (open: boolean) => void;
}) {
	const { markup, captureBookmarkView, goToView, goToPage, pageNames: shownPageNames, author: markupAuthor, t, setBookmarksOpen } = options;
	const { putBookmark, removeBookmark } = markup;
	const addBookmark = React.useCallback((): PdfBookmark | null => {
		const view = captureBookmarkView();
		if (!view) return null;
		const now = Date.now();
		const bookmark: PdfBookmark = {
			id: createMarkupId(),
			name: defaultBookmarkName(view.page, shownPageNames.get(view.page), t('documents.pageLabel')),
			...view,
			createdAt: now,
			updatedAt: now,
			...(markupAuthor ? { author: markupAuthor } : {}),
		};
		putBookmark(bookmark);
		return bookmark;
	}, [captureBookmarkView, markupAuthor, shownPageNames, putBookmark, t]);

	const renameBookmark = React.useCallback((bookmark: PdfBookmark, name: string): void => {
		putBookmark({ ...bookmark, name, updatedAt: Date.now() });
	}, [putBookmark]);

	const deleteBookmark = React.useCallback((bookmark: PdfBookmark): void => {
		removeBookmark(bookmark.id);
	}, [removeBookmark]);

	const closeBookmarks = React.useCallback((): void => setBookmarksOpen(false), [setBookmarksOpen]);

	const openBookmark = React.useCallback((bookmark: PdfBookmark): void => {
		goToView(bookmark);
		setBookmarksOpen(false);
	}, [goToView, setBookmarksOpen]);

	const openOutlinePage = React.useCallback((pageNumber: number): void => {
		goToPage(pageNumber);
		setBookmarksOpen(false);
	}, [goToPage, setBookmarksOpen]);

	return { addBookmark, renameBookmark, deleteBookmark, closeBookmarks, openBookmark, openOutlinePage };
}
