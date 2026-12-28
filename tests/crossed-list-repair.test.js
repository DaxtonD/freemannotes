'use strict';

// Repairing note lists that took each other's entries (server/crossedListRepair.js).
//
// Rebuilds the incident: a copy of one workspace's list synced into another's room, both ways, so
// each list holds the other's entries as the same Yjs items, every one pointing at a room that is
// empty in the list it doesn't belong to. The repair must leave each list with exactly its own
// notes, delete only the empty rooms, and leave alone anything it can't decide.
//
// Run individually:  node --test tests/crossed-list-repair.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const {
	findCrossedEntries,
	listEntries,
	planCrossedListRepair,
	removeEntries,
	repairCrossedLists,
	roomsToMeasure,
} = require('../server/crossedListRepair');

const PERSONAL = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const SHARED = '7f2a9c14-3d55-4e2b-8c6e-5a9d0e7b3c02';

function listWith(ids) {
	const doc = new Y.Doc();
	doc.transact(() => {
		for (const id of ids) {
			const entry = new Y.Map();
			entry.set('id', id);
			entry.set('title', `title of ${id}`);
			doc.getArray('notesList').insert(0, [entry]);
			doc.getArray('noteOrder').insert(0, [id]);
		}
	});
	return doc;
}

/** Both rooms after the device's copy carried each list into the other. */
function crossedPair() {
	const personal = listWith(['p1', 'p2', 'p3']);
	const shared = listWith(['s1', 's2']);
	const personalAfter = new Y.Doc();
	Y.applyUpdate(personalAfter, Y.encodeStateAsUpdate(personal));
	Y.applyUpdate(personalAfter, Y.encodeStateAsUpdate(shared));
	const sharedAfter = new Y.Doc();
	Y.applyUpdate(sharedAfter, Y.encodeStateAsUpdate(shared));
	Y.applyUpdate(sharedAfter, Y.encodeStateAsUpdate(personal));
	return { personalAfter, sharedAfter };
}

const state = (doc) => Buffer.from(Y.encodeStateAsUpdate(doc));
const orderOf = (doc) => doc.getArray('noteOrder').toArray().slice().sort();
const listIdsOf = (doc) => doc.getArray('notesList').toArray().map((entry) => entry.get('id')).sort();

/** Real notes: content where they belong, a 2-byte empty room where the mix-up made one. */
function sizesForIncident() {
	const sizes = new Map();
	for (const id of ['p1', 'p2', 'p3']) {
		sizes.set(`${PERSONAL}:${id}`, 900);
		sizes.set(`${SHARED}:${id}`, 2);
	}
	for (const id of ['s1', 's2']) {
		sizes.set(`${SHARED}:${id}`, 800);
		sizes.set(`${PERSONAL}:${id}`, 2);
	}
	return sizes;
}

describe('finding entries held by two lists', () => {
	it('reads a list\'s entries from both arrays', () => {
		const entries = listEntries(state(listWith(['a', 'b'])));
		assert.deepEqual(entries.filter((e) => e.array === 'noteOrder').map((e) => e.noteId).sort(), ['a', 'b']);
		assert.deepEqual(entries.filter((e) => e.array === 'notesList').map((e) => e.noteId).sort(), ['a', 'b']);
	});

	it('finds the crossed entries, in both directions', () => {
		const { personalAfter, sharedAfter } = crossedPair();
		const crossed = findCrossedEntries([
			{ workspaceId: PERSONAL, state: state(personalAfter) },
			{ workspaceId: SHARED, state: state(sharedAfter) },
		]);
		// 5 notes, each with one noteOrder and one notesList entry, all held by both lists.
		assert.equal(crossed.size, 10);
		for (const { workspaces } of crossed.values()) assert.deepEqual(workspaces, [PERSONAL, SHARED].sort());
		assert.equal(roomsToMeasure(crossed).length, 10, 'each note, in each workspace');
	});

	it('skips a list it cannot read instead of giving up on all of them', () => {
		const { personalAfter, sharedAfter } = crossedPair();
		const crossed = findCrossedEntries([
			{ workspaceId: PERSONAL, state: state(personalAfter) },
			{ workspaceId: 'cccccccc-0000-4000-8000-000000000003', state: Buffer.from([255, 255, 255, 255]) },
			{ workspaceId: SHARED, state: state(sharedAfter) },
		]);
		assert.equal(crossed.size, 10);
	});

	it('does not count a note moved between workspaces: same note id, but a new entry', () => {
		const personal = listWith(['p1']);
		const shared = listWith(['p1']);
		assert.equal(findCrossedEntries([
			{ workspaceId: PERSONAL, state: state(personal) },
			{ workspaceId: SHARED, state: state(shared) },
		]).size, 0);
	});
});

