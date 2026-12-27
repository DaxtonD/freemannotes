'use strict';

// The server's own record of when a note went into the trash and who put it there
// (server/noteTrashRecords.js). The trash auto-delete goes by it, so what matters is that only a
// person's connection can start the clock, that the clock is the server's, and that loading a note
// that was already in the trash isn't mistaken for somebody trashing it now.
//
// Run individually:  node --test tests/note-trash-records.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { createNoteTrashRecorder } = require('../server/noteTrashRecords');

const WS = '11111111-1111-4111-8111-111111111111';
const ROOM = `${WS}:note-1`;
const NOW = Date.UTC(2026, 11, 26, 21, 0, 0);

function makeWorld({ now = () => NOW } = {}) {
	const rows = new Map();
	const writes = [];
	const prisma = {
		noteTrash: {
			upsert: async ({ where, create, update }) => {
				// A little latency, so writes really are in flight together.
				await new Promise((resolve) => setImmediate(resolve));
				writes.push(`upsert ${where.docId}`);
				rows.set(where.docId, rows.has(where.docId) ? { ...rows.get(where.docId), ...update } : { ...create });
			},
			deleteMany: async ({ where }) => {
				writes.push(`delete ${where.docId}`);
				rows.delete(where.docId);
				return { count: 1 };
			},
		},
	};
	// Sockets are objects; the map says who each signed in as.
	const alice = { socket: 'alice' };
	const bob = { socket: 'bob' };
	const users = new Map([
		[alice, 'alice-id'],
		[bob, 'bob-id'],
	]);
	const recorder = createNoteTrashRecorder({
		prisma,
		connectionUserId: (origin) => (origin && typeof origin === 'object' ? users.get(origin) || null : null),
		now,
	});
	return { prisma, rows, writes, recorder, alice, bob };
}

function setTrashed(doc, value, origin, trashedAt = null) {
	doc.transact(() => {
		const metadata = doc.getMap('metadata');
		metadata.set('trashed', value);
		if (trashedAt) metadata.set('trashedAt', trashedAt);
	}, origin);
}

describe("the server's record of a note going into the trash", () => {
	it("records a trash from a person's connection, with the server's time and their id, not the note's date", async () => {
		const { rows, recorder, alice } = makeWorld();
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		setTrashed(doc, true, alice, '1970-01-01T00:00:00.000Z');
		await recorder.settled();
		assert.deepEqual(rows.get(ROOM), { docId: ROOM, workspaceId: WS, trashedAt: new Date(NOW), trashedByUserId: 'alice-id' });
	});

	it('records nothing when a note that was already in the trash loads from storage', async () => {
		const { rows, writes, recorder } = makeWorld();
		const saved = new Y.Doc();
		setTrashed(saved, true, null, '2020-01-01T00:00:00.000Z');
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		// What bindState does: apply the stored state with no origin. It reads as an "add" of
		// trashed:true, exactly like a live trash would.
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(saved));
		await recorder.settled();
		assert.equal(rows.size, 0);
		assert.deepEqual(writes, []);
	});

	it("leaves a trash that isn't from a person's connection to the scheduler", async () => {
		const { rows, recorder } = makeWorld();
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		setTrashed(doc, true, 'import');
		await recorder.settled();
		assert.equal(rows.size, 0);
	});

	it('removes the record on a restore, whoever did it', async () => {
		const { rows, recorder, alice } = makeWorld();
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		setTrashed(doc, true, alice);
		await recorder.settled();
		assert.equal(rows.has(ROOM), true);
		setTrashed(doc, false, null);
		await recorder.settled();
		assert.equal(rows.has(ROOM), false);
	});

	it('starts the clock again, with the new person, when a restored note is trashed again', async () => {
		let clock = NOW;
		const { rows, recorder, alice, bob } = makeWorld({ now: () => clock });
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		setTrashed(doc, true, alice);
		clock += 1000;
		setTrashed(doc, false, alice);
		clock += 1000;
		setTrashed(doc, true, bob);
		await recorder.settled();
		assert.deepEqual(rows.get(ROOM), { docId: ROOM, workspaceId: WS, trashedAt: new Date(NOW + 2000), trashedByUserId: 'bob-id' });
	});

	it("doesn't reset the clock when trashed is written again over trashed", async () => {
		let clock = NOW;
		const { rows, writes, recorder, alice, bob } = makeWorld({ now: () => clock });
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		setTrashed(doc, true, alice);
		await recorder.settled();
		clock += 10 * 24 * 60 * 60 * 1000;
		setTrashed(doc, true, bob);
		await recorder.settled();
		assert.equal(writes.length, 1);
		assert.deepEqual(rows.get(ROOM).trashedAt, new Date(NOW));
		assert.equal(rows.get(ROOM).trashedByUserId, 'alice-id');
	});

	it('keeps the writes for one note in order, so a quick trash-then-restore leaves no record', async () => {
		const { rows, writes, recorder, alice } = makeWorld();
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		// The upsert is slower than the delete; in order, the delete still lands last.
		setTrashed(doc, true, alice);
		setTrashed(doc, false, alice);
		await recorder.settled();
		assert.deepEqual(writes, [`upsert ${ROOM}`, `delete ${ROOM}`]);
		assert.equal(rows.has(ROOM), false);
	});

	it('folds a burst of flips into the latest state: at most the write in flight and one after it', async () => {
		let clock = NOW;
		const { rows, writes, recorder, alice } = makeWorld({ now: () => clock });
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		for (let flip = 0; flip < 200; flip += 1) {
			clock += 1;
			setTrashed(doc, flip % 2 === 0, alice);
		}
		// 200 flips ending restored, then one last trash.
		clock += 1;
		setTrashed(doc, true, alice);
		await recorder.settled();
		assert.deepEqual(writes, [`upsert ${ROOM}`, `upsert ${ROOM}`]);
		assert.deepEqual(rows.get(ROOM).trashedAt, new Date(clock));
	});

	it('ignores other metadata, registries, and a second watch of the same doc', async () => {
		const { writes, recorder, alice } = makeWorld();
		const doc = new Y.Doc();
		recorder.watch(doc, ROOM);
		recorder.watch(doc, ROOM);
		doc.transact(() => doc.getMap('metadata').set('title', 'hello'), alice);
		const registry = new Y.Doc();
		recorder.watch(registry, `${WS}:__notes_registry__`);
		setTrashed(registry, true, alice);
		setTrashed(doc, true, alice);
		await recorder.settled();
		assert.deepEqual(writes, [`upsert ${ROOM}`]);
	});
});
