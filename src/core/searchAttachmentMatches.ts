import type { NoteDocumentRecord } from './noteDocumentApi';
import type { NoteLinkRecord } from './noteLinkApi';
import type { NoteImageRecord, NoteSearchDocumentMatch, NoteSearchImageMatch, NoteSearchLinkMatch } from './noteMediaApi';

// The rows under a search result: the pictures, documents and links inside a note that matched.
//
// The server always built these; the device searched the same pictures, documents and links (by
// their stored names and text) and then threw away WHICH ones matched, so offline you got the note
// and no rows, and going online changed the shape of the list. This builds them from what the
// device stores, by the same rules as server/searchAttachmentMatches.js. Keep the two in step:
// tests/search-attachment-matches.test.js runs the same cases through both.
//
// Its own module with nothing but type imports, like searchResultMerge.ts, so a unit test can load
// it without dragging in Yjs, TipTap and the IndexedDB stores that offlineSearch.ts reaches.

/** The most rows of each kind one note shows. The server stops at the same number. */
export const SEARCH_ATTACHMENT_ROW_LIMIT = 4;

export function normalizeSearchText(value: unknown): string {
	return String(value || '').replace(/\s+/g, ' ').trim();
}

/** `foldedQuery` is already normalised and lower-cased. */
export function includesSearchQuery(value: unknown, foldedQuery: string): boolean {
	return Boolean(foldedQuery) && normalizeSearchText(value).toLowerCase().includes(foldedQuery);
}

function foldQuery(query: string): string {
	return normalizeSearchText(query).toLowerCase();
}

/**
 * About 150 characters of `haystack` around the first match. With an empty query (or no match) it
 * is simply the opening, which is how a plain preview is asked for.
 *
 * The same as the server's (server/noteSnapshot.js), which had been improved since this copy was
 * written: it trims to whole words and marks only the START with an ellipsis, because the results
 * list clamps snippets to two lines and the browser adds its own ellipsis at the end. This copy
 * still printed "... " in front and " ..." behind, so an offline result looked rougher than the
 * same result online and could end in two ellipses.
 */
export function buildSearchSnippet(haystack: unknown, query: string): string {
	const normalizedHaystack = normalizeSearchText(haystack);
	const normalizedQuery = foldQuery(query);
	if (!normalizedHaystack) return '';
	if (!normalizedQuery) return normalizedHaystack.slice(0, 180);
	const index = normalizedHaystack.toLowerCase().indexOf(normalizedQuery);
	if (index === -1) return normalizedHaystack.slice(0, 180);
	const start = Math.max(0, index - 48);
	const end = Math.min(normalizedHaystack.length, index + normalizedQuery.length + 96);
	let sliceStart = start;
	if (sliceStart > 0) {
		const space = normalizedHaystack.indexOf(' ', sliceStart);
		if (space >= 0 && space - sliceStart <= 12) sliceStart = space + 1;
	}
	let sliceEnd = end;
	if (sliceEnd < normalizedHaystack.length) {
		const space = normalizedHaystack.lastIndexOf(' ', sliceEnd);
		if (space > index + normalizedQuery.length) sliceEnd = space;
	}
	const prefix = sliceStart > 0 ? '…' : '';
	return `${prefix}${normalizedHaystack.slice(sliceStart, sliceEnd).trim()}`;
}

/**
 * The card's text is always the note's OWN text: centred on the match when the note itself matched,
 * its plain opening when only something inside it did. It used to borrow a picture's OCR text or a
 * label's name instead, so the card showed words the note doesn't contain under a badge that
 * guessed where they came from. The search card shows this only when the note matched (it says "No
 * match in the note itself" otherwise); the share-to picker uses it as the note's preview line,
 * which is why the opening is still sent.
 *
 * `noteText` is the title and the body run together, the way the server's plainText is.
 */
export function buildNoteCardSnippet(noteText: string, noteMatched: boolean, query: string): string {
	return buildSearchSnippet(noteText, noteMatched ? query : '');
}

/**
 * The picture rows. The row's text is what the picture's OCR found when that is what matched, else
 * its name. The server used to glue the two together ("Hair Dye.png IMPORTANT... LOREAL"), which
 * read as the name being part of what the camera saw.
 */
export function buildImageMatches(images: readonly NoteImageRecord[], query: string): NoteSearchImageMatch[] {
	const folded = foldQuery(query);
	if (!folded) return [];
	const matches: NoteSearchImageMatch[] = [];
	for (const image of images) {
		const textMatched = includesSearchQuery(image.ocrText, folded);
		if (!textMatched && !includesSearchQuery(image.fileName, folded)) continue;
		matches.push({
			id: image.id,
			fileName: image.fileName || '',
			originalUrl: image.originalUrl,
			thumbnailUrl: image.thumbnailUrl,
			snippet: buildSearchSnippet(textMatched ? image.ocrText : image.fileName, query),
		});
		if (matches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}
	return matches;
}

/**
 * The document rows. Found by the name it has now, the name it was uploaded with, or its text.
 * `matchedText` is what makes the viewer open on the matching page, so it is only set when the
 * name didn't match: opening a file you found by name at page 40 would be odd.
 */
export function buildDocumentMatches(documents: readonly NoteDocumentRecord[], query: string): NoteSearchDocumentMatch[] {
	const folded = foldQuery(query);
	if (!folded) return [];
	const matches: NoteSearchDocumentMatch[] = [];
	for (const document of documents) {
		const textMatched = includesSearchQuery(document.ocrText, folded);
		const nameMatched = includesSearchQuery(document.fileName, folded);
		const originalNameMatched = includesSearchQuery(document.originalFileName, folded);
		if (!textMatched && !nameMatched && !originalNameMatched) continue;
		matches.push({
			document,
			snippet: buildSearchSnippet(textMatched ? document.ocrText : nameMatched ? document.fileName : document.originalFileName, query),
			matchedText: !nameMatched && !originalNameMatched,
		});
		if (matches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}
	return matches;
}

/**
 * The link rows. The row shows the link's title; `snippet` is only set when the match is somewhere
 * the title doesn't show (the page's description or text), so the row can say why it is there.
 */
export function buildLinkMatches(links: readonly NoteLinkRecord[], query: string): NoteSearchLinkMatch[] {
	const folded = foldQuery(query);
	if (!folded) return [];
	const matches: NoteSearchLinkMatch[] = [];
	for (const link of links) {
		const searchable = [link.originalUrl, link.rootDomain, link.hostname, link.siteName, link.title, link.description, link.mainContent];
		if (!includesSearchQuery(searchable.filter(Boolean).join(' '), folded)) continue;
		const title = link.title || link.siteName || link.hostname || link.originalUrl;
		const pageText = includesSearchQuery(title, folded)
			? ''
			: [link.description, link.mainContent].find((text) => includesSearchQuery(text, folded)) ?? '';
		matches.push({
			url: link.originalUrl,
			title,
			hostname: link.hostname || link.rootDomain || '',
			imageUrl: link.imageUrl || null,
			snippet: pageText ? buildSearchSnippet(pageText, query) : '',
		});
		if (matches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}
	return matches;
}
