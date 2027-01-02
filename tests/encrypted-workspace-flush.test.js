'use strict';

// Sending an encrypted workspace's unsent edits while nobody has it open
// (src/core/encryptedRelay/encryptedWorkspaceFlush.ts). Leaving an encrypted workspace on a bad
// connection used to strand its edits on the device until it was opened again. What's pinned down:
// only marked rooms are sent, a mark clears only on the relay's acknowledgement, a copy connects only
// once it has loaded, and every way of not getting there leaves the marks where they were. The last
// test runs it against a real relay on a real socket.
//
// Run individually:  node --test tests/encrypted-workspace-flush.test.js

require('ts-node/register/transpile-only');

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const WebSocket = require('ws');
const { flushEncryptedWorkspace, whenStorageLoaded } = require('../src/core/encryptedRelay/encryptedWorkspaceFlush.ts');

const WS = 'AAAAAAAA-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';

/** A fake world: marks, copies, storage and connections that do what each test says. */
function fakeWorld({ marked, open = {}, storage = 'loaded', connection = 'confirm' } = {}) {
	const roomMarks = new Set(marked);
	const workspaceMarks = new Set([WS, OTHER]);
	const log = [];
	const connections = [];
	const deps = {
		roomsWithUnsentEdits: () => [...roomMarks],
		clearRoomMark: (room) => {
			roomMarks.delete(room);
			log.push(`clear ${room}`);
		},
		clearWorkspaceMark: (id) => {
			workspaceMarks.delete(id);
			log.push(`clear workspace ${id}`);
		},
		openCopy: (room) => open[room] ?? null,
		newCopy: (room) => {
			const doc = new Y.Doc();
			let loadedResolve;
			const loaded = new Promise((resolve) => {
				loadedResolve = resolve;
			});
			const outcome = typeof storage === 'function' ? storage(room) : storage;
			if (outcome !== 'never') setImmediate(() => {
				log.push(`loaded ${room}`);
				loadedResolve(outcome);
			});
			doc.on('destroy', () => log.push(`doc destroyed ${room}`));
			return { doc, storage: { loaded, destroy: () => log.push(`storage destroyed ${room}`) } };
		},
		connect: (room, doc) => {
			const behaviour = typeof connection === 'function' ? connection(room) : connection;
			if (behaviour === 'throw') throw new Error('no socket for you');
			log.push(`connect ${room}`);
			const listeners = { confirmed: [], 'connection-close': [] };
			const handle = {
				room,
				doc,
				destroyed: false,
				on: (event, listener) => listeners[event].push(listener),
				destroy: () => {
					handle.destroyed = true;
					log.push(`connection destroyed ${room}`);
				},
			};
			connections.push(handle);
			setImmediate(() => {
				if (behaviour === 'confirm') for (const listener of listeners.confirmed) listener(true);
				if (behaviour === 'refuse') for (const listener of listeners['connection-close']) listener({ code: 1008, reason: 'deleted' });
				if (behaviour === 'drop') for (const listener of listeners['connection-close']) listener({ code: null, reason: '' });
			});
			return handle;
		},
	};
	return { deps, roomMarks, workspaceMarks, log, connections };
}

