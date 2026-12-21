'use strict';

// Share to Freeman Notes (sharedInbox.ts, src/sw.js receiveShare): what another app shares becomes a
// new note. Apps fill title / text / url however they please, so the turning-into-a-note is pinned
// down here, along with the three places that have to agree: the manifest, the service worker and
// the app.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { readShareId, readInlineShare, stripShareParam, shareToDraft, SHARE_FAILED, SHARE_INLINE } from './src/core/sharedInbox';
	export { NOTE_DOCUMENT_ACCEPT } from './src/core/noteDocumentTypes';
`);

const root = path.join(__dirname, '..');
const limits = { maxImageBytes: 1000, maxDocumentBytes: 2000 };
const file = (name, type, size = 10) => ({ name, type, size });
const draft = (item) => app.shareToDraft({ title: '', text: '', url: '', files: [], ...item }, limits);

describe('share target: what a share becomes', () => {
	it('Chrome sharing a page: title is the page, text is the address', () => {
		const result = draft({ title: 'Wiring a 3-way switch', text: 'https://example.com/3way' });
		assert.equal(result.title, 'Wiring a 3-way switch');
		assert.equal(result.body, '');
		assert.deepEqual(result.links, ['https://example.com/3way']);
	});

	it('an app using the url field', () => {
		const result = draft({ title: 'Recipe', url: 'https://example.com/r' });
		assert.deepEqual(result.links, ['https://example.com/r']);
		assert.equal(result.body, '');
	});

	it('a link inside a sentence keeps the sentence and previews the link, minus the full stop', () => {
		const result = draft({ text: 'Look at this: https://example.com/a. Cool, right?' });
		assert.equal(result.body, 'Look at this: https://example.com/a. Cool, right?');
		assert.deepEqual(result.links, ['https://example.com/a']);
	});

	it('the same link twice is one preview, and a bracket that ended the sentence is not part of it', () => {
		const result = draft({ url: 'https://example.com/x', text: '(see https://example.com/x)' });
		assert.deepEqual(result.links, ['https://example.com/x']);
	});

	it('plain text is the body; a title that only repeats it is dropped', () => {
		assert.deepEqual(draft({ text: 'Buy milk' }), { title: '', body: 'Buy milk', links: [], images: [], documents: [], leftOut: [], filesSkipped: 0 });
		assert.equal(draft({ title: 'Buy milk', text: 'Buy milk' }).title, '');
		assert.equal(draft({ title: 'https://example.com', text: 'https://example.com' }).title, '');
	});

	it('photos and documents go to their places; what we cannot keep is named', () => {
		const result = draft({ files: [file('a.jpg', 'image/jpeg'), file('plan.pdf', 'application/pdf'), file('clip.mp4', 'video/mp4'), file('notes.md', '')] });
		assert.deepEqual(result.images.map((f) => f.name), ['a.jpg']);
		assert.deepEqual(result.documents.map((f) => f.name), ['plan.pdf', 'notes.md']);
		assert.deepEqual(result.leftOut, ['clip.mp4']);
	});

	it('files over the limits are left out by name', () => {
		const result = draft({ files: [file('big.jpg', 'image/jpeg', 5000), file('big.pdf', 'application/pdf', 5000)] });
		assert.deepEqual(result.images, []);
		assert.deepEqual(result.documents, []);
		assert.deepEqual(result.leftOut, ['big.jpg', 'big.pdf']);
	});
});

describe('share target: the address', () => {
	it('reads the id and takes it out, keeping the rest', () => {
		assert.equal(app.readShareId('?share=abc-123'), 'abc-123');
		assert.equal(app.readShareId('?share=failed'), app.SHARE_FAILED);
		assert.equal(app.readShareId(''), null);
		assert.equal(app.stripShareParam('https://x.test/?share=abc'), '/');
		assert.equal(app.stripShareParam('https://x.test/?syncDiag=1&share=abc#n'), '/?syncDiag=1#n');
	});
});

describe('share target: manifest, service worker and app agree', () => {
	const config = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
	const sw = fs.readFileSync(path.join(root, 'src', 'sw.js'), 'utf8');
	const inbox = fs.readFileSync(path.join(root, 'src', 'core', 'sharedInbox.ts'), 'utf8');

	it('the manifest posts to the path the service worker answers', () => {
		assert.match(config, /action: '\/share-target'/);
		assert.match(sw, /const SHARE_TARGET_PATH = '\/share-target';/);
		assert.match(config, /method: 'POST'/);
		assert.match(config, /enctype: 'multipart\/form-data'/);
	});

	it('the service worker and the app use the same IndexedDB', () => {
		const name = (source, constant) => (source.match(new RegExp(`const ${constant} = '([^']+)'`)) || [])[1];
		assert.ok(name(sw, 'SHARE_DB_NAME'));
		assert.equal(name(sw, 'SHARE_DB_NAME'), name(inbox, 'SHARE_DB_NAME'));
		assert.equal(name(sw, 'SHARE_STORE'), name(inbox, 'SHARE_STORE'));
	});

	it('the manifest accepts every document type the app can keep', () => {
		const block = config.slice(config.indexOf('share_target'));
		const accept = block.slice(block.indexOf('accept: ['), block.indexOf(']', block.indexOf('accept: [')));
		for (const type of app.NOTE_DOCUMENT_ACCEPT.split(',')) assert.ok(accept.includes(`'${type}'`), `manifest is missing ${type}`);
		assert.ok(accept.includes("'image/*'"));
	});

	it('the service worker answers shares even in dev, before the GET-only early return', () => {
		const handler = sw.slice(sw.indexOf("self.addEventListener('fetch'"));
		assert.ok(handler.indexOf('SHARE_TARGET_PATH') < handler.indexOf("if (request.method !== 'GET') return;"));
		assert.ok(handler.indexOf('SHARE_TARGET_PATH') < handler.indexOf('if (IS_DEV_BUILD) return;'));
	});
});

