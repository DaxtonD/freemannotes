'use strict';

// Tests for the two pure pieces behind one-tap workspace switching:
//
// - src/core/workspaceRecency.ts: the per-device "used most recently" order that the + button's
//   workspace row and the phone sidebar's recent rows are built from.
// - src/core/noteRenderable.ts: which notes a background-preloaded workspace may put into its
//   render snapshot. That snapshot is what lets a switch skip the splash, so a note that should
//   not be in it (one shared with you, whose labels live on the server; a doc that never synced)
//   would be cached wrong and shown wrong on the very first frame.
//
// Run individually:  node --test tests/workspace-quick-switch.test.js

require('ts-node/register/transpile-only');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');

function installFakeStorage() {
	const data = new Map();
	globalThis.window = {
		localStorage: {
			getItem: (key) => (data.has(key) ? data.get(key) : null),
			setItem: (key, value) => { data.set(key, String(value)); },
			removeItem: (key) => { data.delete(key); },
		},
	};
	return data;
}

const {
	readWorkspaceRecency,
	recordWorkspaceVisit,
	orderWorkspacesByRecency,
} = require('../src/core/workspaceRecency.ts');
const { selectPreloadSnapshotNoteIds } = require('../src/core/noteRenderable.ts');

describe('workspace recency', () => {
	let data;
	beforeEach(() => { data = installFakeStorage(); });

	it('puts the workspace just visited first and keeps the rest in order', () => {
		recordWorkspaceVisit('u1', 'd1', 'personal');
		recordWorkspaceVisit('u1', 'd1', 'work');
		recordWorkspaceVisit('u1', 'd1', 'recipes');
		assert.deepEqual(recordWorkspaceVisit('u1', 'd1', 'work'), ['work', 'recipes', 'personal']);
		assert.deepEqual(readWorkspaceRecency('u1', 'd1'), ['work', 'recipes', 'personal']);
	});

	it('keeps each person and each device separate', () => {
		recordWorkspaceVisit('u1', 'phone', 'work');
		recordWorkspaceVisit('u1', 'desktop', 'recipes');
		recordWorkspaceVisit('u2', 'phone', 'garden');
		assert.deepEqual(readWorkspaceRecency('u1', 'phone'), ['work']);
		assert.deepEqual(readWorkspaceRecency('u1', 'desktop'), ['recipes']);
		assert.deepEqual(readWorkspaceRecency('u2', 'phone'), ['garden']);
	});

	it('reads garbage as an empty list instead of throwing', () => {
		data.set('freemannotes.workspaceRecency.v1:u1::d1', '{not json');
		assert.deepEqual(readWorkspaceRecency('u1', 'd1'), []);
		data.set('freemannotes.workspaceRecency.v1:u1::d1', JSON.stringify({ work: 1 }));
		assert.deepEqual(readWorkspaceRecency('u1', 'd1'), []);
		data.set('freemannotes.workspaceRecency.v1:u1::d1', JSON.stringify(['work', 7, '', null, 'home']));
		assert.deepEqual(readWorkspaceRecency('u1', 'd1'), ['work', 'home']);
	});

	it('still works with no storage at all', () => {
		delete globalThis.window;
		assert.deepEqual(readWorkspaceRecency('u1', 'd1'), []);
		assert.deepEqual(recordWorkspaceVisit('u1', 'd1', 'work'), ['work']);
	});
});

describe('ordering the quick switcher', () => {
	const ws = (...ids) => ids.map((id) => ({ id }));
	const ids = (list) => list.map((w) => w.id);

	it('puts the current workspace first, then the most recent, then the never-used in their own order', () => {
		const list = ws('personal', 'shared', 'work', 'recipes', 'reno', 'camping');
		const recency = ['recipes', 'work', 'personal'];
		assert.deepEqual(
			ids(orderWorkspacesByRecency(list, recency, 'personal')),
			['personal', 'recipes', 'work', 'shared', 'reno', 'camping']
		);
	});

	it('puts the current workspace first even before it has been recorded', () => {
		const list = ws('personal', 'work', 'recipes');
		assert.deepEqual(ids(orderWorkspacesByRecency(list, ['work', 'personal'], 'recipes')), ['recipes', 'work', 'personal']);
	});

	it('drops remembered workspaces you no longer belong to', () => {
		const list = ws('personal', 'work');
		assert.deepEqual(ids(orderWorkspacesByRecency(list, ['left-long-ago', 'work'], 'personal')), ['personal', 'work']);
	});

	it('does not change the list it was given', () => {
		const list = ws('a', 'b', 'c');
		orderWorkspacesByRecency(list, ['c', 'b'], 'a');
		assert.deepEqual(ids(list), ['a', 'b', 'c']);
	});
});

describe('which preloaded notes go into a render snapshot', () => {
	function textNote(title) {
		const doc = new Y.Doc();
		doc.getText('title').insert(0, title);
		return doc;
	}
	function canonicalNote() {
		const doc = new Y.Doc();
		const metadata = doc.getMap('metadata');
		for (const key of ['type', 'createdAt', 'updatedAt', 'trashed', 'archived', 'collectionId', 'labelIds', 'reminderAt', 'isPinned', 'lastAccessedAt']) {
			metadata.set(key, key === 'type' ? 'text' : null);
		}
		return doc;
	}

	it('keeps owned notes with something to draw, in order', () => {
		const docs = new Map([['n1', textNote('Groceries')], ['n2', canonicalNote()], ['n3', textNote('Car')]]);
		assert.deepEqual(selectPreloadSnapshotNoteIds(['n3', 'n1', 'n2'], docs), ['n3', 'n1', 'n2']);
	});

	it('leaves out a note whose sync never arrived', () => {
		const docs = new Map([['n1', textNote('Groceries')], ['n2', new Y.Doc()]]);
		assert.deepEqual(selectPreloadSnapshotNoteIds(['n1', 'n2', 'n-missing'], docs), ['n1']);
	});

	it('leaves out notes shared with you, even when their doc did load', () => {
		const docs = new Map([['shared-placement:abc', textNote('Camping list')], ['n1', textNote('Mine')]]);
		assert.deepEqual(selectPreloadSnapshotNoteIds(['shared-placement:abc', 'n1'], docs), ['n1']);
	});
});
