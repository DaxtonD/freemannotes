'use strict';

// The trash auto-delete (server/trashCleanup.js). It used to clean one workspace, the persistence
// adapter's legacy default, so nobody's real workspace was ever cleaned, and it read a stored 0
// ("never") as 30 days. These pin down what it does now: every workspace, each owner's setting,
// "never" meaning never, a note open on someone's screen judged by that copy, the note list edited,
// and the tombstone recorded before anything goes.
//
// Run individually:  node --test tests/trash-cleanup.test.js

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const { docs: liveDocs } = require('y-websocket/bin/utils');
const { createTrashCleanup, readDeleteAfterDays } = require('../server/trashCleanup');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 26, 21, 0, 0);

function noteState({ trashedDaysAgo = null } = {}) {
	const doc = new Y.Doc();
	const metadata = doc.getMap('metadata');
	metadata.set('type', 'text');
	if (trashedDaysAgo !== null) {
		metadata.set('trashed', true);
		metadata.set('trashedAt', new Date(NOW - trashedDaysAgo * DAY).toISOString());
	}
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function registryState(noteIds) {
	const doc = new Y.Doc();
	const list = doc.getArray('notesList');
	for (const id of noteIds) {
		const entry = new Y.Map();
		entry.set('id', id);
		list.push([entry]);
	}
	doc.getArray('noteOrder').push(noteIds);
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function registryIds(state) {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, new Uint8Array(state));
	return { list: doc.getArray('notesList').toArray().map((item) => item.get('id')), order: doc.getArray('noteOrder').toArray() };
}

/**
 * workspaces: [{ id?, systemKind?, deleteAfterDays? (undefined = no preference), notes: { [noteId]: trashedDaysAgo | null } }]
 */
function makeWorld(workspaces) {
	const rows = new Map();
	const owners = new Map();
	const prefs = new Map();
	const log = [];
	const list = workspaces.map((ws) => {
		const id = ws.id ?? randomUUID();
		const owner = randomUUID();
		owners.set(id, owner);
		if (ws.deleteAfterDays !== undefined) prefs.set(owner, ws.deleteAfterDays);
		const noteIds = Object.keys(ws.notes ?? {});
		for (const noteId of noteIds) {
			rows.set(`${id}:${noteId}`, { id: randomUUID(), docId: `${id}:${noteId}`, workspaceId: id, state: noteState({ trashedDaysAgo: ws.notes[noteId] }) });
		}
		rows.set(`${id}:__notes_registry__`, { id: randomUUID(), docId: `${id}:__notes_registry__`, workspaceId: id, state: registryState(noteIds) });
		return { id, systemKind: ws.systemKind ?? null, failing: ws.failing === true };
	});
	const prisma = {
		rows,
		log,
		workspace: {
			findMany: async () => list.map(({ id, systemKind }) => ({ id, systemKind })),
			findUnique: async ({ where }) => {
				if (list.find((ws) => ws.id === where.id)?.failing) throw new Error('database hiccup');
				return owners.has(where.id) ? { ownerUserId: owners.get(where.id) } : null;
			},
		},
		userPreference: { findUnique: async ({ where }) => (prefs.has(where.userId) ? { deleteAfterDays: prefs.get(where.userId) } : null) },
		document: {
			findMany: async ({ where }) => [...rows.values()].filter((row) => row.workspaceId === where.workspaceId),
			findUnique: async ({ where }) => rows.get(where.docId) ?? null,
			deleteMany: async ({ where }) => {
				log.push('delete');
				let count = 0;
				for (const [docId, row] of rows) {
					if (where.id.in.includes(row.id)) {
						rows.delete(docId);
						count += 1;
					}
				}
				return { count };
			},
			update: async ({ where, data }) => {
				for (const row of rows.values()) if (row.id === where.id) Object.assign(row, data);
			},
		},
		noteCollaborator: { updateMany: async () => ({ count: 0 }) },
		shareAccessToken: { deleteMany: async () => ({ count: 0 }) },
		shareToken: { deleteMany: async () => ({ count: 0 }) },
		async $transaction(run) {
			return run(prisma);
		},
	};
	return { prisma, workspaces: list };
}

function cleanup(prisma, extra = {}) {
	const tombstones = [];
	const job = createTrashCleanup({
		prisma,
		now: () => NOW,
		onNoteDocumentDeleted: (docId) => {
			tombstones.push(docId);
			prisma.log.push(`tombstone ${docId}`);
		},
		...extra,
	});
	return { job, tombstones };
}

afterEach(() => liveDocs.clear());

describe('the trash auto-delete', () => {
	it('cleans every workspace, Personal included, and leaves Shared With Me alone', async () => {
		const { prisma, workspaces } = makeWorld([
			{ notes: { old: 40, recent: 5, live: null } },
			// Personal has no systemKind; only its name says what it is.
			{ notes: { old: 40 } },
			{ systemKind: 'SHARED_WITH_ME', notes: { old: 40 } },
		]);
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 2);
		} finally {
			job.stop();
		}
		const [first, personal, shared] = workspaces;
		assert.equal(prisma.rows.has(`${first.id}:old`), false);
		assert.equal(prisma.rows.has(`${first.id}:recent`), true);
		assert.equal(prisma.rows.has(`${first.id}:live`), true);
		assert.equal(prisma.rows.has(`${personal.id}:old`), false);
		assert.equal(prisma.rows.has(`${shared.id}:old`), true);
		// The note list no longer names what was deleted.
		assert.deepEqual(registryIds(prisma.rows.get(`${first.id}:__notes_registry__`).state), { list: ['recent', 'live'], order: ['recent', 'live'] });
		assert.deepEqual(registryIds(prisma.rows.get(`${personal.id}:__notes_registry__`).state), { list: [], order: [] });
	});

	it("follows each owner's setting, and \"never\" (stored as 0) means never", async () => {
		const { prisma, workspaces } = makeWorld([
			{ deleteAfterDays: 0, notes: { ancient: 4000 } },
			{ deleteAfterDays: 7, notes: { a: 8, b: 6 } },
			{ notes: { a: 31, b: 29 } },
		]);
		const [never, week, unset] = workspaces;
		assert.equal(await readDeleteAfterDays(prisma, never.id), 0);
		assert.equal(await readDeleteAfterDays(prisma, unset.id), 30);
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 2);
		} finally {
			job.stop();
		}
		assert.equal(prisma.rows.has(`${never.id}:ancient`), true);
		assert.equal(prisma.rows.has(`${week.id}:a`), false);
		assert.equal(prisma.rows.has(`${week.id}:b`), true);
		assert.equal(prisma.rows.has(`${unset.id}:a`), false);
		assert.equal(prisma.rows.has(`${unset.id}:b`), true);
	});

	it('tombstones before it deletes, so an open room cannot write the note back', async () => {
		const { prisma, workspaces } = makeWorld([{ notes: { old: 40 } }]);
		const { job, tombstones } = cleanup(prisma);
		try {
			await job.runNow();
		} finally {
			job.stop();
		}
		assert.deepEqual(tombstones, [`${workspaces[0].id}:old`]);
		assert.ok(prisma.log.indexOf(`tombstone ${workspaces[0].id}:old`) < prisma.log.indexOf('delete'));
	});

	it('judges a note open on someone\'s screen by that copy, and edits the open note list too', async () => {
		const { prisma, workspaces } = makeWorld([{ notes: { restored: 40, gone: 40 } }]);
		const ws = workspaces[0].id;
		// Restored a moment ago, not saved yet: the stored state still says trashed.
		const restored = new Y.Doc();
		Y.applyUpdate(restored, new Uint8Array(noteState({ trashedDaysAgo: 40 })));
		restored.getMap('metadata').set('trashed', false);
		liveDocs.set(`${ws}:restored`, restored);
		const openList = new Y.Doc();
		Y.applyUpdate(openList, new Uint8Array(prisma.rows.get(`${ws}:__notes_registry__`).state));
		liveDocs.set(`${ws}:__notes_registry__`, openList);

		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 1);
		} finally {
			job.stop();
		}
		assert.equal(prisma.rows.has(`${ws}:restored`), true);
		assert.equal(prisma.rows.has(`${ws}:gone`), false);
		assert.deepEqual(openList.getArray('noteOrder').toArray(), ['restored']);
	});

	it('carries on past a workspace it could not read', async () => {
		const { prisma, workspaces } = makeWorld([{ failing: true, notes: { old: 40 } }, { notes: { old: 40 } }]);
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 1);
		} finally {
			job.stop();
		}
		assert.equal(prisma.rows.has(`${workspaces[0].id}:old`), true);
		assert.equal(prisma.rows.has(`${workspaces[1].id}:old`), false);
	});
});
