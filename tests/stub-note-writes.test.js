'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Trashing a note this device has never had a copy of.
//
// December 2026: batch-trashing a big Keep import from the phone, half the notes came back. The
// phone had never opened them, so each trash was written into an EMPTY doc, a write that never saw
// the creator's `trashed: false`. When the real copy arrived the two were concurrent and Yjs picked
// one by client id. A coin toss, measured at exactly 1,000 of 2,000.
//
// The fix remembers what was asked and re-applies it after the real copy lands, when the second
// write comes after the creator's and so wins outright. These tests run the real Yjs merge many
// times over, so the 50% loss can't hide behind a lucky client id.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const memory = new Map();
globalThis.localStorage = {
	getItem: (key) => (memory.has(key) ? memory.get(key) : null),
	setItem: (key, value) => { memory.set(key, String(value)); },
	removeItem: (key) => { memory.delete(key); },
};

const app = bundleClient(`
	export {
		forgetStubAction,
		readStubAction,
		rememberStubAction,
		stubActionHolds,
		watchStubNote,
	} from './src/core/stubNoteWrites';
`);

/** What a note looks like on the server: created elsewhere, not trashed, not archived. */
function serverNote() {
	const doc = new Y.Doc();
	const metadata = doc.getMap('metadata');
	metadata.set('type', 'text');
	metadata.set('trashed', false);
	metadata.set('archived', false);
	return doc;
}

// A doc counts as a stub until it has the note's type; good enough for these tests.
const isStub = (doc) => !doc.getMap('metadata').has('type');

function apply(doc, action) {
	const metadata = doc.getMap('metadata');
	doc.transact(() => {
		if (action === 'trash') { metadata.set('trashed', true); metadata.set('archived', false); }
		else if (action === 'restore') metadata.set('trashed', false);
		else if (action === 'archive') { metadata.set('archived', true); metadata.set('trashed', false); }
		else metadata.set('archived', false);
	});
}

/** Write on an empty phone doc, remember it, then let the server copy arrive. */
async function writeThenSync(action, { watch = true } = {}) {
	const server = serverNote();
	const phone = new Y.Doc();
	const room = `ws:${Math.random().toString(36).slice(2)}`;
	apply(phone, action);
	if (watch) {
		app.rememberStubAction(room, action);
		app.watchStubNote({ room, doc: phone, isStub, apply });
	}
	Y.applyUpdate(phone, Y.encodeStateAsUpdate(server));
	await new Promise((resolve) => queueMicrotask(resolve));
	// Both directions, so the server ends up with whatever the phone settled on.
	Y.applyUpdate(server, Y.encodeStateAsUpdate(phone));
	Y.applyUpdate(phone, Y.encodeStateAsUpdate(server));
	return { server, phone, room };
}

const RUNS = 300;

describe('writes made on a note this device has no copy of', () => {
	beforeEach(() => memory.clear());

	it('without the fix, a trash on an empty doc is lost about half the time (the bug)', async () => {
		let lost = 0;
		for (let i = 0; i < RUNS; i++) {
			const { server } = await writeThenSync('trash', { watch: false });
			if (server.getMap('metadata').get('trashed') !== true) lost++;
		}
		assert.ok(lost > RUNS * 0.3 && lost < RUNS * 0.7, `expected roughly half lost, got ${lost}/${RUNS}`);
	});

	for (const action of ['trash', 'restore', 'archive', 'unarchive']) {
		it(`with the fix, ${action} always sticks on both sides`, async () => {
			for (let i = 0; i < RUNS; i++) {
				const { server, phone, room } = await writeThenSync(action);
				assert.equal(app.stubActionHolds(server, action), true, `server lost the ${action} on run ${i}`);
				assert.equal(app.stubActionHolds(phone, action), true, `phone lost the ${action} on run ${i}`);
				assert.equal(app.readStubAction(room), null, 'the intent is forgotten once settled');
			}
		});
	}

	it('a doc that already has its content settles at once, without waiting for an update', () => {
		const doc = serverNote();
		app.rememberStubAction('ws:a', 'trash');
		app.watchStubNote({ room: 'ws:a', doc, isStub, apply });
		assert.equal(doc.getMap('metadata').get('trashed'), true);
		assert.equal(app.readStubAction('ws:a'), null);
	});

	it('only the latest action for a room is kept', () => {
		app.rememberStubAction('ws:b', 'trash');
		app.rememberStubAction('ws:b', 'restore');
		assert.equal(app.readStubAction('ws:b'), 'restore');
		app.forgetStubAction('ws:b');
		assert.equal(app.readStubAction('ws:b'), null);
	});

	it('a local edit to the stub does not count as the real copy arriving', async () => {
		const phone = new Y.Doc();
		apply(phone, 'trash');
		app.rememberStubAction('ws:c', 'trash');
		app.watchStubNote({ room: 'ws:c', doc: phone, isStub, apply });
		phone.getMap('metadata').set('updatedAt', 1); // local, still a stub
		await new Promise((resolve) => queueMicrotask(resolve));
		assert.equal(app.readStubAction('ws:c'), 'trash', 'still owed until real content lands');
	});
});
