'use strict';

// A real DocumentManager in Node, with everything that would reach a browser or a server replaced
// by fakes that record what they were asked for:
//   - the local copy (yIndexeddb.ts) finishes loading only when a test calls finishLoading(), so a
//     test can put something exactly between "asked for" and "loaded";
//   - y-websocket's provider and the encrypted relay's connection (EncryptedRoomConnection.ts) are
//     plain emitters whose connected / read-only / pending state a test sets by hand, and whose
//     events (`confirmed`, `connection-close`, ...) it fires;
//   - localStorage is a Map, so the stores DocumentManager writes (unsent-edit marks, breadcrumbs,
//     the device's encrypted-workspace list) work and can be read back.
//
// Require this BEFORE anything from src/: it installs the stubs that DocumentManager's imports
// pick up. Each test file runs in its own process (node --test), so the stubs don't leak.

require('ts-node/register/transpile-only');

const Module = require('node:module');
const path = require('node:path');

// Vite's `import.meta.env` doesn't exist under Node, and Node takes any file mentioning `import.meta`
// for an ES module and refuses it. So each compiled TypeScript file gets an empty stand-in: every
// VITE_* flag reads as unset, which is how the app runs with none configured.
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
	const original = globalThis.setInterval;
	globalThis.setInterval = (...args) => {
		const handle = original(...args);
		handle?.unref?.();
		return handle;
	};
	// The import chain reaches a component or two with CSS modules; class names are all they need.
	require.extensions['.css'] = (module) => {
		module.exports = new Proxy({}, { get: (_target, key) => (typeof key === 'string' ? key : undefined) });
	};
}

const backing = new Map();
const localStorageStub = {
	getItem: (key) => (backing.has(key) ? backing.get(key) : null),
	setItem: (key, value) => backing.set(key, String(value)),
	removeItem: (key) => backing.delete(key),
	clear: () => backing.clear(),
	key: (index) => [...backing.keys()][index] ?? null,
	get length() {
		return backing.size;
	},
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorageStub, configurable: true, writable: true });
// Only what DocumentManager's edit handling reaches for (its pending-badge debounce, the stores).
globalThis.window = globalThis.window || {
	localStorage: localStorageStub,
	setTimeout: (...args) => setTimeout(...args),
	clearTimeout: (handle) => clearTimeout(handle),
	addEventListener() {},
	removeEventListener() {},
	dispatchEvent() {},
	location: { hostname: 'localhost', href: 'http://localhost/' },
	navigator: { userAgent: 'node' },
};
globalThis.CustomEvent = globalThis.CustomEvent || class CustomEvent {
	constructor(type, init) {
		this.type = type;
		this.detail = init?.detail;
	}
};

const opened = { idb: [], ws: [], relay: [] };
const deletedDatabases = [];
let databaseNames = [];

class FakeEmitter {
	constructor() {
		this.handlers = new Map();
	}
	on(event, fn) {
		if (!this.handlers.has(event)) this.handlers.set(event, new Set());
		this.handlers.get(event).add(fn);
	}
	off(event, fn) {
		this.handlers.get(event)?.delete(fn);
	}
	emit(event, ...args) {
		for (const fn of [...(this.handlers.get(event) ?? [])]) fn(...args);
	}
	listenerCount(event) {
		return this.handlers.get(event)?.size ?? 0;
	}
}

class FakeIndexeddbPersistence extends FakeEmitter {
	constructor(name, doc) {
		super();
		this.name = name;
		this.doc = doc;
		this.synced = false;
		opened.idb.push(this);
	}
	finishLoading() {
		this.synced = true;
		this.emit('synced', this);
	}
	pause() {}
	resume() {}
	destroy() {
		this.destroyed = true;
	}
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
	destroy() {
		this.destroyed = true;
	}
}

/** Stands in for EncryptedRoomConnection: the same surface DocumentManager drives, set by hand. */
class FakeEncryptedRoomConnection extends FakeEmitter {
	constructor(options) {
		super();
		this.options = options;
		this.roomname = options.roomId;
		this.doc = options.doc;
		this.ws = null;
		this.messageHandlers = [];
		this.wsUnsuccessfulReconnects = 0;
		this.awareness = null;
		this.wsconnected = false;
		this.wsconnecting = false;
		this.synced = false;
		this.readOnly = false;
		this.hasPendingChanges = false;
		this.shouldConnect = options.connect;
		opened.relay.push(this);
	}
	connect() {
		this.shouldConnect = true;
	}
	disconnect() {
		this.shouldConnect = false;
	}
	destroy() {
		this.destroyed = true;
	}
	/** What the real one does when its relay says SYNCED: connected, synced, and maybe confirmed. */
	becomeConnected({ readOnly = false } = {}) {
		this.wsconnected = true;
		this.synced = true;
		this.readOnly = readOnly;
		this.emit('status', { status: 'connected' });
		this.emit('sync', true);
		this.emit('synced', true);
	}
	/** The relay acknowledged everything this device had sent. */
	confirm() {
		this.hasPendingChanges = false;
		this.emit('confirmed', true);
	}
	/** The socket went: the real one reports a close with no code first, or 1008 with a reason when refused. */
	close(code = null, reason = '') {
		this.wsconnected = false;
		this.synced = false;
		this.emit('status', { status: 'disconnected' });
		this.emit('connection-close', { code, reason });
	}
}

function stubModule(resolvedPath, exports) {
	const stub = new Module(resolvedPath);
	stub.filename = resolvedPath;
	stub.loaded = true;
	stub.exports = exports;
	require.cache[resolvedPath] = stub;
}
const src = path.join(__dirname, '..', '..', 'src', 'core');
stubModule(path.join(src, 'yIndexeddb.ts'), { IndexeddbPersistence: FakeIndexeddbPersistence });
stubModule(path.join(src, 'encryptedRelay', 'EncryptedRoomConnection.ts'), { EncryptedRoomConnection: FakeEncryptedRoomConnection });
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

const { DocumentManager } = require('../../src/core/DocumentManager.ts');

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeManager({ workspaceId = null, encryptedWorkspaceIds = [] } = {}) {
	const manager = new DocumentManager('ws://test.invalid/yjs', {
		enableWebsocketSync: true,
		initialWorkspaceId: workspaceId ?? undefined,
	});
	if (encryptedWorkspaceIds.length > 0) manager.markEncryptedWorkspaces(encryptedWorkspaceIds);
	return manager;
}

/** Opens a note the way a screen does, lets its local copy load, and hands back the doc and its connection. */
async function openNote(manager, workspaceId, noteId) {
	const roomName = `${workspaceId}:${noteId}`;
	const pending = manager.getDocWithSync(noteId);
	await tick();
	opened.idb.filter((p) => p.name === roomName).at(-1)?.finishLoading();
	const doc = await pending;
	await tick();
	const connection = [...opened.relay, ...opened.ws].filter((p) => p.roomname === roomName).at(-1) ?? null;
	return { doc, connection, roomName };
}

function reset() {
	opened.idb.length = 0;
	opened.ws.length = 0;
	opened.relay.length = 0;
	deletedDatabases.length = 0;
	databaseNames = [];
	backing.clear();
}

module.exports = {
	DocumentManager,
	FakeEncryptedRoomConnection,
	FakeWebsocketProvider,
	opened,
	deletedDatabases,
	setDatabaseNames: (names) => {
		databaseNames = names;
	},
	localStorageBacking: backing,
	makeManager,
	openNote,
	tick,
	reset,
};