describe('share target: when no service worker catches it', () => {
	// The phone gets the new manifest (and the share sheet entry) before it switches to the new
	// service worker, so the first shares after an update come to the server. They used to get
	// "Method Not Allowed".
	const http = require('node:http');
	const { shareTargetFallback } = require('../server/shareTargetFallback');

	async function post(form) {
		const server = http.createServer((req, res) => {
			if (!shareTargetFallback(req, res)) { res.writeHead(404); res.end(); }
		});
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			const { port } = server.address();
			const response = await fetch(`http://127.0.0.1:${port}/share-target`, { method: 'POST', body: form, redirect: 'manual' });
			return { status: response.status, location: response.headers.get('location') };
		} finally {
			server.close();
		}
	}

	it('sends the text on to the app in the address and counts the files it left behind', async () => {
		const form = new FormData();
		form.set('title', 'Wiring a 3-way switch');
		form.set('text', 'https://example.com/3way');
		form.append('files', new Blob(['x'.repeat(5000)], { type: 'image/jpeg' }), 'a.jpg');
		form.append('files', new Blob(['%PDF'], { type: 'application/pdf' }), 'b.pdf');
		const { status, location } = await post(form);
		assert.equal(status, 303);
		const search = location.slice(location.indexOf('?'));
		assert.equal(app.readShareId(search), app.SHARE_INLINE);
		assert.deepEqual(app.readInlineShare(search), { title: 'Wiring a 3-way switch', text: 'https://example.com/3way', url: '', filesSkipped: 2 });
		assert.equal(app.stripShareParam(`https://x.test/${search}`), '/');
	});

	it('only takes POST /share-target', () => {
		const res = { writeHead() { throw new Error('should not answer'); } };
		assert.equal(shareTargetFallback({ method: 'GET', url: '/share-target' }, res), false);
		assert.equal(shareTargetFallback({ method: 'POST', url: '/api/x' }, res), false);
	});

	it('an ordinary address is not an inline share', () => {
		assert.equal(app.readInlineShare('?share=abc'), null);
		assert.equal(app.readInlineShare(''), null);
	});
});