describe("an encrypted workspace's unsent edits, sent while it isn't open", () => {
	it('owes nothing with no marked rooms: clears its mark and opens nothing', async () => {
		const world = fakeWorld({ marked: [`${OTHER}:note-1`] });
		const result = await flushEncryptedWorkspace(WS, 1000, world.deps);
		assert.deepEqual(result, { rooms: 0, sent: 0 });
		assert.equal(world.workspaceMarks.has(WS), false);
		assert.equal(world.connections.length, 0);
		assert.equal(world.roomMarks.has(`${OTHER}:note-1`), true);
	});

	it('sends only its own marked rooms (whatever the case of the id), connecting each once loaded', async () => {
		const mine = `${WS.toLowerCase()}:note-1`;
		const world = fakeWorld({ marked: [mine, `${WS}:__notes_registry__`, `${OTHER}:note-2`] });
		const result = await flushEncryptedWorkspace(WS, 1000, world.deps);
		assert.deepEqual(result, { rooms: 2, sent: 2 });
		assert.deepEqual([...world.roomMarks], [`${OTHER}:note-2`]);
		assert.equal(world.workspaceMarks.has(WS), false);
		// Loaded before connected, and everything temporary put away after.
		assert.ok(world.log.indexOf(`loaded ${mine}`) < world.log.indexOf(`connect ${mine}`));
		for (const line of [`connection destroyed ${mine}`, `storage destroyed ${mine}`, `doc destroyed ${mine}`]) assert.ok(world.log.includes(line), line);
	});

	it("doesn't connect a copy whose storage can't be read, and keeps its mark", async () => {
		const bad = `${WS}:note-bad`;
		const good = `${WS}:note-good`;
		const world = fakeWorld({ marked: [bad, good], storage: (room) => (room === bad ? 'failed' : 'loaded') });
		const result = await flushEncryptedWorkspace(WS, 1000, world.deps);
		assert.deepEqual(result, { rooms: 2, sent: 1 });
		assert.equal(world.log.includes(`connect ${bad}`), false);
		assert.equal(world.roomMarks.has(bad), true);
		assert.equal(world.roomMarks.has(good), false);
		// Not every room went, so the workspace still owes something.
		assert.equal(world.workspaceMarks.has(WS), true);
		assert.ok(world.log.includes(`storage destroyed ${bad}`));
	});

	it('keeps the mark on a refusal, and stops waiting at once', async () => {
		const room = `${WS}:note-deleted`;
		const world = fakeWorld({ marked: [room], connection: 'refuse' });
		const started = Date.now();
		const result = await flushEncryptedWorkspace(WS, 10_000, world.deps);
		assert.ok(Date.now() - started < 5000);
		assert.deepEqual(result, { rooms: 1, sent: 0 });
		assert.equal(world.roomMarks.has(room), true);
		assert.equal(world.workspaceMarks.has(WS), true);
		assert.equal(world.connections[0].destroyed, true);
	});

	it('keeps the marks when the deadline comes first: a dropped connection, a copy that never loads', async () => {
		const dropped = `${WS}:note-dropped`;
		const slow = `${WS}:note-slow`;
		const world = fakeWorld({
			marked: [dropped, slow],
			connection: 'drop',
			storage: (room) => (room === slow ? 'never' : 'loaded'),
		});
		const result = await flushEncryptedWorkspace(WS, 50, world.deps);
		assert.deepEqual(result, { rooms: 2, sent: 0 });
		assert.equal(world.roomMarks.size, 2);
		assert.equal(world.workspaceMarks.has(WS), true);
		assert.equal(world.connections.find((c) => c.room === dropped).destroyed, true);
		assert.equal(world.log.includes(`connect ${slow}`), false);
	});

	it('uses the copy still open in memory, and leaves one with its own live connection to it', async () => {
		const left = `${WS}:note-left`;
		const reopened = `${WS}:note-reopened`;
		const leftDoc = new Y.Doc();
		let leftLoaded = false;
		const world = fakeWorld({
			marked: [left, reopened],
			open: {
				[left]: { doc: leftDoc, ready: new Promise((resolve) => setImmediate(() => { leftLoaded = true; resolve(); })), connected: false },
				[reopened]: { doc: new Y.Doc(), ready: null, connected: true },
			},
		});
		const result = await flushEncryptedWorkspace(WS, 1000, world.deps);
		assert.deepEqual(result, { rooms: 2, sent: 1 });
		const used = world.connections.find((c) => c.room === left);
		assert.equal(used.doc, leftDoc);
		assert.equal(leftLoaded, true);
		// The open copy belongs to DocumentManager: not destroyed here.
		assert.equal(world.log.includes(`doc destroyed ${left}`), false);
		assert.equal(world.log.includes(`connect ${reopened}`), false);
		assert.equal(world.roomMarks.has(reopened), true);
		assert.equal(world.workspaceMarks.has(WS), true);
	});

	it('carries on past a room that throws, which stays marked', async () => {
		const broken = `${WS}:note-broken`;
		const fine = `${WS}:note-fine`;
		const world = fakeWorld({ marked: [broken, fine], connection: (room) => (room === broken ? 'throw' : 'confirm') });
		const result = await flushEncryptedWorkspace(WS, 1000, world.deps);
		assert.deepEqual(result, { rooms: 2, sent: 1 });
		assert.equal(world.roomMarks.has(broken), true);
		assert.equal(world.roomMarks.has(fine), false);
	});

	it('reads a store as loaded, or failed when it says it cannot be read', async () => {
		const make = () => {
			const listeners = new Map();
			return {
				synced: false,
				on: (event, f) => listeners.set(event, f),
				off: (event) => listeners.delete(event),
				fire: (event) => listeners.get(event)?.(),
				listeners,
			};
		};
		const ok = make();
		const okLoaded = whenStorageLoaded(ok);
		ok.fire('synced');
		assert.equal(await okLoaded, 'loaded');
		assert.equal(ok.listeners.size, 0);
		const bad = make();
		const badLoaded = whenStorageLoaded(bad);
		bad.fire('error');
		assert.equal(await badLoaded, 'failed');
		assert.equal(await whenStorageLoaded({ ...make(), synced: true }), 'loaded');
	});
});

// ── Against a real relay ────────────────────────────────────────────────────