describe('deciding where each entry belongs', () => {
	it('keeps each entry where its note has content, and takes it out of the other list', () => {
		const { personalAfter, sharedAfter } = crossedPair();
		const crossed = findCrossedEntries([
			{ workspaceId: PERSONAL, state: state(personalAfter) },
			{ workspaceId: SHARED, state: state(sharedAfter) },
		]);
		const { removals, undecided } = planCrossedListRepair(crossed, sizesForIncident());
		assert.deepEqual(undecided, []);
		const fromShared = removals.find((r) => r.workspaceId === SHARED);
		const fromPersonal = removals.find((r) => r.workspaceId === PERSONAL);
		assert.deepEqual(fromShared.noteIds, ['p1', 'p2', 'p3']);
		assert.deepEqual(fromShared.livesIn, { [PERSONAL]: 3 });
		assert.equal(fromShared.emptyRooms, 3);
		assert.deepEqual(fromPersonal.noteIds, ['s1', 's2']);
		assert.deepEqual(fromPersonal.livesIn, { [SHARED]: 2 });
	});

	it('leaves alone a note with content in both workspaces, or in neither', () => {
		const { personalAfter, sharedAfter } = crossedPair();
		const crossed = findCrossedEntries([
			{ workspaceId: PERSONAL, state: state(personalAfter) },
			{ workspaceId: SHARED, state: state(sharedAfter) },
		]);
		const sizes = sizesForIncident();
		sizes.set(`${SHARED}:p1`, 500); // content in both
		sizes.delete(`${PERSONAL}:s1`);
		sizes.set(`${SHARED}:s1`, 2); // content in neither
		const { removals, undecided } = planCrossedListRepair(crossed, sizes);
		assert.deepEqual([...new Set(undecided.map((u) => u.noteId))].sort(), ['p1', 's1']);
		for (const removal of removals) {
			assert.ok(!removal.noteIds.includes('p1') && !removal.noteIds.includes('s1'));
		}
	});
});

describe('taking entries out', () => {
	it('removes exactly the given entries from both arrays, and is safe to run again', () => {
		const { sharedAfter } = crossedPair();
		const personalEntryIds = listEntries(state(sharedAfter))
			.filter((e) => e.noteId.startsWith('p'))
			.map((e) => e.entryId);
		assert.equal(removeEntries(sharedAfter, new Set(personalEntryIds)), 6);
		assert.deepEqual(orderOf(sharedAfter), ['s1', 's2']);
		assert.deepEqual(listIdsOf(sharedAfter), ['s1', 's2']);
		assert.equal(removeEntries(sharedAfter, new Set(personalEntryIds)), 0, 'nothing left to remove');
	});
});

