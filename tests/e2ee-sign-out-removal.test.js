'use strict';

// Signing out, chosen, with encrypted workspaces on this device (src/core/e2ee/signOutHere.ts, canvas
// board 5). What counts as not sent yet, and what goes: the rooms' copies, the relay positions, the
// grid's saved titles and order, share destinations, a workspace made offline, and the keys, last.
// Nothing of an ordinary workspace is touched, and one step failing doesn't stop the others.
//
// Run individually:  node --test tests/e2ee-sign-out-removal.test.js

require('ts-node/register/transpile-only');
require('./helpers/e2eeRouterBridge').installRouterBridge();
// Something these stores import draws a component; its CSS module names stand for themselves.
const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

// The stores here use localStorage, some through window.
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
	navigator: { userAgent: 'node' },
	location: { hostname: 'localhost', href: 'http://localhost/' },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	dispatchEvent() {},
	addEventListener() {},
	removeEventListener() {},
};
globalThis.CustomEvent = globalThis.CustomEvent || class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { toHex } = require('../src/core/crypto/bytes.ts');
const markers = require('../src/core/roomOfflineEditMarkers.ts');
const { findUnsentEncryptedChanges, removeEncryptedWorkspacesHere } = require('../src/core/e2ee/signOutHere.ts');
const { rememberShareDestination, readShareDestinations } = require('../src/core/shareDestinations.ts');
const { readNoteOrderSnapshot, writeNoteOrderSnapshot } = require('../src/core/noteOrderSnapshot.ts');
const { readWorkspaceRenderSnapshot } = require('../src/core/workspaceRenderSnapshot.ts');
const workspaceSet = require('../src/core/e2ee/encryptedWorkspaceSet.ts');

const USER = '11111111-1111-4111-8111-111111111111';
const FAMILY = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';
const PLAIN = '44444444-4444-4444-8444-444444444444';

function saveSnapshot(workspaceId, notes) {
	backing.set(`freemannotes.workspaceRenderSnapshot.v1.${workspaceId}`, JSON.stringify({
		v: 1,
		workspaceId,
		orderedIds: notes.map((note) => note.id),
		notes: notes.map((note) => ({ id: note.id, type: 'text', title: note.title, content: '', richContent: null, checklistItems: [], createdAt: 1, updatedAt: 1 })),
		savedAt: new Date().toISOString(),
	}));
}

async function personWithKeys() {
	const store = createMemoryKeyStore();
	await keys.prepareEncryptedWorkspace({ store, userId: USER, workspaceId: FAMILY, appDeviceId: 'phone', phraseWords: ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'] });
	await keys.confirmSetup(store, USER);
	return store;
}

function fakeRooms({ fail = false } = {}) {
	const calls = [];
	return {
		calls,
		async removeLocalWorkspaceData(workspaceIds, knownRoomNames) {
			calls.push({ workspaceIds: [...workspaceIds].sort(), knownRoomNames: [...knownRoomNames] });
			if (fail) throw new Error('the database is held open');
		},
	};
}

beforeEach(() => {
	backing.clear();
	markers.resetRoomOfflineEditMarkerCacheForTests();
	workspaceSet.resetEncryptedWorkspaceSetForTests();
});

describe('what signing out would lose', () => {
	it('lists unsent notes in encrypted workspaces, by their last-drawn title, and nothing of ordinary ones', async () => {
		saveSnapshot(FAMILY, [{ id: 'n1', title: 'Christmas list' }]);
		markers.markRoomOfflineEdit(`${FAMILY}:n1`);
		markers.markRoomOfflineEdit(`${WORK}:n2`);
		markers.markRoomOfflineEdit(`${PLAIN}:n3`);
		const changes = await findUnsentEncryptedChanges({ userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY, WORK] });
		assert.deepEqual(changes, [
			{ kind: 'note', workspaceId: FAMILY, roomName: `${FAMILY}:n1`, title: 'Christmas list' },
			{ kind: 'note', workspaceId: WORK, roomName: `${WORK}:n2`, title: null },
		]);
	});

	it('counts the note, collection and label lists once per workspace', async () => {
		markers.markRoomOfflineEdit(`${FAMILY}:__notes_registry__`);
		markers.markRoomOfflineEdit(`${FAMILY}:__labels_registry__`);
		const changes = await findUnsentEncryptedChanges({ userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY] });
		assert.deepEqual(changes, [{ kind: 'note-list', workspaceId: FAMILY }]);
	});

	it('says nothing when everything is on the server', async () => {
		assert.deepEqual(await findUnsentEncryptedChanges({ userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY] }), []);
	});

	it('matches workspace ids however they are spelled', async () => {
		markers.markRoomOfflineEdit(`${FAMILY}:n1`);
		const changes = await findUnsentEncryptedChanges({ userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY.toUpperCase()] });
		assert.equal(changes.length, 1);
	});
});

