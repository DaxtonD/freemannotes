'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The rows under a search result: the pictures, documents and links inside a note that matched.
//
// The server always built them. The device searched the same pictures, documents and links and
// then threw away which ones matched, so offline you got the note with no rows and going online
// changed the shape of the list. Now both build them, by two copies of the same rules (one in
// TypeScript for the device, one in the server's CommonJS). The cases below run through BOTH, so
// the copies cannot drift apart without a test failing.
//
// Run individually:  node --test tests/search-attachment-matches.test.js
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const device = require('../src/core/searchAttachmentMatches');
const { buildSearchAttachmentMatches } = require('../server/searchAttachmentMatches');

// One set of made-up attachments, in the shape each side stores them.
const pictures = [
	{ id: 'img-dye', fileName: 'Hair Dye.png', ocrText: 'IMPORTANT usage advisory HAIR COLOUR 8BB' },
	{ id: 'img-receipt', fileName: 'Receipt.jpg', ocrText: 'eggs 3.99 milk 2.49' },
	{ id: 'img-named', fileName: 'Hair salon card.jpg', ocrText: '' },
];
const files = [
	{ id: 'doc-manual', fileName: 'Dryer manual.pdf', originalFileName: 'scan-0042.pdf', ocrText: 'Keep hair away from the intake' },
	{ id: 'doc-hair', fileName: 'Hair appointments.pdf', originalFileName: 'Hair appointments.pdf', ocrText: 'Tuesdays' },
	{ id: 'doc-renamed', fileName: 'Warranty.pdf', originalFileName: 'hair-dryer-warranty.pdf', ocrText: 'two years' },
];
const links = [
	{ originalUrl: 'https://example.com/short-hair', hostname: 'example.com', rootDomain: 'example.com', siteName: 'Example', title: 'Short hair styles for winter', description: 'Ideas', mainContent: '', imageUrl: null },
	{ originalUrl: 'https://cuts.test/page', hostname: 'cuts.test', rootDomain: 'cuts.test', siteName: null, title: 'Winter looks', description: 'Twelve ways to wear your hair in the cold', mainContent: '', imageUrl: 'https://cuts.test/og.png' },
	{ originalUrl: 'https://news.test/a', hostname: 'news.test', rootDomain: 'news.test', siteName: null, title: 'Weather', description: 'Snow', mainContent: 'Cold week ahead', imageUrl: null },
];

function deviceRows(query) {
	return {
		imageMatches: device.buildImageMatches(pictures.map((p) => ({ ...p, originalUrl: `/uploads/${p.id}`, thumbnailUrl: `/uploads/${p.id}-t` })), query),
		documentMatches: device.buildDocumentMatches(files.map((f) => ({ ...f, record: undefined })), query),
		linkMatches: device.buildLinkMatches(links, query),
	};
}

function serverRows(query) {
	return buildSearchAttachmentMatches({
		query,
		imageRows: pictures.map((p) => ({ ...p, originalPath: p.id, thumbnailPath: `${p.id}-t` })),
		documentRows: files.map((f) => ({ ...f, record: { id: f.id, fileName: f.fileName } })),
		linkRows: links,
		toPublicPath: (relativePath) => `/uploads/${relativePath}`,
	});
}

// What both sides must agree on, ignoring each side's own record shape for documents.
function comparable(rows) {
	return {
		images: rows.imageMatches.map((m) => ({ id: m.id, fileName: m.fileName, originalUrl: m.originalUrl, thumbnailUrl: m.thumbnailUrl, snippet: m.snippet })),
		documents: rows.documentMatches.map((m) => ({ id: m.document.id, snippet: m.snippet, matchedText: m.matchedText })),
		links: rows.linkMatches.map((m) => ({ url: m.url, title: m.title, hostname: m.hostname, imageUrl: m.imageUrl, snippet: m.snippet })),
	};
}

