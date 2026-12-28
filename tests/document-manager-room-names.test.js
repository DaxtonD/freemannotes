'use strict';

// DocumentManager never syncs one room's copy into another room.
//
// The device half of the crossed-lists fix (src/core/roomNames.ts). Built in Node with the two
// providers replaced by fakes that record every room they are asked for, so the rule can be checked
// directly: every local copy and every live connection names its workspace, and a connection only
// ever joins a doc to the room that doc is registered as. The fake local copy finishes loading only
// when the test says so, which puts a workspace switch exactly where it has to land.
//
// Run individually:  node --test tests/document-manager-room-names.test.js

require('ts-node/register/transpile-only');

// Vite's `import.meta.env` doesn't exist under Node, and Node takes any file mentioning `import.meta`
// for an ES module and refuses it. So, for this test only, each compiled TypeScript file gets an
// empty stand-in: every VITE_* flag reads as unset, which is how the app runs with none configured.
{
	const compileTs = require.extensions['.ts'];
	require.extensions['.ts'] = (module, filename) => {
		const compile = module._compile;
		module._compile = function compileWithoutImportMeta(code, file) {
			return compile.call(this, code.replace(/import\.meta/g, '({ env: {} })'), file);
		};
		return compileTs(module, filename);
	};
	// DocumentManager runs a connection watchdog for the life of the page. Here it would keep Node
	// running after the last test, so intervals don't count towards staying alive. (Timeouts fire
	// once and are gone; the tests themselves wait on them.)
	{
		const original = globalThis.setInterval;
		globalThis.setInterval = (...args) => {
			const handle = original(...args);
			handle?.unref?.();
			return handle;
		};
	}
	// The import chain reaches a component or two with CSS modules; class names are all they need.
	require.extensions['.css'] = (module) => {
		module.exports = new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? key : undefined) });
	};
}

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const WS_A = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const WS_B = '7f2a9c14-3d55-4e2b-8c6e-5a9d0e7b3c02';
const NOTE = '9d1c2f3e-0000-4000-8000-000000000001';

// ── fakes ────────────────────────────────────────────────────────────────────
const opened = { idb: [], ws: [] };
const deletedDatabases = [];
let databaseNames = [];

class FakeEmitter {
	constructor() { this.handlers = new Map(); }
	on(event, fn) { if (!this.handlers.has(event)) this.handlers.set(event, new Set()); this.handlers.get(event).add(fn); }
	off(event, fn) { this.handlers.get(event)?.delete(fn); }
	emit(event, ...args) { for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args); }
}

class FakeIndexeddbPersistence extends FakeEmitter {
	constructor(name, doc) {
		super();
		this.name = name;
		this.doc = doc;
		this.synced = false;
		opened.idb.push(this);
	}
	finishLoading() { this.synced = true; this.emit('synced', this); }
	pause() {}
	resume() {}
	destroy() { this.destroyed = true; }
}

class FakeWebsocketProvider extends FakeEmitter {
	constructor(url, roomname, doc) {
		super();
		this.roomname = roomname;
		this.doc = doc;
		this.ws = null;
		this.wsconnected = false;
		this.wsconnecting = false;
		this.synced = false;
		this.shouldConnect = true;
		this.messageHandlers = [];
		opened.ws.push(this);
	}
	connect() {}
	disconnect() {}
	destroy() { this.destroyed = true; }
}

function stubModule(resolvedPath, exports) {
	const stub = new Module(resolvedPath);
	stub.filename = resolvedPath;
	stub.loaded = true;
	stub.exports = exports;
	require.cache[resolvedPath] = stub;
}
stubModule(path.join(__dirname, '..', 'src', 'core', 'yIndexeddb.ts'), { IndexeddbPersistence: FakeIndexeddbPersistence });
stubModule(require.resolve('y-websocket'), { WebsocketProvider: FakeWebsocketProvider });