describe('taking encrypted workspaces off this device', () => {
	it('removes their rooms, positions, saved titles, order and share destinations, then the keys', async () => {
		const store = await personWithKeys();
		const keyId = toHex(await keys.deviceKeyIdHere(store, USER));
		saveSnapshot(FAMILY, [{ id: 'n1', title: 'Christmas list' }]);
		saveSnapshot(PLAIN, [{ id: 'p1', title: 'Groceries' }]);
		writeNoteOrderSnapshot(FAMILY, ['n1', 'n2']);
		writeNoteOrderSnapshot(PLAIN, ['p1']);
		rememberShareDestination(USER, { docId: `${FAMILY}:n1`, openNoteId: 'n1', openWorkspaceId: FAMILY, title: 'Christmas list', type: 'text', groupKind: 'workspace', folderName: null });
		rememberShareDestination(USER, { docId: `${PLAIN}:p1`, openNoteId: 'p1', openWorkspaceId: PLAIN, title: 'Groceries', type: 'text', groupKind: 'workspace', folderName: null });
		const rooms = fakeRooms();
		let cleared = 0;
		const removedOnServer = [];

		const result = await removeEncryptedWorkspacesHere({
			store,
			rooms,
			userId: USER,
			deviceId: 'phone',
			encryptedWorkspaceIds: [FAMILY],
			removeDeviceOnServer: async (id) => { removedOnServer.push(id); },
			relayPositions: { clear: async () => { cleared += 1; } },
		});

		assert.deepEqual(result, { removedOnServer: true, removedWorkspaceIds: [FAMILY] });
		assert.deepEqual(removedOnServer, [keyId], "this device's own key id, removed on the server");
		assert.equal(rooms.calls.length, 1);
		assert.deepEqual(rooms.calls[0].workspaceIds, [FAMILY]);
		for (const name of [`${FAMILY}:__notes_registry__`, `${FAMILY}:__collections_registry__`, `${FAMILY}:__labels_registry__`, `${FAMILY}:n1`, `${FAMILY}:n2`]) {
			assert.ok(rooms.calls[0].knownRoomNames.includes(name), name);
		}
		assert.ok(!rooms.calls[0].knownRoomNames.some((name) => name.startsWith(PLAIN)));
		assert.equal(cleared, 1);
		assert.equal(readWorkspaceRenderSnapshot(FAMILY), null, 'the titles drawn for the grid go');
		assert.deepEqual(readNoteOrderSnapshot(FAMILY), []);
		assert.equal(readWorkspaceRenderSnapshot(PLAIN)?.notes[0].title, 'Groceries', 'an ordinary workspace keeps its own');
		assert.deepEqual(readNoteOrderSnapshot(PLAIN), ['p1']);
		assert.deepEqual(readShareDestinations(USER).map((entry) => entry.docId), [`${PLAIN}:p1`]);
		assert.equal(await store.getPerson(USER), null, 'the keys go too');
	});

	it('sweeps every other entry named after an encrypted workspace (found in the browser run), and nothing else', async () => {
		const store = await personWithKeys();
		backing.set(`layout:${FAMILY}:card:desktop:card-400`, JSON.stringify({ workspaceId: FAMILY, heights: { n1: 180 } }));
		backing.set(`freemannotes.activeWorkspaceSharedPlacements.v1:${USER}:${FAMILY.toUpperCase()}`, '[]');
		backing.set(`layout:${PLAIN}:card:desktop:card-400`, '{}');
		backing.set(`freemannotes.encryptedTrashState.v1:${USER}`, JSON.stringify({ [`${FAMILY}:n1`]: true }));
		await removeEncryptedWorkspacesHere({ store, rooms: fakeRooms(), userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY], removeDeviceOnServer: null, relayPositions: { clear: async () => {} } });
		assert.deepEqual([...backing.keys()].filter((key) => key.toLowerCase().includes(FAMILY)), [], 'nothing named after Family is left');
		assert.ok(backing.has(`layout:${PLAIN}:card:desktop:card-400`), 'an ordinary workspace keeps its own');
		assert.ok(backing.has(`freemannotes.encryptedTrashState.v1:${USER}`), 'trash states waiting to be sent are kept on purpose');
	});

	it('offline: nothing is asked of the server, and everything here still goes', async () => {
		const store = await personWithKeys();
		const result = await removeEncryptedWorkspacesHere({ store, rooms: fakeRooms(), userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [FAMILY], removeDeviceOnServer: null, relayPositions: { clear: async () => {} } });
		assert.equal(result.removedOnServer, false);
		assert.equal(await store.getPerson(USER), null);
	});

	it('one step failing does not stop the others: the keys still go', async () => {
		const store = await personWithKeys();
		saveSnapshot(FAMILY, [{ id: 'n1', title: 'Christmas list' }]);
		const result = await removeEncryptedWorkspacesHere({
			store,
			rooms: fakeRooms({ fail: true }),
			userId: USER,
			deviceId: 'phone',
			encryptedWorkspaceIds: [FAMILY],
			removeDeviceOnServer: async () => { throw new Error('offline after all'); },
			relayPositions: { clear: async () => { throw new Error('blocked'); } },
		});
		assert.equal(result.removedOnServer, false);
		assert.equal(readWorkspaceRenderSnapshot(FAMILY), null);
		assert.equal(await store.getPerson(USER), null);
	});

	it('takes what the device knows too, not only the server’s list (attack review M3), then forgets it', async () => {
		// Family has keys here; Work is only on the device's list (the person was taken out of it, so
		// the server's list no longer has it), with a title and an unsent change still here.
		const store = await personWithKeys();
		workspaceSet.rememberEncryptedWorkspaces([WORK, FAMILY], USER);
		saveSnapshot(WORK, [{ id: 'w1', title: 'Budget' }]);
		markers.markRoomOfflineEdit(`${WORK}:w1`);
		const unsent = await findUnsentEncryptedChanges({ userId: USER, deviceId: 'phone', encryptedWorkspaceIds: [] });
		assert.deepEqual(unsent, [{ kind: 'note', workspaceId: WORK, roomName: `${WORK}:w1`, title: 'Budget' }], 'the screen lists it before anything goes');
		const rooms = fakeRooms();
		const result = await removeEncryptedWorkspacesHere({
			store,
			rooms,
			userId: USER,
			deviceId: 'phone',
			encryptedWorkspaceIds: [],
			removeDeviceOnServer: null,
		});
		assert.deepEqual(result.removedWorkspaceIds.sort(), [FAMILY, WORK].sort());
		assert.deepEqual(rooms.calls[0].workspaceIds, [FAMILY, WORK].sort());
		assert.equal(readWorkspaceRenderSnapshot(WORK), null, 'its titles are gone too');
		assert.deepEqual(workspaceSet.encryptedWorkspacesHere(USER), [], 'and the device no longer lists them');
	});

	it('keys that could not be removed keep the workspaces on the device’s list', async () => {
		const store = await personWithKeys();
		workspaceSet.rememberEncryptedWorkspaces([FAMILY], USER);
		const stuck = { ...store, deletePerson: async () => { throw new Error('the key store is held open'); } };
		await removeEncryptedWorkspacesHere({
			store: stuck,
			rooms: fakeRooms(),
			userId: USER,
			deviceId: 'phone',
			encryptedWorkspaceIds: [FAMILY],
			removeDeviceOnServer: null,
		});
		assert.deepEqual(workspaceSet.encryptedWorkspacesHere(USER), [FAMILY], 'keys still here: still encrypted here');
	});
});
