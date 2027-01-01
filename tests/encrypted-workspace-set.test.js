'use strict';

// The device's own list of encrypted workspaces (src/core/e2ee/encryptedWorkspaceSet.ts): the
// attack review's downgrade finding. A server that says "not encrypted" about a workspace this device
// knows is encrypted must change nothing here, because the app decides from this list whether a room
// goes over the relay or over /yjs (which hands the server the whole note in plain text).
//
// Run individually:  node --test tests/encrypted-workspace-set.test.js

require('ts-node/register/transpile-only');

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
const windowListeners = new Map();
globalThis.window = {
	localStorage: localStorageStub,
	addEventListener: (type, listener) => windowListeners.set(type, [...(windowListeners.get(type) || []), listener]),
	removeEventListener() {},
};

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const set = require('../src/core/e2ee/encryptedWorkspaceSet.ts');
const { mapWorkspaceList } = require('../src/core/workspaceListMapping.ts');
const { readWorkspaceListLocalCache, writeWorkspaceListLocalCache } = require('../src/core/workspaceListLocalCache.ts');

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '55555555-5555-4555-8555-555555555555';
const FAMILY = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';
const PLAIN = '44444444-4444-4444-8444-444444444444';
const KEY = (userId) => `freemannotes.encryptedWorkspaces.v1:${userId}`;

beforeEach(() => {
	backing.clear();
	set.resetEncryptedWorkspaceSetForTests();
});

describe('the device\u2019s list of encrypted workspaces', () => {
	it('only grows: remembering again, or remembering others, never drops one', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		assert.deepEqual(set.rememberEncryptedWorkspaces([FAMILY]), [FAMILY]);
		assert.deepEqual(set.rememberEncryptedWorkspaces([FAMILY]), [], 'nothing new the second time');
		assert.deepEqual(set.rememberEncryptedWorkspaces([WORK]), [WORK]);
		assert.deepEqual(set.encryptedWorkspacesHere(), [FAMILY, WORK].sort());
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY), true);
		assert.equal(set.isEncryptedWorkspaceHere(PLAIN), false);
	});

	it('outlives the page: a fresh load of the same person reads it back', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
		set.resetEncryptedWorkspaceSetForTests();
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY), false, 'nobody loaded yet');
		set.setEncryptedWorkspaceOwner(ALICE);
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY), true);
	});

	it('is per person: one person\u2019s list says nothing about another\u2019s', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
		set.setEncryptedWorkspaceOwner(BOB);
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY), false);
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY, ALICE), true, 'asked about by name, Alice\u2019s still says so');
		set.setEncryptedWorkspaceOwner(null);
		assert.deepEqual(set.encryptedWorkspacesHere(), [], 'signed out: nobody\u2019s list is loaded');
		assert.deepEqual(set.rememberEncryptedWorkspaces([WORK]), [], 'and nothing is added to nobody\u2019s');
	});

	it('can be added to for a person who isn\u2019t loaded, without loading them', () => {
		set.setEncryptedWorkspaceOwner(BOB);
		assert.deepEqual(set.rememberEncryptedWorkspaces([FAMILY], ALICE), [FAMILY]);
		assert.equal(set.isEncryptedWorkspaceHere(FAMILY), false, 'Bob\u2019s list is untouched');
		assert.deepEqual(JSON.parse(backing.get(KEY(ALICE))), [FAMILY]);
	});

	it('tells a note\u2019s room by its workspace, and never a markup room', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY.toUpperCase()]);
		assert.equal(set.isEncryptedDocHere(`${FAMILY}:note-1`), true, 'ids are compared without case');
		assert.equal(set.isEncryptedDocHere(`${FAMILY}:__notes_registry__`), true);
		assert.equal(set.isEncryptedDocHere(`${PLAIN}:note-1`), false);
		assert.equal(set.isEncryptedDocHere(`markup:${FAMILY}`), false);
		assert.equal(set.isEncryptedDocHere('note-1'), false);
		assert.equal(set.isEncryptedDocHere(''), false);
		assert.equal(set.isEncryptedDocHere(null), false);
	});

	it('takes what another tab learned, but another tab can\u2019t shrink it', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
		let told = 0;
		set.onEncryptedWorkspacesChanged(() => { told += 1; });
		const storage = (windowListeners.get('storage') || [])[0];
		assert.ok(storage, 'listens for other tabs');
		backing.set(KEY(ALICE), JSON.stringify([WORK]));
		storage({ key: KEY(ALICE) });
		assert.deepEqual(set.encryptedWorkspacesHere(), [FAMILY, WORK].sort(), 'Work added, Family kept');
		assert.equal(told, 1);
	});

	it('survives a broken entry, and repairs it on the next add', () => {
		backing.set(KEY(ALICE), '{not json');
		set.setEncryptedWorkspaceOwner(ALICE);
		assert.deepEqual(set.encryptedWorkspacesHere(), []);
		set.rememberEncryptedWorkspaces([FAMILY]);
		assert.deepEqual(JSON.parse(backing.get(KEY(ALICE))), [FAMILY]);
	});

	it('is forgotten only by name, on the sign-out that took the workspaces off the device', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY, WORK]);
		set.forgetEncryptedWorkspacesHere(ALICE, [FAMILY]);
		assert.deepEqual(set.encryptedWorkspacesHere(), [WORK]);
		set.forgetEncryptedWorkspacesHere(ALICE, [WORK]);
		assert.equal(backing.has(KEY(ALICE)), false, 'the entry goes once it\u2019s empty');
	});
});