describe('rows under a search result, device and server alike', () => {
	for (const [label, rowsFor] of [['device', deviceRows], ['server', serverRows]]) {
		describe(label, () => {
			it("a picture found by its text shows that text, not its name glued on the front", () => {
				const dye = comparable(rowsFor('hair')).images.find((m) => m.id === 'img-dye');
				assert.ok(dye, 'the picture whose OCR says HAIR COLOUR is a row');
				assert.match(dye.snippet, /HAIR COLOUR/);
				assert.doesNotMatch(dye.snippet, /Hair Dye\.png/, 'the file name was glued onto the OCR text');
			});

			it('a picture found only by its name shows its name', () => {
				const named = comparable(rowsFor('salon')).images;
				assert.deepEqual(named.map((m) => m.id), ['img-named']);
				assert.equal(named[0].snippet, 'Hair salon card.jpg');
			});

			it('pictures that do not match are not rows', () => {
				assert.deepEqual(comparable(rowsFor('hair')).images.map((m) => m.id), ['img-dye', 'img-named']);
			});

			it('a document found by its text opens at the match; by either of its names, it does not', () => {
				const documents = comparable(rowsFor('hair')).documents;
				assert.deepEqual(documents.map((m) => m.id), ['doc-manual', 'doc-hair', 'doc-renamed']);
				const [manual, byName, byOldName] = documents;
				assert.equal(manual.matchedText, true);
				assert.match(manual.snippet, /Keep hair away/);
				assert.equal(byName.matchedText, false);
				assert.equal(byName.snippet, 'Hair appointments.pdf');
				assert.equal(byOldName.matchedText, false);
				assert.equal(byOldName.snippet, 'hair-dryer-warranty.pdf', 'found by the name it was uploaded with');
			});

			it('a link says why it is there only when its title does not already show it', () => {
				const rows = comparable(rowsFor('hair')).links;
				assert.deepEqual(rows.map((m) => m.url), ['https://example.com/short-hair', 'https://cuts.test/page']);
				assert.equal(rows[0].snippet, '', 'the title shows the match');
				assert.match(rows[1].snippet, /wear your hair/);
			});

			it('a link found by its address alone is a row with nothing else to say', () => {
				const rows = comparable(rowsFor('news.test')).links;
				assert.deepEqual(rows.map((m) => m.url), ['https://news.test/a']);
				assert.equal(rows[0].snippet, '');
			});

			it('an empty query builds no rows', () => {
				assert.deepEqual(comparable(rowsFor('   ')), { images: [], documents: [], links: [] });
			});
		});
	}

	it('stops at four rows of a kind', () => {
		const many = Array.from({ length: 6 }, (_, index) => ({ id: `p${index}`, fileName: `Hair ${index}.png`, ocrText: '', originalUrl: '', thumbnailUrl: '' }));
		assert.equal(device.buildImageMatches(many, 'hair').length, device.SEARCH_ATTACHMENT_ROW_LIMIT);
		const serverMany = buildSearchAttachmentMatches({ query: 'hair', imageRows: many.map((p) => ({ ...p, originalPath: '', thumbnailPath: '' })), documentRows: [], linkRows: [], toPublicPath: (p) => p });
		assert.equal(serverMany.imageMatches.length, device.SEARCH_ATTACHMENT_ROW_LIMIT);
	});

	it('the two copies give the same rows for the same attachments', () => {
		for (const query of ['hair', 'salon', 'winter', 'news.test', 'eggs', 'nothing matches this']) {
			assert.deepEqual(comparable(deviceRows(query)), comparable(serverRows(query)), `query: ${query}`);
		}
	});

	it('the two copies cut a long text the same way', () => {
		// The server's snippet builder had been improved (whole words, one leading ellipsis) and the
		// device's hadn't, so the same picture's text read differently offline.
		const { buildSearchSnippet: serverSnippet } = require('../server/noteSnapshot');
		const long = `${'lorem ipsum dolor sit amet '.repeat(8)}HAIR COLOUR 8BB ${'consectetur adipiscing elit '.repeat(8)}`;
		for (const query of ['hair', 'colour 8bb', 'lorem', 'elit', 'absent', '']) {
			assert.equal(device.buildSearchSnippet(long, query), serverSnippet(long, query), `query: ${query}`);
		}
	});
});

describe("the card's own text", () => {
	it('is centred on the match when the note itself matched', () => {
		const text = `Groceries ${'filler '.repeat(20)}Hair dye - see pic`;
		assert.match(device.buildNoteCardSnippet(text, true, 'hair'), /Hair dye/);
	});

	it("is the note's plain opening when only something inside it matched", () => {
		// The search card shows "No match in the note itself" then; the share-to picker uses this as
		// the note's preview line, which is why it is still sent.
		assert.equal(device.buildNoteCardSnippet('Groceries eggs milk', false, 'hair'), 'Groceries eggs milk');
	});
});
