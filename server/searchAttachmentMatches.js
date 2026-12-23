'use strict';

// The rows under a search result: the pictures, documents and links inside a note that matched.
//
// The device builds the same rows from what it stores (src/core/searchAttachmentMatches.ts) so an
// offline search has the same shape as an online one. Keep the two in step:
// tests/search-attachment-matches.test.js runs the same cases through both.

const { buildSearchSnippet, normalizeText } = require('./noteSnapshot');

/** The most rows of each kind one note shows. The device stops at the same number. */
const SEARCH_ATTACHMENT_ROW_LIMIT = 4;

/**
 * @param {object} args
 * @param {string} args.query
 * @param {Array<{ id: string, fileName?: string|null, ocrText?: string|null, originalPath: string, thumbnailPath: string }>} args.imageRows
 * @param {Array<{ fileName?: string|null, originalFileName?: string|null, ocrText?: string|null, record: object|null }>} args.documentRows
 * @param {Array<{ originalUrl: string, rootDomain?: string|null, hostname?: string|null, siteName?: string|null, title?: string|null, description?: string|null, mainContent?: string|null, imageUrl?: string|null }>} args.linkRows
 * @param {(relativePath: string) => string} args.toPublicPath
 */
function buildSearchAttachmentMatches({ query, imageRows, documentRows, linkRows, toPublicPath }) {
	const folded = normalizeText(query).toLowerCase();
	const matches = (value) => Boolean(folded) && normalizeText(value || '').toLowerCase().includes(folded);
	if (!folded) return { documentMatches: [], imageMatches: [], linkMatches: [] };

	const documentMatches = [];
	for (const document of documentRows || []) {
		if (!document.record) continue;
		const textMatched = matches(document.ocrText);
		const nameMatched = matches(document.fileName);
		const originalNameMatched = matches(document.originalFileName);
		if (!textMatched && !nameMatched && !originalNameMatched) continue;
		documentMatches.push({
			document: document.record,
			// What matched, on its own: the text when that is what matched, else the name. They
			// used to be glued together, which read as the name being part of the document's text.
			snippet: buildSearchSnippet(textMatched ? document.ocrText : nameMatched ? document.fileName : document.originalFileName, query),
			// A name match opens the file; a text match is worth jumping to inside it.
			matchedText: !nameMatched && !originalNameMatched,
		});
		if (documentMatches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}

	const imageMatches = [];
	for (const image of imageRows || []) {
		const textMatched = matches(image.ocrText);
		if (!textMatched && !matches(image.fileName)) continue;
		imageMatches.push({
			id: image.id,
			fileName: image.fileName || '',
			originalUrl: toPublicPath(image.originalPath),
			thumbnailUrl: toPublicPath(image.thumbnailPath),
			// OCR text when that matched, else the name: "Hair Dye.png IMPORTANT... LOREAL" read as
			// the file name being something the camera saw.
			snippet: buildSearchSnippet(textMatched ? image.ocrText : image.fileName, query),
		});
		if (imageMatches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}

	const linkMatches = [];
	for (const link of linkRows || []) {
		const searchable = [link.originalUrl, link.rootDomain, link.hostname, link.siteName, link.title, link.description, link.mainContent];
		if (!matches(searchable.filter(Boolean).join(' '))) continue;
		const title = link.title || link.siteName || link.hostname || link.originalUrl;
		// The row shows the title; when the match is somewhere else (the page's description or
		// text), that text is what says why the link is there.
		const pageText = matches(title) ? '' : [link.description, link.mainContent].find((text) => matches(text)) || '';
		linkMatches.push({
			url: link.originalUrl,
			title,
			hostname: link.hostname || link.rootDomain || '',
			imageUrl: link.imageUrl || null,
			snippet: pageText ? buildSearchSnippet(pageText, query) : '',
		});
		if (linkMatches.length >= SEARCH_ATTACHMENT_ROW_LIMIT) break;
	}

	return { documentMatches, imageMatches, linkMatches };
}

module.exports = { buildSearchAttachmentMatches, SEARCH_ATTACHMENT_ROW_LIMIT };
