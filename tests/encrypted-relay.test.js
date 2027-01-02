'use strict';

// The encrypted relay end to end (server/encryptedRelay.js, src/core/encryptedRelay/): a real relay
// on a real socket, real providers, real encryption, and an in-memory stand-in for the database (the
// PostgreSQL store is checked separately against a real database). Each test is a situation a note
// actually gets into: two devices typing, a reload, an offline afternoon, cleared storage, a viewer
// who tries to write anyway, a server that tampers with what it stores.
//
// Run individually:  node --test tests/encrypted-relay.test.js

require('ts-node/register/transpile-only');

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const WebSocket = require('ws');
const { Awareness } = require('y-protocols/awareness');
const { createEncryptedRelay, RoomDeletedError } = require('../server/encryptedRelay');
const { MESSAGE, decodeMessage, encodeMessage } = require('../server/encryptedRelayProtocol');
const { resolveNoteRoomAccess } = require('../server/roomAccess');
const { accessChanged, trackConnection } = require('../server/liveConnections');
const { invalidateMembershipCache } = require('../server/workspaceAccess');
const { EncryptedRelayProvider } = require('../src/core/encryptedRelay/EncryptedRelayProvider.ts');
const { RoomCipher } = require('../src/core/crypto/updateCipher.ts');
const { FRAME_KIND } = require('../src/core/crypto/frames.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { randomBytes } = require('../src/core/crypto/bytes.ts');

async function waitFor(check, what, timeoutMs = 5000) {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

/** The relay's storage, in memory, with the same rules as the PostgreSQL store. */
function memoryStore() {
	const rooms = new Map();
	const deleted = new Set();
	return {
		rooms,
		deleted,
		readUpdatesCalls: [],
		async isDeleted(docName) {
			return deleted.has(docName);
		},
		forget() {},
		anchored: [],
		async ensureRoomExists(docName) {
			if (deleted.has(docName)) throw new RoomDeletedError(docName);
			if (!this.anchored.includes(docName)) this.anchored.push(docName);
		},
		async readRoom(docName) {
			const room = rooms.get(docName);
			return room ? { lastSeq: room.lastSeq, generation: room.generation, coversSeq: room.coversSeq, checkpoint: room.checkpoint } : null;
		},
		async readUpdates(docName, afterSeq) {
			this.readUpdatesCalls.push([docName, afterSeq]);
			return (rooms.get(docName)?.updates ?? []).filter((entry) => entry.seq > afterSeq).map((entry) => ({ seq: entry.seq, frame: entry.frame }));
		},
		async appendUpdate(docName, workspaceId, entry) {
			if (deleted.has(docName)) throw new RoomDeletedError(docName);
			let room = rooms.get(docName);
			if (!room) rooms.set(docName, (room = { workspaceId, lastSeq: 0, generation: 0, coversSeq: 0, checkpoint: null, updates: [] }));
			room.lastSeq += 1;
			room.updates.push({ seq: room.lastSeq, ...entry });
			return room.lastSeq;
		},
		async storeCheckpoint(docName, { frame, covers }) {
			const room = rooms.get(docName);
			if (!room || covers <= room.coversSeq || covers > room.lastSeq) return null;
			room.checkpoint = frame;
			room.generation += 1;
			room.coversSeq = covers;
			room.updates = room.updates.filter((entry) => entry.seq > covers);
			return { generation: room.generation, covers };
		},
	};
}

function memorySyncState() {
	const saved = new Map();
	return { saved, load: async (roomId) => saved.get(roomId) ?? null, save: async (roomId, state) => { saved.set(roomId, state); } };
}

const worlds = [];
after(async () => {
	for (const world of worlds) await world.close();
});

/** A server with one encrypted and one ordinary workspace, and people with cookies. */
async function makeWorld() {
	const encryptedWs = randomUUID();
	const plainWs = randomUUID();
	const people = new Map();
	const memberships = [];
	const store = memoryStore();
	// Workspaces Start over locked (server/e2eeStartOver.js): read, never written.
	const lockedWorkspaces = new Set();
	// Members still waiting to be checked in (server/e2eePeople.js): everyone else is.
	const waiting = new Set();
	// pauseAccessChecks(): a membership lookup reads its answer, then waits to hand it over, the way a
	// database query that started before a change answers after it.
	let accessGate = null;
	const prisma = {
		workspaceMember: {
			findFirst: async ({ where }) => {
				const hit = memberships.find((m) => m.userId === where.userId && m.workspaceId === where.workspaceId);
				const answer = hit ? { role: hit.role } : null;
				if (accessGate) {
					accessGate.waiting += 1;
					await accessGate.released;
				}
				return answer;
			},
		},
		noteCollaborator: { findFirst: async () => null },
	};
	const relay = createEncryptedRelay({
		store,
		getSession: (req) => people.get(String(req.headers.cookie || '')) ?? null,
		checkSessionEnded: async () => null,
		resolveAccess: (session, raw) => resolveNoteRoomAccess({ prisma, session, raw }),
		isEncryptedWorkspace: async (workspaceId) => workspaceId === encryptedWs,
		isCheckedIn: async (userId) => !waiting.has(userId),
		isLockedWorkspace: async (workspaceId) => lockedWorkspaces.has(workspaceId),
		trackConnection,
	});
	const server = http.createServer((req, res) => res.end());
	server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const providers = [];
	const world = {
		encryptedWs,
		plainWs,
		lockedWorkspaces,
		waiting,
		store,
		relay,
		port: server.address().port,
		noteKey: generateContentKey(),
		providers,
		room: `${encryptedWs}:note-1`,
		person(role = 'EDITOR', workspaceId = encryptedWs) {
			const userId = randomUUID();
			const cookie = `session=${userId}`;
			people.set(cookie, { userId, workspaceId });
			memberships.push({ userId, workspaceId, role });
			return { userId, cookie };
		},
		/** @returns {() => void} lets the lookups that were held answer. */
		pauseAccessChecks() {
			let release;
			accessGate = { waiting: 0, released: new Promise((resolve) => { release = resolve; }) };
			return () => {
				accessGate = null;
				release();
			};
		},
		accessChecksWaiting: () => (accessGate ? accessGate.waiting : 0),
		setRole(person, role) {
			const membership = memberships.find((m) => m.userId === person.userId);
			if (role) membership.role = role;
			else memberships.splice(memberships.indexOf(membership), 1);
			invalidateMembershipCache(person.userId, membership.workspaceId);
		},
		client(person, options = {}) {
			const room = options.room ?? world.room;
			const noteKey = options.noteKey ?? world.noteKey;
			const provider = new EncryptedRelayProvider({
				url: `ws://127.0.0.1:${world.port}/e2ee/${room}`,
				roomId: room,
				doc: options.doc ?? new Y.Doc(),
				cipher: new RoomCipher(room, (epoch) => (epoch === 0 ? noteKey : null)),
				writerKeyId: options.writerKeyId ?? randomBytes(16),
				epoch: 0,
				syncState: options.syncState ?? memorySyncState(),
				awareness: options.awareness,
				compactAfterUpdates: options.compactAfterUpdates,
				createSocket: (url) => new WebSocket(url, { headers: { cookie: person.cookie } }),
			});
			providers.push(provider);
			return provider;
		},
		/** A hand-driven socket, for playing a misbehaving app. */
		raw(person, room = world.room) {
			const socket = new WebSocket(`ws://127.0.0.1:${world.port}/e2ee/${room}`, { headers: { cookie: person.cookie } });
			socket.binaryType = 'nodebuffer';
			const received = [];
			socket.on('message', (data) => received.push(decodeMessage(data)));
			const closed = new Promise((resolve) => socket.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
			const opened = new Promise((resolve, reject) => {
				socket.on('open', resolve);
				socket.on('error', reject);
			});
			return { socket, received, closed, opened, send: (type, head, body) => socket.send(encodeMessage(type, head, body)) };
		},
		async close() {
			for (const provider of providers) provider.destroy();
			relay.close();
			await new Promise((resolve) => server.close(resolve));
		},
	};
	worlds.push(world);
	return world;
}

const text = (provider) => provider.doc.getText('body').toString();
const type = (provider, value) => provider.doc.getText('body').insert(provider.doc.getText('body').length, value);

describe('encrypted relay', () => {
	it('carries edits between two devices, and stores only what it can\'t read', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const bob = world.person();
		const onPhone = world.client(alice);
		const onLaptop = world.client(bob);
		await waitFor(() => onPhone.synced && onLaptop.synced, 'both synced');

		type(onPhone, 'Buy milk');
		await waitFor(() => text(onLaptop) === 'Buy milk', 'the laptop to see the phone');
		type(onLaptop, ' and eggs');
		await waitFor(() => text(onPhone) === 'Buy milk and eggs', 'the phone to see the laptop');
		await waitFor(() => !onPhone.hasPendingChanges && !onLaptop.hasPendingChanges, 'nothing pending');

		const stored = world.store.rooms.get(world.room).updates;
		assert.ok(stored.length >= 2);
		for (const entry of stored) {
			assert.equal(Buffer.from(entry.frame).includes(Buffer.from('milk')), false);
			assert.equal(Buffer.from(entry.frame).includes(Buffer.from('eggs')), false);
		}
		assert.deepEqual(new Set(stored.map((entry) => entry.authorUserId)), new Set([alice.userId, bob.userId]));
	});

	it('gives a fresh device everything, and a returning one only what it missed', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.client(alice);
		await waitFor(() => writer.synced, 'synced');
		for (const word of ['one ', 'two ', 'three ']) type(writer, word);
		await waitFor(() => !writer.hasPendingChanges, 'stored');

		const fresh = world.client(alice);
		await waitFor(() => fresh.synced && text(fresh) === 'one two three ', 'a fresh device to catch up');

		// The same device later: its document and its saved position survive; it asks only for the tail.
		const syncState = memorySyncState();
		const returning = world.client(alice, { syncState });
		await waitFor(() => returning.synced && text(returning) === 'one two three ', 'first visit');
		const position = syncState.saved.get(world.room).after;
		returning.disconnect();
		await waitFor(() => !returning.synced, 'gone');
		type(writer, 'four');
		await waitFor(() => !writer.hasPendingChanges, 'stored');
		world.store.readUpdatesCalls.length = 0;
		returning.connect();
		await waitFor(() => text(returning) === 'one two three four', 'the returning device to catch up');
		assert.deepEqual(world.store.readUpdatesCalls, [[world.room, position]]);
	});

	it('merges an offline afternoon with what happened meanwhile', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const bob = world.person();
		const phone = world.client(alice);
		const laptop = world.client(bob);
		await waitFor(() => phone.synced && laptop.synced, 'synced');
		phone.doc.getMap('list').set('milk', true);
		await waitFor(() => laptop.doc.getMap('list').get('milk') === true, 'shared start');

		phone.disconnect();
		await waitFor(() => !phone.synced, 'offline');
		phone.doc.getMap('list').set('bread', true);
		laptop.doc.getMap('list').set('eggs', true);
		await waitFor(() => !laptop.hasPendingChanges, 'laptop stored');

		phone.connect();
		const both = (p) => JSON.stringify(p.doc.getMap('list').toJSON(), Object.keys(p.doc.getMap('list').toJSON()).sort());
		await waitFor(() => phone.doc.getMap('list').size === 3 && laptop.doc.getMap('list').size === 3, 'both to converge');
		assert.equal(both(phone), both(laptop));
	});

	it('doesn\'t trust a saved position the document doesn\'t back up (cleared storage)', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.client(alice);
		await waitFor(() => writer.synced, 'synced');
		type(writer, 'keep me');
		await waitFor(() => !writer.hasPendingChanges, 'stored');

		// A position saved, but an empty document: the browser kept one and lost the other.
		const syncState = memorySyncState();
		const first = world.client(alice, { syncState });
		await waitFor(() => first.synced && text(first) === 'keep me', 'first visit');
		first.destroy();
		const emptied = world.client(alice, { syncState });
		await waitFor(() => emptied.synced && text(emptied) === 'keep me', 'everything back');
	});

	it('a viewer reads along but can\'t write, whatever its app sends', async () => {
		const world = await makeWorld();
		const editor = world.client(world.person('EDITOR'));
		const viewerPerson = world.person('VIEWER');
		const viewer = world.client(viewerPerson);
		await waitFor(() => editor.synced && viewer.synced, 'synced');
		assert.equal(viewer.readOnly, true);
		type(editor, 'from the editor');
		await waitFor(() => text(viewer) === 'from the editor', 'the viewer to read along');

		// A doctored app that sends an update anyway is disconnected, and nothing is stored.
		const before = world.store.rooms.get(world.room).lastSeq;
		const cipher = new RoomCipher(world.room, () => world.noteKey);
		for (const [message, kind, head] of [[MESSAGE.UPDATE, FRAME_KIND.UPDATE, { ref: 1 }], [MESSAGE.CHECKPOINT, FRAME_KIND.CHECKPOINT, { ref: 1, covers: before }]]) {
			const raw = world.raw(viewerPerson);
			await raw.opened;
			raw.send(MESSAGE.HELLO, { v: 1, generation: 0, after: 0 });
			await waitFor(() => raw.received.some((m) => m.type === MESSAGE.SYNCED), 'raw synced');
			const doc = new Y.Doc();
			doc.getText('body').insert(0, 'vandalism');
			const frame = await cipher.encrypt({ kind, content: false, epoch: 0, writerKeyId: randomBytes(16), plaintext: Y.encodeStateAsUpdate(doc) });
			raw.send(message, head, frame);
			const { code, reason } = await raw.closed;
			assert.equal(code, 1008);
			assert.equal(reason, 'read-only');
		}
		assert.equal(world.store.rooms.get(world.room).lastSeq, before);
		assert.equal(world.store.rooms.get(world.room).checkpoint, null);
	});

	it('shows who\'s here, encrypted like everything else', async () => {
		const world = await makeWorld();
		const aliceAwareness = new Awareness(new Y.Doc());
		const bobDoc = new Y.Doc();
		const bobAwareness = new Awareness(bobDoc);
		const alice = world.client(world.person(), { awareness: aliceAwareness, doc: aliceAwareness.doc });
		world.client(world.person(), { awareness: bobAwareness, doc: bobDoc });
		await waitFor(() => alice.synced, 'synced');
		aliceAwareness.setLocalStateField('user', { name: 'Alice' });
		await waitFor(() => bobAwareness.getStates().get(aliceAwareness.clientID)?.user?.name === 'Alice', 'Bob to see Alice');
		aliceAwareness.destroy();
		bobAwareness.destroy();
	});

	it('folds a long log into a checkpoint, and a newcomer starts from it', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.client(alice, { compactAfterUpdates: 5 });
		await waitFor(() => writer.synced, 'synced');
		for (let i = 0; i < 8; i++) {
			type(writer, `${i}`);
			await waitFor(() => !writer.hasPendingChanges, `update ${i}`);
		}
		// Checkpoints are offered when a device connects and sees a long log.
		writer.disconnect();
		await waitFor(() => !writer.synced, 'gone');
		writer.connect();
		await waitFor(() => world.store.rooms.get(world.room).generation === 1, 'a checkpoint');
		const room = world.store.rooms.get(world.room);
		assert.equal(room.updates.length, room.lastSeq - room.coversSeq);
		assert.ok(room.coversSeq >= 8);

		const newcomer = world.client(alice);
		await waitFor(() => newcomer.synced && text(newcomer) === '01234567', 'the newcomer, from the checkpoint');
	});

	it('survives a checkpoint nobody can read: no resync loop, and a device with the note replaces it', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.client(alice, { compactAfterUpdates: 3 });
		// A laptop that has the whole note, then goes offline before the checkpoint is made.
		const laptop = world.client(alice);
		await waitFor(() => writer.synced && laptop.synced, 'synced');
		for (let i = 0; i < 4; i++) {
			type(writer, `${i}`);
			await waitFor(() => !writer.hasPendingChanges, `update ${i}`);
		}
		await waitFor(() => text(laptop) === '0123', 'the laptop has it all');
		laptop.disconnect();
		await waitFor(() => !laptop.synced, 'laptop offline');
		writer.disconnect();
		await waitFor(() => !writer.synced, 'gone');
		writer.connect();
		await waitFor(() => world.store.rooms.get(world.room).generation === 1, 'a checkpoint');
		await waitFor(() => writer.synced, 'back');
		writer.disconnect();
		await waitFor(() => !writer.synced, 'gone again');

		// The stored checkpoint gets damaged (a disk error, a meddling server): same epoch, bad bytes.
		const room = world.store.rooms.get(world.room);
		const damaged = Buffer.from(room.checkpoint);
		damaged[damaged.length - 1] ^= 1;
		room.checkpoint = damaged;

		// A device with nothing of its own: it can't read the checkpoint, says so once, and settles,
		// instead of resyncing onto the same checkpoint over and over.
		const fresh = world.client(alice);
		const statuses = [];
		const errors = [];
		fresh.on('status', (status) => statuses.push(status));
		fresh.on('error', (error) => errors.push(error));
		await waitFor(() => fresh.synced, 'the fresh device synced anyway');
		await new Promise((resolve) => setTimeout(resolve, 150));
		assert.equal(fresh.synced, true);
		// Its first connect happened before anything could listen; a loop would show as more.
		assert.equal(statuses.filter((status) => status === 'connecting').length, 0, 'never reconnected');
		assert.equal(statuses.includes('disconnected'), false);
		assert.equal(errors.length, 1);

		// The laptop comes back: it's sent the damaged checkpoint too, but it has the note, so it sends
		// all of it and posts a checkpoint to replace the bad one.
		laptop.connect();
		await waitFor(() => world.store.rooms.get(world.room).generation >= 2, 'a replacement checkpoint');
		const newcomer = world.client(alice);
		await waitFor(() => newcomer.synced && text(newcomer) === '0123', 'a newcomer reads the note again');
	});

	it('skips a frame the server tampered with, without letting it into the note', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const writer = world.client(alice);
		await waitFor(() => writer.synced, 'synced');
		type(writer, 'genuine');
		await waitFor(() => !writer.hasPendingChanges, 'stored');
		type(writer, ' also genuine');
		await waitFor(() => !writer.hasPendingChanges, 'stored');
		const stored = world.store.rooms.get(world.room).updates;
		const evil = Buffer.from(stored[0].frame);
		evil[evil.length - 1] ^= 1;
		stored[0].frame = evil;

		const reader = world.client(alice);
		const errors = [];
		reader.on('error', (error) => errors.push(error));
		await waitFor(() => reader.synced, 'the reader synced');
		assert.equal(errors.length, 1);
		// The tampered first update is skipped, and the second builds on it, so Yjs holds the second
		// back until the first arrives. Nothing forged got in, and nothing half-applied shows.
		assert.equal(text(reader), '');
	});

	// The timeout turns a missing check into a failure: without it the refused socket just stays open and
	// the test waits on its close for ever.
	it('refuses a member still waiting to be checked in, before saying whether the note was deleted', { timeout: 10_000 }, async () => {
		const world = await makeWorld();
		const newcomer = world.person('ADMIN');
		world.waiting.add(newcomer.userId);
		const refused = world.raw(newcomer);
		assert.deepEqual(await refused.closed, { code: 1008, reason: 'not-checked-in' });

		world.store.deleted.add(`${world.encryptedWs}:gone`);
		const deletedRoom = world.raw(newcomer, `${world.encryptedWs}:gone`);
		assert.deepEqual(await deletedRoom.closed, { code: 1008, reason: 'not-checked-in' });
		const member = world.person();
		assert.deepEqual(await world.raw(member, `${world.encryptedWs}:gone`).closed, { code: 1008, reason: 'deleted' }, 'a checked-in member is told');

		// Checked in: the same person gets the room.
		world.waiting.delete(newcomer.userId);
		const reader = world.client(newcomer);
		await waitFor(() => reader.synced, 'synced once checked in');
	});

	it('will not start without being told who is checked in', () => {
		assert.throws(() => createEncryptedRelay({
			store: memoryStore(),
			getSession: () => null,
			checkSessionEnded: async () => null,
			resolveAccess: async () => ({ ok: false }),
			isEncryptedWorkspace: async () => true,
		}), /isCheckedIn/);
	});

	it('refuses ordinary rooms, strangers and broken messages', async () => {
		const world = await makeWorld();
		const plainPerson = world.person('EDITOR', world.plainWs);
		const plain = world.raw(plainPerson, `${world.plainWs}:note-1`);
		assert.deepEqual(await plain.closed, { code: 1008, reason: 'not-encrypted' });

		const stranger = world.raw({ cookie: 'session=nobody' });
		assert.deepEqual(await stranger.closed, { code: 1008, reason: 'unauthorized' });

		const person = world.person();
		const notHello = world.raw(person);
		await notHello.opened;
		notHello.send(MESSAGE.UPDATE, { ref: 1 }, Buffer.alloc(64));
		assert.equal((await notHello.closed).code, 1003);

		const garbage = world.raw(person);
		await garbage.opened;
		garbage.socket.send(Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff]));
		assert.equal((await garbage.closed).code, 1003);

		const wrongKind = world.raw(person);
		await wrongKind.opened;
		wrongKind.send(MESSAGE.HELLO, { v: 1, generation: 0, after: 0 });
		await waitFor(() => wrongKind.received.some((m) => m.type === MESSAGE.SYNCED), 'synced');
		const cipher = new RoomCipher(world.room, () => world.noteKey);
		const awarenessFrame = await cipher.encrypt({ kind: FRAME_KIND.AWARENESS, content: false, epoch: 0, writerKeyId: randomBytes(16), plaintext: Buffer.from('x') });
		wrongKind.send(MESSAGE.UPDATE, { ref: 1 }, awarenessFrame);
		assert.equal((await wrongKind.closed).code, 1003);
	});

	// Start over (server/e2eeStartOver.js): a device that kept the old keys may still read, nothing changes.
	it('opens a workspace Start over locked read-only, for its owner too, and lets it write again once opened', { timeout: 10_000 }, async () => {
		const world = await makeWorld();
		const owner = world.person('OWNER');
		const before = world.client(owner);
		await waitFor(() => before.synced, 'synced');
		type(before, 'written before');
		await waitFor(() => world.store.rooms.get(world.room)?.lastSeq === 1, 'stored');

		// Locked: the open socket is checked again (server.js onLockChanged) and comes back read-only.
		world.lockedWorkspaces.add(world.encryptedWs);
		accessChanged(owner.userId, world.encryptedWs);
		await waitFor(() => before.synced && before.readOnly === true, 'back, read-only');
		assert.equal(text(before), 'written before', 'still readable');

		// A doctored app writing anyway is disconnected, and nothing is stored.
		const raw = world.raw(owner);
		await raw.opened;
		raw.send(MESSAGE.HELLO, { v: 1, generation: 0, after: 0 });
		await waitFor(() => raw.received.some((m) => m.type === MESSAGE.SYNCED), 'raw synced');
		assert.equal(raw.received.find((m) => m.type === MESSAGE.SYNCED).head.readOnly, true);
		const doc = new Y.Doc();
		doc.getText('body').insert(0, 'not while locked');
		const cipher = new RoomCipher(world.room, () => world.noteKey);
		raw.send(MESSAGE.UPDATE, { ref: 1 }, await cipher.encrypt({ kind: FRAME_KIND.UPDATE, content: false, epoch: 0, writerKeyId: randomBytes(16), plaintext: Y.encodeStateAsUpdate(doc) }));
		assert.deepEqual(await raw.closed, { code: 1008, reason: 'read-only' });
		assert.equal(world.store.rooms.get(world.room).lastSeq, 1);
		// A brand-new note in it isn't given a row either: nothing in a locked workspace is made.
		const fresh = world.raw(owner, `${world.encryptedWs}:note-new`);
		await fresh.opened;
		fresh.send(MESSAGE.HELLO, { v: 1, generation: 0, after: 0 });
		await waitFor(() => fresh.received.some((m) => m.type === MESSAGE.SYNCED), 'fresh synced');
		assert.equal(world.store.anchored.includes(`${world.encryptedWs}:note-new`), false);
		fresh.socket.close();

		// The old phrase opened it: checked again, it writes.
		world.lockedWorkspaces.delete(world.encryptedWs);
		accessChanged(owner.userId, world.encryptedWs);
		await waitFor(() => before.synced && before.readOnly === false, 'writable again');
		type(before, ', and after');
		await waitFor(() => world.store.rooms.get(world.room).lastSeq === 2, 'stored again');
	});

	it('closes a removed member\'s socket, and keeps them out when it reconnects', async () => {
		const world = await makeWorld();
		const bob = world.person();
		const provider = world.client(bob);
		const denied = new Promise((resolve) => provider.on('denied', resolve));
		await waitFor(() => provider.synced, 'synced');
		world.setRole(bob, null);
		accessChanged(bob.userId, world.encryptedWs);
		assert.equal(await denied, 'forbidden');
		assert.equal(provider.status, 'disconnected');
	});

	// A time limit: if the socket were left open on the old answer, nothing would ever close it.
	it('closes a socket still being let in when the person is removed meanwhile, and keeps them out after', { timeout: 10_000 }, async () => {
		const world = await makeWorld();
		const bob = world.person();
		const release = world.pauseAccessChecks();
		const socket = world.raw(bob);
		await socket.opened;
		// The check has read "Bob is a member", and is about to say so.
		await waitFor(() => world.accessChecksWaiting() > 0, 'the access check to be under way');
		world.setRole(bob, null);
		accessChanged(bob.userId, world.encryptedWs);
		release();
		assert.equal((await socket.closed).code, 4000, 'closed to be checked again, not left open on the old answer');
		assert.equal(world.store.anchored.length, 0, 'and the room it was let into was never touched');

		// The late answer wasn't cached either, so the reconnect is checked against the removal.
		const again = world.raw(bob);
		assert.deepEqual(await again.closed, { code: 1008, reason: 'forbidden' });
	});

	it("gives a note its row as soon as someone who can write opens it, and a viewer doesn't", async () => {
		// Sharing and collaborators look a note up by that row; a brand-new note used to have none until
		// its first edit was stored, and its own owner got 403 from the collaborator list meanwhile.
		const world = await makeWorld();
		const viewer = world.client(world.person('VIEWER'));
		await waitFor(() => viewer.synced, 'the viewer synced');
		assert.deepEqual(world.store.anchored, []);
		const editor = world.client(world.person('EDITOR'));
		await waitFor(() => editor.synced, 'the editor synced');
		assert.deepEqual(world.store.anchored, [world.room]);
	});

	it('keeps a deleted note deleted: open copies are closed, and nothing can write it back', async () => {
		const world = await makeWorld();
		const alice = world.person();
		const phone = world.client(alice);
		const denied = new Promise((resolve) => phone.on('denied', resolve));
		await waitFor(() => phone.synced, 'synced');
		type(phone, 'Old shopping list');
		await waitFor(() => !phone.hasPendingChanges, 'sent');

		// What DELETE /api/notes/:id/document does for an encrypted note: tombstone and rows in one
		// transaction, then tell the relay.
		world.store.deleted.add(world.room);
		world.store.rooms.delete(world.room);
		world.relay.roomDeleted(world.room);
		assert.equal(await denied, 'deleted');

		// A copy that was offline when it happened, connecting later with edits of its own.
		const laptop = world.client(alice, { doc: new Y.Doc() });
		const laptopDenied = new Promise((resolve) => laptop.on('denied', resolve));
		type(laptop, 'typed offline');
		assert.equal(await laptopDenied, 'deleted');

		// An app that skips the rules: its write is refused and stores nothing.
		const raw = world.raw(alice);
		assert.equal((await raw.closed).code, 1008);
		assert.equal(world.store.rooms.has(world.room), false);
	});
});