describe('the server\u2019s word against the device\u2019s (attack review: downgrade)', () => {
	it('a server "not encrypted" for a workspace this device knows is encrypted changes nothing', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
		const warnings = [];
		const warn = console.warn;
		console.warn = (...line) => warnings.push(line.join(' '));
		try {
			const [family, plain] = mapWorkspaceList([
				{ id: FAMILY, name: 'Family', role: 'OWNER', encrypted: false },
				{ id: PLAIN, name: 'Plain', role: 'OWNER', encrypted: false },
			]);
			assert.equal(family.encrypted, true, 'still encrypted here');
			assert.equal(plain.encrypted, false, 'an ordinary workspace stays ordinary');
			mapWorkspaceList([{ id: FAMILY, name: 'Family', role: 'OWNER' }]);
		} finally {
			console.warn = warn;
		}
		assert.equal(warnings.length, 1, 'said once in the console, not on every refresh');
		assert.match(warnings[0], /not encrypted/);
	});

	it('a server "encrypted" is believed and kept, so a later "no" can\u2019t undo it', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		const [first] = mapWorkspaceList([{ id: WORK, name: 'Work', role: 'EDITOR', encrypted: true }]);
		assert.equal(first.encrypted, true);
		assert.equal(set.isEncryptedWorkspaceHere(WORK), true, 'learned from the list');
		const warn = console.warn;
		console.warn = () => {};
		try {
			const [later] = mapWorkspaceList([{ id: WORK, name: 'Work', role: 'EDITOR', encrypted: false }]);
			assert.equal(later.encrypted, true);
		} finally {
			console.warn = warn;
		}
	});

	it('the cached copy of the list, saved while the server said no, still reads encrypted', () => {
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
		writeWorkspaceListLocalCache(ALICE, [
			{ id: FAMILY, name: 'Family', role: 'OWNER', encrypted: false, createdAt: '', updatedAt: '' },
			{ id: PLAIN, name: 'Plain', role: 'OWNER', encrypted: false, createdAt: '', updatedAt: '' },
		]);
		const cached = readWorkspaceListLocalCache(ALICE);
		assert.equal(cached.find((workspace) => workspace.id === FAMILY).encrypted, true);
		assert.equal(cached.find((workspace) => workspace.id === PLAIN).encrypted, false);
	});
});