describe('the repair, end to end', () => {
	function world() {
		const { personalAfter, sharedAfter } = crossedPair();
		const docs = new Map([
			[`${PERSONAL}:__notes_registry__`, state(personalAfter)],
			[`${SHARED}:__notes_registry__`, state(sharedAfter)],
			[`${PERSONAL}:__labels_registry__`, Buffer.from([0, 0])],
		]);
		const sizes = sizesForIncident();
		for (const [room, bytes] of sizes) docs.set(room, Buffer.alloc(bytes));
		const deleted = [];
		const prisma = {
			document: {
				findMany: async ({ where }) => [...docs.entries()]
					.filter(([docId]) => docId.endsWith(where.docId.endsWith))
					.map(([docId, s]) => ({ docId, state: s })),
				findUnique: async ({ where }) => (docs.has(where.docId) ? { state: docs.get(where.docId) } : null),
			},
			$queryRaw: async (_strings, docIds) => docIds.filter((id) => docs.has(id)).map((docId) => ({ docId, bytes: docs.get(docId).length })),
			$executeRaw: async (_strings, docIds) => {
				let count = 0;
				for (const id of docIds) {
					if (docs.has(id) && docs.get(id).length <= 2) {
						docs.delete(id);
						deleted.push(id);
						count += 1;
					}
				}
				return count;
			},
		};
		const writer = {
			changes: [],
			changeRoom: async (docId, workspaceId, change) => {
				writer.changes.push([docId, workspaceId]);
				const doc = new Y.Doc();
				Y.applyUpdate(doc, new Uint8Array(docs.get(docId)));
				const result = change(doc);
				docs.set(docId, state(doc));
				return result;
			},
		};
		const docOf = (room) => {
			const doc = new Y.Doc();
			Y.applyUpdate(doc, new Uint8Array(docs.get(room)));
			return doc;
		};
		return { docs, deleted, prisma, writer, docOf };
	}

	it('a dry run reports and writes nothing', async () => {
		const w = world();
		const before = new Map(w.docs);
		const result = await repairCrossedLists({ prisma: w.prisma, writer: w.writer, apply: false });
		assert.equal(result.removals.length, 2);
		assert.equal(w.writer.changes.length, 0);
		assert.deepEqual([...w.docs.keys()].sort(), [...before.keys()].sort());
	});

	it('leaves each list with exactly its own notes, and deletes only the empty rooms', async () => {
		const w = world();
		const logs = [];
		const result = await repairCrossedLists({ prisma: w.prisma, writer: w.writer, apply: true, log: (l) => logs.push(l) });
		assert.equal(result.entriesRemoved, 10);
		assert.equal(result.roomsDeleted, 5);
		assert.deepEqual(orderOf(w.docOf(`${PERSONAL}:__notes_registry__`)), ['p1', 'p2', 'p3']);
		assert.deepEqual(listIdsOf(w.docOf(`${PERSONAL}:__notes_registry__`)), ['p1', 'p2', 'p3']);
		assert.deepEqual(orderOf(w.docOf(`${SHARED}:__notes_registry__`)), ['s1', 's2']);
		assert.deepEqual(listIdsOf(w.docOf(`${SHARED}:__notes_registry__`)), ['s1', 's2']);
		assert.deepEqual(w.deleted.sort(), [`${SHARED}:p1`, `${SHARED}:p2`, `${SHARED}:p3`, `${PERSONAL}:s1`, `${PERSONAL}:s2`].sort());
		for (const id of ['p1', 'p2', 'p3']) assert.ok(w.docs.has(`${PERSONAL}:${id}`), 'the real notes stay');
		assert.equal(logs.length, 2);
	});

	it('finds nothing to do the second time', async () => {
		const w = world();
		await repairCrossedLists({ prisma: w.prisma, writer: w.writer, apply: true });
		const again = await repairCrossedLists({ prisma: w.prisma, writer: w.writer, apply: true });
		assert.deepEqual(again, { removals: [], undecided: [], entriesRemoved: 0, roomsDeleted: 0 });
	});

	it('the removals reach a device that still has the crossed copy, as deletions', async () => {
		const w = world();
		// A device holding the server's crossed copy from before the repair.
		const device = new Y.Doc();
		Y.applyUpdate(device, new Uint8Array(w.docs.get(`${SHARED}:__notes_registry__`)));
		await repairCrossedLists({ prisma: w.prisma, writer: w.writer, apply: true });
		const server = w.docOf(`${SHARED}:__notes_registry__`);
		Y.applyUpdate(device, Y.encodeStateAsUpdate(server, Y.encodeStateVector(device)));
		assert.deepEqual(orderOf(device), ['s1', 's2']);
		// And the device has nothing new to send back: the server's list check has nothing to refuse.
		assert.equal(Y.parseUpdateMeta(Y.encodeStateAsUpdate(device, Y.encodeStateVector(server))).from.size, 0);
	});
});