globalThis.WebSocket = globalThis.WebSocket || function FakeWebSocket() {};
globalThis.indexedDB = {
	databases: async () => databaseNames.map((name) => ({ name })),
	deleteDatabase: (name) => {
		deletedDatabases.push(name);
		const request = {};
		setTimeout(() => request.onsuccess?.(), 0);
		return request;
	},
};

const { DocumentManager } = require('../src/core/DocumentManager.ts');

// ── helpers ──────────────────────────────────────────────────────────────────
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function idbFor(roomName) {
	return opened.idb.filter((p) => p.name === roomName).at(-1);
}

/** The rule itself: every copy and connection names a workspace, and a connection only joins a doc to its own room. */
function assertNoRoomCrossed(manager) {
	for (const p of opened.idb) assert.ok(p.name.includes(':') && !p.name.startsWith(':'), `local copy opened under a bare name: ${p.name}`);
	for (const p of opened.ws) {
		assert.ok(p.roomname.includes(':') && !p.roomname.startsWith(':'), `connection opened under a bare name: ${p.roomname}`);
		assert.equal(p.doc, p.registeredDocAtOpen, `connection for ${p.roomname} carried a doc registered under another room`);
	}
	void manager;
}

function makeManager({ workspaceId = null } = {}) {
	const manager = new DocumentManager('ws://test.invalid/yjs', {
		enableWebsocketSync: true,
		initialWorkspaceId: workspaceId ?? undefined,
	});
	// Record, for every connection made, which doc the manager had registered under that name then.
	const docs = manager.docs;
	const originalPush = opened.ws.push.bind(opened.ws);
	opened.ws.push = (provider) => {
		provider.registeredDocAtOpen = docs.get(provider.roomname);
		return originalPush(provider);
	};
	return manager;
}

beforeEach(() => {
	opened.idb.length = 0;
	opened.ws.length = 0;
	opened.ws.push = Array.prototype.push;
	deletedDatabases.length = 0;
	databaseNames = [];
});

// ── tests ────────────────────────────────────────────────────────────────────
describe('a room is never opened without its workspace', () => {
	it('with no workspace set, opening the note list fails like a switch mid-open, and opens nothing', async () => {
		const manager = makeManager();
		await assert.rejects(manager.getNotesRegistryDoc(), (err) => err.name === 'WorkspaceChangedError');
		await assert.rejects(manager.getDocReady(NOTE), (err) => err.name === 'WorkspaceChangedError');
		assert.equal(opened.idb.length, 0, 'no local copy, so no copy shared by every workspace');
		assert.equal(opened.ws.length, 0, 'no connection for the server to file under the cookie\'s workspace');
	});

	it('the synchronous getDoc hands back a loose doc instead of crashing a screen on the way out', () => {
		const manager = makeManager();
		const doc = manager.getDoc(NOTE);
		assert.ok(doc, 'a doc to read from');
		assert.equal(opened.idb.length, 0);
		assert.equal(manager.docs.size, 0, 'and nothing kept that the watchdog could later connect');
	});

	it('with a workspace, rooms are opened under the workspace-qualified name', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const pending = manager.getDocWithSync(NOTE);
		await tick();
		idbFor(`${WS_A}:${NOTE}`).finishLoading();
		await pending;
		assert.ok(opened.ws.some((p) => p.roomname === `${WS_A}:${NOTE}`));
		assertNoRoomCrossed(manager);
	});
});

