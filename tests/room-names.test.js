'use strict';

// Room-name rules on the device (src/core/roomNames.ts) and what happens after the server refuses a
// list (src/core/listRefusedReload.ts). The server half is tests/registry-crossover.test.js.
//
// Run individually:  node --test tests/room-names.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { LIST_REFUSED_CLOSE_REASON, isUnscopedRoomName, namesAWorkspace } = require('../src/core/roomNames.ts');
const { reloadOnceForRefusedList, takeListRefusedNotice } = require('../src/core/listRefusedReload.ts');
const { REGISTRY_CROSSOVER_REASON } = require('../server/registryCrossover');

const WS = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const NOTE = '9d1c2f3e-0000-4000-8000-000000000001';

describe('room names', () => {
	it('a room names its workspace', () => {
		assert.equal(namesAWorkspace(`${WS}:${NOTE}`), true);
		assert.equal(namesAWorkspace(`${WS}:__notes_registry__`), true);
		assert.equal(namesAWorkspace('__notes_registry__'), false);
		assert.equal(namesAWorkspace(NOTE), false);
		assert.equal(namesAWorkspace(':__notes_registry__'), false, 'an empty workspace is no workspace');
		assert.equal(namesAWorkspace(''), false);
	});

	it('only bare lists and bare note ids count as leftovers to delete', () => {
		for (const name of ['__notes_registry__', '__labels_registry__', '__collections_registry__', NOTE, NOTE.toUpperCase()]) {
			assert.equal(isUnscopedRoomName(name), true, name);
		}
		for (const name of [
			`${WS}:__notes_registry__`,
			`${WS}:${NOTE}`,
			'freemannotes.note-media.v1',
			'freemannotes.sync-outbox.v1',
			'workbox-expiration',
			'markup:abc',
			'',
		]) {
			assert.equal(isUnscopedRoomName(name), false, name);
		}
	});

	it('the app listens for exactly the reason the server sends', () => {
		assert.equal(LIST_REFUSED_CLOSE_REASON, REGISTRY_CROSSOVER_REASON);
	});
});

describe('after the server refuses a list', () => {
	function memoryStore() {
		const data = new Map();
		return {
			data,
			getItem: (key) => (data.has(key) ? data.get(key) : null),
			setItem: (key, value) => { data.set(key, String(value)); },
			removeItem: (key) => { data.delete(key); },
		};
	}
	const onScreen = { roomName: `${WS}:__notes_registry__`, activeWorkspace: true };

	it('reloads once for a list on screen, then explains it once', () => {
		const store = memoryStore();
		let reloads = 0;
		assert.equal(reloadOnceForRefusedList(onScreen, { store, reload: () => { reloads += 1; } }), true);
		assert.equal(reloads, 1);
		assert.equal(takeListRefusedNotice(store), true);
		assert.equal(takeListRefusedNotice(store), false, 'said once');
	});

	it('never reloads twice for the same list in one session, so it cannot loop', () => {
		const store = memoryStore();
		let reloads = 0;
		const reload = () => { reloads += 1; };
		reloadOnceForRefusedList(onScreen, { store, reload });
		assert.equal(reloadOnceForRefusedList(onScreen, { store, reload }), false);
		assert.equal(reloads, 1);
		// A different list still gets its one reload.
		assert.equal(reloadOnceForRefusedList({ ...onScreen, roomName: `${WS}:__labels_registry__` }, { store, reload }), true);
		assert.equal(reloads, 2);
	});

	it('leaves the screen alone for a list of a workspace that is not showing', () => {
		let reloads = 0;
		assert.equal(reloadOnceForRefusedList({ ...onScreen, activeWorkspace: false }, { store: memoryStore(), reload: () => { reloads += 1; } }), false);
		assert.equal(reloads, 0);
	});

	it('does not reload when it cannot remember having done so', () => {
		let reloads = 0;
		const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => {}, removeItem: () => {} };
		assert.equal(reloadOnceForRefusedList(onScreen, { store: broken, reload: () => { reloads += 1; } }), false);
		assert.equal(reloadOnceForRefusedList(onScreen, { store: null, reload: () => { reloads += 1; } }), false);
		assert.equal(reloads, 0);
	});
});
