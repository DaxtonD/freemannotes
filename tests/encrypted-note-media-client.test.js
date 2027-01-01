'use strict';

// Photos, documents and link previews for a note in an encrypted workspace, on the device (attack
// review T1a, client half; the server half is in encrypted-workspace-guards.test.js). They'd reach
// the server as they are, readable, so until they can be encrypted too (plan phase 7) nothing about
// them is sent: every request refuses, the queues refuse before storing anything, link sync does
// nothing, and a share from another app keeps its text but says its files weren't added.
//
// Run individually:  node --test tests/encrypted-note-media-client.test.js

require('ts-node/register/transpile-only');
const path = require('node:path');
const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

// Stand-ins, in require's cache, for the modules these stores reach that can't load here:
// debugLogger.ts and pwa.ts read import.meta (Vite only), and network.ts is where anything that
// would be sent is counted. Every request through it is recorded, then fails.
const sent = [];
function standIn(relative, exports) {
	const filename = path.join(__dirname, '..', 'src', 'core', relative);
	require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
const noOps = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : () => undefined) });
standIn('debugLogger.ts', noOps);
standIn('pwa.ts', noOps);
standIn('network.ts', new Proxy({}, {
	get: (_target, key) => {
		if (key === '__esModule') return true;
		if (key === 'isOffline' || key === 'isBrowserOffline') return () => false;
		return async (input) => {
			sent.push(String(input));
			throw new Error('the test server is down');
		};
	},
}));

const backing = new Map();
const localStorageStub = {
	getItem: (key) => (backing.has(key) ? backing.get(key) : null),
	setItem: (key, value) => backing.set(key, String(value)),
	removeItem: (key) => backing.delete(key),
	clear: () => backing.clear(),
	key: (index) => [...backing.keys()][index] ?? null,
	get length() { return backing.size; },
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorageStub, configurable: true, writable: true });
globalThis.window = {
	localStorage: localStorageStub,
	navigator: { userAgent: 'node', onLine: true },
	location: { hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost' },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	dispatchEvent() {},
	addEventListener() {},
	removeEventListener() {},
};
globalThis.CustomEvent = globalThis.CustomEvent || class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const set = require('../src/core/e2ee/encryptedWorkspaceSet.ts');
const { uploadNoteImages, importNoteImageUrl } = require('../src/core/noteMediaApi.ts');
const { uploadNoteDocuments } = require('../src/core/noteDocumentApi.ts');
const { syncNoteLinks } = require('../src/core/noteLinkApi.ts');
const { queueNoteImagesForUpload, queueNoteImageUrlForImport } = require('../src/core/noteMediaStore.ts');
const { queueNoteDocumentsForUpload } = require('../src/core/noteDocumentStore.ts');
const { syncNoteLinksForDoc } = require('../src/core/noteLinkStore.ts');
const { queueShareDraftFiles } = require('../src/core/shareDraftFiles.ts');

const USER = '11111111-1111-4111-8111-111111111111';
const FAMILY = '22222222-2222-4222-8222-222222222222';
const PLAIN = '44444444-4444-4444-8444-444444444444';
const NOTE = `${FAMILY}:note-1`;
const file = (name, type) => new File([new Uint8Array([1, 2, 3])], name, { type });

function refusedForEncryption(error) {
	assert.equal(error?.code, 'WORKSPACE_ENCRYPTED');
	assert.ok(error instanceof set.EncryptedNoteContentError);
	return true;
}

beforeEach(() => {
	backing.clear();
	sent.length = 0;
	set.resetEncryptedWorkspaceSetForTests();
	set.setEncryptedWorkspaceOwner(USER);
	set.rememberEncryptedWorkspaces([FAMILY]);
});

describe('a note in an encrypted workspace: nothing about its photos, documents or links is sent', () => {
	it('every request refuses before it goes', async () => {
		await assert.rejects(uploadNoteImages(NOTE, [file('cat.jpg', 'image/jpeg')]), refusedForEncryption);
		await assert.rejects(importNoteImageUrl(NOTE, 'https://example.com/cat.jpg'), refusedForEncryption);
		await assert.rejects(uploadNoteDocuments(NOTE, [file('tax.pdf', 'application/pdf')]), refusedForEncryption);
		await assert.rejects(syncNoteLinks(NOTE, [{ url: 'https://example.com', normalizedUrl: 'https://example.com/', sortOrder: 0 }]), refusedForEncryption);
		assert.deepEqual(sent, [], 'not one request reached the network');
	});

	it('the upload queues refuse before storing anything', async () => {
		// Nothing here can store (no IndexedDB in this test), so getting past the refusal would fail
		// differently: the code checked is the one that says why.
		await assert.rejects(queueNoteImagesForUpload({ userId: USER, docId: NOTE, files: [file('cat.jpg', 'image/jpeg')] }), refusedForEncryption);
		await assert.rejects(queueNoteImageUrlForImport({ userId: USER, docId: NOTE, imageUrl: 'https://example.com/cat.jpg' }), refusedForEncryption);
		await assert.rejects(queueNoteDocumentsForUpload({ userId: USER, docId: NOTE, files: [file('tax.pdf', 'application/pdf')] }), refusedForEncryption);
	});

	it('link sync does nothing at all', async () => {
		await syncNoteLinksForDoc({ userId: USER, docId: NOTE, links: [{ url: 'https://example.com', normalizedUrl: 'https://example.com/', sortOrder: 0 }] });
		assert.deepEqual(sent, []);
	});

	it('a share from another app keeps its text and says its files weren\u2019t added', async () => {
		const outcome = await queueShareDraftFiles({ userId: USER, docId: NOTE, draft: { text: 'hello', images: [file('cat.jpg', 'image/jpeg')], documents: [file('tax.pdf', 'application/pdf')] } });
		assert.deepEqual(outcome, { filesRefused: true });
		const textOnly = await queueShareDraftFiles({ userId: USER, docId: NOTE, draft: { text: 'hello', images: [], documents: [] } });
		assert.deepEqual(textOnly, { filesRefused: false }, 'nothing to refuse, nothing said');
		assert.deepEqual(sent, []);
	});

	it('the same note says so however the workspace id is written, and a markup room is never mistaken for one', () => {
		assert.throws(() => set.refuseIfEncryptedDoc(`${FAMILY.toUpperCase()}:note-1`), refusedForEncryption);
		assert.doesNotThrow(() => set.refuseIfEncryptedDoc(`markup:${FAMILY}`));
	});
});

describe('an ordinary workspace\u2019s note is untouched', () => {
	it('its requests still go', async () => {
		await assert.rejects(uploadNoteImages(`${PLAIN}:note-2`, [file('cat.jpg', 'image/jpeg')]), (error) => error?.code !== 'WORKSPACE_ENCRYPTED');
		await assert.rejects(syncNoteLinks(`${PLAIN}:note-2`, []), (error) => error?.code !== 'WORKSPACE_ENCRYPTED');
		assert.equal(sent.length, 2, 'both reached the network (and failed there, as this test makes them)');
	});
});