describe('a workspace switch mid-open never pairs a doc with the other workspace\'s room', () => {
	it('a switch while the note list is loading abandons it, and B\'s list opens under B\'s name', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const pending = manager.getDocWithSync('__notes_registry__');
		await tick();
		manager.setActiveWorkspaceId(WS_B);
		idbFor(`${WS_A}:__notes_registry__`)?.finishLoading();
		await assert.rejects(pending, (err) => err.name === 'WorkspaceChangedError');
		// B's own list, opened by the switch.
		await tick();
		idbFor(`${WS_B}:__notes_registry__`)?.finishLoading();
		await tick();
		await tick();
		assertNoRoomCrossed(manager);
		assert.ok(!opened.ws.some((p) => p.roomname === `${WS_B}:__notes_registry__` && p.doc === manager.docs.get(`${WS_A}:__notes_registry__`)));
	});

	it('a switch landing after the load but before the connection is wired also abandons it', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const pending = manager.getDocWithSync(NOTE);
		await tick();
		const idb = idbFor(`${WS_A}:${NOTE}`);
		// The load finishes, and the switch is queued to run in the very next turn, which is the gap
		// between getDocReady returning and getDocWithSync carrying on.
		idb.finishLoading();
		queueMicrotask(() => manager.setActiveWorkspaceId(WS_B));
		try {
			await pending;
		} catch (err) {
			assert.equal(err.name, 'WorkspaceChangedError');
		}
		await tick();
		assertNoRoomCrossed(manager);
	});

	it('a connection is refused for a doc not registered under that room name', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const pending = manager.getDocWithSync(NOTE);
		await tick();
		idbFor(`${WS_A}:${NOTE}`).finishLoading();
		const docA = await pending;
		const before = opened.ws.length;
		manager.ensureWebsocketProvider(`${WS_B}:${NOTE}`, docA);
		manager.ensureWebsocketProvider(NOTE, docA);
		assert.equal(opened.ws.length, before, 'neither another workspace\'s room nor a bare name');
	});
});

describe('a list the server refused', () => {
	it('is thrown away here, unsent changes and all, and the app is told so it can reload', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const refusals = [];
		manager.subscribeListRefused((refused) => refusals.push(refused));
		const room = `${WS_A}:__notes_registry__`;
		const pending = manager.getDocWithSync('__notes_registry__');
		await tick();
		idbFor(room).finishLoading();
		await pending;
		const provider = opened.ws.find((p) => p.roomname === room);
		assert.ok(provider, 'the list connected');

		provider.emit('connection-close', { code: 1008, reason: 'list-from-another-workspace' });
		await tick();
		await tick();
		await tick();

		assert.equal(manager.docs.has(room), false, 'the copy is gone from memory');
		assert.ok(deletedDatabases.includes(room), 'and from this device');
		assert.deepEqual(refusals, [{ roomName: room, activeWorkspace: true }]);
	});

	it('an ordinary 1008 (access taken away) is not treated as a refused list', async () => {
		const manager = makeManager({ workspaceId: WS_A });
		const refusals = [];
		manager.subscribeListRefused((refused) => refusals.push(refused));
		const pending = manager.getDocWithSync(NOTE);
		await tick();
		idbFor(`${WS_A}:${NOTE}`).finishLoading();
		await pending;
		opened.ws.find((p) => p.roomname === `${WS_A}:${NOTE}`).emit('connection-close', { code: 1008, reason: 'forbidden' });
		await tick();
		await tick();
		assert.deepEqual(refusals, []);
		assert.ok(!deletedDatabases.includes(`${WS_A}:${NOTE}`), 'a note\'s copy is not deleted for an access refusal');
	});
});

describe('leftover copies that named no workspace', () => {
	it('are deleted at startup; everything else is left alone', async () => {
		databaseNames = [
			'__notes_registry__',
			'__labels_registry__',
			NOTE,
			`${WS_A}:__notes_registry__`,
			`${WS_A}:${NOTE}`,
			'freemannotes.note-media.v1',
			'workbox-expiration',
		];
		const manager = makeManager({ workspaceId: WS_A });
		const removed = await manager.removeUnscopedRoomDatabases();
		assert.deepEqual(removed.sort(), ['__labels_registry__', '__notes_registry__', NOTE].sort());
		assert.deepEqual(deletedDatabases.sort(), removed.sort());
	});
});
