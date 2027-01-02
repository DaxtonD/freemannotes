'use strict';

// The adapter that lets DocumentManager drive an encrypted room like any other
// (src/core/encryptedRelay/EncryptedRoomConnection.ts), against a real relay on a real socket. What's
// checked is the surface DocumentManager relies on: the y-websocket-shaped flags and events, keys that
// arrive late, a room with no key here, a refusal, and the `confirmed` signal that replaces asking the
// server whether it got an edit.
//
// Run individually:  node --test tests/encrypted-room-connection.test.js

require('ts-node/register/transpile-only');

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const WebSocket = require('ws');
const { createEncryptedRelay } = require('../server/encryptedRelay');
const { resolveNoteRoomAccess } = require('../server/roomAccess');
const { trackConnection } = require('../server/liveConnections');
const { EncryptedRoomConnection } = require('../src/core/encryptedRelay/EncryptedRoomConnection.ts');
const { createMemoryRelaySyncStateStore } = require('../src/core/encryptedRelay/relaySyncStateStore.ts');
const { deriveRoomKey } = require('../src/core/e2ee/workspaceKeys.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { randomBytes } = require('../src/core/crypto/bytes.ts');

async function waitFor(check, what, timeoutMs = 5000) {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

function memoryStore() {
	const rooms = new Map();
	const deleted = new Set();
	return {
		rooms,
		deleted,
		async isDeleted(docName) {
			return deleted.has(docName);
		},
		forget() {},
		async readRoom(docName) {
			const room = rooms.get(docName);
			return room ? { lastSeq: room.lastSeq, generation: room.generation, coversSeq: room.coversSeq, checkpoint: room.checkpoint } : null;
		},
		async readUpdates(docName, afterSeq) {
			return (rooms.get(docName)?.updates ?? []).filter((entry) => entry.seq > afterSeq).map((entry) => ({ seq: entry.seq, frame: entry.frame }));
		},
		async appendUpdate(docName, workspaceId, entry) {
			let room = rooms.get(docName);
			if (!room) rooms.set(docName, (room = { workspaceId, lastSeq: 0, generation: 0, coversSeq: 0, checkpoint: null, updates: [] }));
			room.lastSeq += 1;
			room.updates.push({ seq: room.lastSeq, ...entry });
			return room.lastSeq;
		},
		async storeCheckpoint() {
			return null;
		},
	};
}

const worlds = [];
after(async () => {
	for (const world of worlds) await world.close();
});

async function makeWorld() {
	const workspaceId = randomUUID();
	const people = new Map();
	const memberships = [];
	const prisma = {
		workspaceMember: {
			findFirst: async ({ where }) => {
				const hit = memberships.find((m) => m.userId === where.userId && m.workspaceId === where.workspaceId);
				return hit ? { role: hit.role } : null;
			},
		},
		noteCollaborator: { findFirst: async () => null },
	};
	const relay = createEncryptedRelay({
		store: memoryStore(),
		getSession: (req) => people.get(String(req.headers.cookie || '')) ?? null,
		checkSessionEnded: async () => null,
		resolveAccess: (session, raw) => resolveNoteRoomAccess({ prisma, session, raw }),
		isEncryptedWorkspace: async (id) => id === workspaceId,
		isCheckedIn: async () => true,
		trackConnection,
	});
	const server = http.createServer((req, res) => res.end());
	server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const connections = [];
	const workspaceKey = generateContentKey();
	const room = `${workspaceId}:note-1`;
	const world = {
		workspaceId,
		room,
		person(member = true) {
			const userId = randomUUID();
			const cookie = `session=${userId}`;
			people.set(cookie, { userId, workspaceId });
			if (member) memberships.push({ userId, workspaceId, role: 'EDITOR' });
			return { userId, cookie };
		},
		connection(person, options = {}) {
			const connection = new EncryptedRoomConnection({
				url: `ws://127.0.0.1:${server.address().port}/e2ee/${room}`,
				roomId: room,
				doc: options.doc ?? new Y.Doc(),
				resolveKeys:
					options.resolveKeys ??
					(async () => ({ roomKey: await deriveRoomKey(workspaceKey, workspaceId, room), writerKeyId: randomBytes(16), epoch: 0 })),
				syncState: createMemoryRelaySyncStateStore(),
				connect: options.connect ?? true,
				createSocket: (url) => new WebSocket(url, { headers: { cookie: person.cookie } }),
			});
			connections.push(connection);
			return connection;
		},
		async close() {
			for (const connection of connections) connection.destroy();
			relay.close();
			await new Promise((resolve) => server.close(resolve));
		},
	};
	worlds.push(world);
	return world;
}

const text = (connection) => connection.doc.getText('body').toString();
const type = (connection, value) => connection.doc.getText('body').insert(connection.doc.getText('body').length, value);

describe('an encrypted room, as DocumentManager sees it', () => {
	it('carries edits, with the flags and events y-websocket would give', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const phone = world.connection(alice);
		const laptop = world.connection(alice);
		const statuses = [];
		const syncs = [];
		phone.on('status', (event) => statuses.push(event.status));
		phone.on('sync', (isSynced) => syncs.push(isSynced));
		assert.equal(phone.ws, null);
		assert.equal(phone.shouldConnect, true);

		await waitFor(() => phone.synced && laptop.synced, 'both synced');
		assert.equal(phone.wsconnected, true);
		assert.equal(phone.wsconnecting, false);
		assert.ok(statuses.includes('connecting'));
		assert.equal(statuses[statuses.length - 1], 'connected');
		assert.deepEqual(syncs, [true]);

		type(phone, 'Turkey in by 11');
		await waitFor(() => text(laptop) === 'Turkey in by 11', 'the laptop to see it');
	});

	it("says when the server holds everything this device has, which replaces asking it", async () => {
		const world = await makeWorld();
		const alice = world.person();
		const phone = world.connection(alice);
		let confirmed = 0;
		phone.on('confirmed', () => {
			confirmed += 1;
		});
		await waitFor(() => phone.synced, 'synced');
		await waitFor(() => confirmed >= 1, 'confirmed on sync with nothing owed');
		const before = confirmed;
		type(phone, 'Gran stuffing');
		assert.equal(phone.hasPendingChanges, true);
		await waitFor(() => confirmed > before, 'confirmed once acknowledged');
		assert.equal(phone.hasPendingChanges, false);
	});

	it('waits to be asked before connecting, and disconnects and comes back', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.connection(alice);
		await waitFor(() => writer.synced, 'writer synced');
		type(writer, 'Batteries');
		await waitFor(() => !writer.hasPendingChanges, 'sent');

		const late = world.connection(alice, { connect: false });
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(late.wsconnected, false);
		assert.equal(late.shouldConnect, false);
		assert.equal(text(late), '');
		late.connect();
		await waitFor(() => text(late) === 'Batteries', 'caught up once asked');

		late.disconnect();
		await waitFor(() => !late.wsconnected, 'disconnected');
		assert.equal(late.shouldConnect, false);
		type(writer, ' for the smoke alarm');
		late.connect();
		await waitFor(() => text(late) === 'Batteries for the smoke alarm', 'caught up after coming back');
	});

	it('never connects without a key here, and never reports that as a refusal', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const closes = [];
		const doc = new Y.Doc();
		doc.getText('body').insert(0, 'kept as it is');
		const connection = world.connection(alice, { doc, resolveKeys: async () => null });
		connection.on('connection-close', (event) => closes.push(event.code));
		await new Promise((resolve) => setTimeout(resolve, 100));
		assert.equal(connection.wsconnected, false);
		assert.equal(connection.wsconnecting, false);
		assert.equal(closes.includes(1008), false);
		assert.equal(doc.getText('body').toString(), 'kept as it is');
	});

	it('passes a refusal on as 1008, the way y-websocket does', async () => {
		const world = await makeWorld();
		const stranger = world.person(false);
		const closes = [];
		const connection = world.connection(stranger, { connect: false });
		connection.on('connection-close', (event) => closes.push(event));
		connection.connect();
		await waitFor(() => closes.some((event) => event.code === 1008), 'refused');
		assert.equal(connection.synced, false);
	});

	it('makes nothing once destroyed, even if the keys arrive afterwards', async () => {
		const world = await makeWorld();
		const alice = world.person();
		let release;
		const keysLater = new Promise((resolve) => {
			release = resolve;
		});
		const connection = world.connection(alice, { resolveKeys: () => keysLater });
		assert.equal(connection.wsconnecting, true);
		connection.destroy();
		release({ roomKey: generateContentKey(), writerKeyId: randomBytes(16), epoch: 0 });
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.equal(connection.wsconnected, false);
		assert.equal(connection.synced, false);
	});
});