const { createEncryptedRelay } = require('../server/encryptedRelay');
const { resolveNoteRoomAccess } = require('../server/roomAccess');
const { trackConnection } = require('../server/liveConnections');
const { EncryptedRoomConnection } = require('../src/core/encryptedRelay/EncryptedRoomConnection.ts');
const { createMemoryRelaySyncStateStore } = require('../src/core/encryptedRelay/relaySyncStateStore.ts');
const { deriveRoomKey } = require('../src/core/e2ee/workspaceKeys.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { randomBytes } = require('../src/core/crypto/bytes.ts');

function memoryRelayStore() {
	const rooms = new Map();
	return {
		async isDeleted() {
			return false;
		},
		forget() {},
		async readRoom(docName) {
			const room = rooms.get(docName);
			return room ? { lastSeq: room.lastSeq, generation: 0, coversSeq: 0, checkpoint: null } : null;
		},
		async readUpdates(docName, afterSeq) {
			return (rooms.get(docName)?.updates ?? []).filter((entry) => entry.seq > afterSeq).map((entry) => ({ seq: entry.seq, frame: entry.frame }));
		},
		async appendUpdate(docName, workspaceId, entry) {
			let room = rooms.get(docName);
			if (!room) rooms.set(docName, (room = { lastSeq: 0, updates: [] }));
			room.lastSeq += 1;
			room.updates.push({ seq: room.lastSeq, ...entry });
			return room.lastSeq;
		},
		async storeCheckpoint() {
			return null;
		},
	};
}

const closers = [];
after(async () => {
	for (const close of closers) await close();
});

async function waitFor(check, what, timeoutMs = 5000) {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

describe('against a real relay', () => {
	it("sends what a device typed while it wasn't connected, and another device gets it", async () => {
		const workspaceId = randomUUID();
		const room = `${workspaceId}:note-1`;
		const userId = randomUUID();
		const cookie = `session=${userId}`;
		const prisma = {
			workspaceMember: { findFirst: async ({ where }) => (where.userId === userId && where.workspaceId === workspaceId ? { role: 'EDITOR' } : null) },
			noteCollaborator: { findFirst: async () => null },
		};
		const relay = createEncryptedRelay({
			store: memoryRelayStore(),
			getSession: (req) => (String(req.headers.cookie || '') === cookie ? { userId, workspaceId } : null),
			checkSessionEnded: async () => null,
			resolveAccess: (session, raw) => resolveNoteRoomAccess({ prisma, session, raw }),
			isEncryptedWorkspace: async (id) => id === workspaceId,
			isCheckedIn: async () => true,
			trackConnection,
		});
		const server = http.createServer((req, res) => res.end());
		server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		const opened = [];
		closers.push(async () => {
			for (const connection of opened) connection.destroy();
			relay.close();
			await new Promise((resolve) => server.close(resolve));
		});
		const workspaceKey = generateContentKey();
		const phoneKeyId = randomBytes(16);
		const keys = async () => ({ roomKey: await deriveRoomKey(workspaceKey, workspaceId, room), writerKeyId: phoneKeyId, epoch: 0 });
		const connectionFor = (doc, syncState) => {
			const connection = new EncryptedRoomConnection({
				url: `ws://127.0.0.1:${server.address().port}/e2ee/${room}`,
				roomId: room,
				doc,
				resolveKeys: keys,
				syncState,
				connect: true,
				createSocket: (url) => new WebSocket(url, { headers: { cookie } }),
			});
			opened.push(connection);
			return connection;
		};

		// The phone typed this on a bad connection, then left the workspace: it's only in storage.
		const stored = new Y.Doc();
		stored.getText('body').insert(0, 'Pick up the turkey at 9');
		const storedState = Y.encodeStateAsUpdate(stored);
		const phoneSyncState = createMemoryRelaySyncStateStore();
		const marks = new Set([room]);
		let workspaceMarked = true;

		const result = await flushEncryptedWorkspace(workspaceId, 5000, {
			roomsWithUnsentEdits: () => [...marks],
			clearRoomMark: (name) => marks.delete(name),
			clearWorkspaceMark: () => {
				workspaceMarked = false;
			},
			openCopy: () => null,
			newCopy: () => {
				const doc = new Y.Doc();
				Y.applyUpdate(doc, storedState);
				return { doc, storage: { loaded: Promise.resolve('loaded'), destroy() {} } };
			},
			connect: (name, doc) => connectionFor(doc, phoneSyncState),
		});
		assert.deepEqual(result, { rooms: 1, sent: 1 });
		assert.equal(marks.size, 0);
		assert.equal(workspaceMarked, false);

		// The laptop, which has never seen it, opens the note.
		const laptop = connectionFor(new Y.Doc(), createMemoryRelaySyncStateStore());
		await waitFor(() => laptop.doc.getText('body').toString() === 'Pick up the turkey at 9', 'the laptop to get it');
	});
});
