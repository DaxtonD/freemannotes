'use strict';

// The trash auto-delete (server/trashCleanup.js). It used to clean one workspace, the persistence
// adapter's legacy default, so nobody's real workspace was ever cleaned, and it read a stored 0
// ("never") as 30 days. These pin down what it does now: every workspace, each owner's setting,
// "never" meaning never, a note open on someone's screen judged by that copy, the note list edited,
// and the tombstone recorded before anything goes. And when a note went into the trash comes from
// the server's own record (note_trash), never the date inside the note, and only a trash by a
// member who can edit counts.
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
 * workspaces: [{ id?, systemKind?, deleteAfterDays? (undefined = no preference), notes: { [noteId]: spec } }]
 *
 * A note's spec is null (not in the trash), a number (in the trash that many days, by the server's
 * record and the note's own date alike, trashed by the owner), or
 * { days, docDays?, by?, record? }:
 *   days     the server's record: trashed that many days ago
 *   docDays  the date written inside the note, if different (a device can write anything there)
 *   by       who the record says trashed it: owner (default), editor, viewer, disabled (an editor
 *            whose account is disabled), removed (no longer a member), collaborator (the note was
 *            shared with them on its own), unknown (null: already in the trash when first seen)
 *   record   false: in the trash with no record at all
 */
function makeWorld(workspaces) {
	const rows = new Map();
	const owners = new Map();
	const prefs = new Map();
	const records = new Map();
	const members = [];
	const people = new Map();
	const log = [];
	const hooks = { afterRecordsRead: null };
	const list = workspaces.map((ws) => {
		const id = ws.id ?? randomUUID();
		const who = {
			owner: randomUUID(),
			editor: randomUUID(),
			viewer: randomUUID(),
			disabled: randomUUID(),
			removed: randomUUID(),
			collaborator: randomUUID(),
			unknown: null,
		};
		people.set(id, who);
		owners.set(id, who.owner);
		members.push(
			{ workspaceId: id, userId: who.owner, role: 'OWNER', user: { disabled: false } },
			{ workspaceId: id, userId: who.editor, role: 'EDITOR', user: { disabled: false } },
			{ workspaceId: id, userId: who.viewer, role: 'VIEWER', user: { disabled: false } },
			{ workspaceId: id, userId: who.disabled, role: 'EDITOR', user: { disabled: true } }
		);
		if (ws.deleteAfterDays !== undefined) prefs.set(owner(id), ws.deleteAfterDays);
		const noteIds = Object.keys(ws.notes ?? {});
		for (const noteId of noteIds) {
			const raw = ws.notes[noteId];
			const spec = raw === null || typeof raw === 'number' ? { days: raw } : raw;
			const docId = `${id}:${noteId}`;
			const docDays = spec.docDays !== undefined ? spec.docDays : spec.days;
			rows.set(docId, { id: randomUUID(), docId, workspaceId: id, state: noteState({ trashedDaysAgo: docDays }) });
			if (spec.days !== null && spec.record !== false) {
				records.set(docId, { docId, workspaceId: id, trashedAt: new Date(NOW - spec.days * DAY), trashedByUserId: who[spec.by ?? 'owner'] });
			}
		}
		rows.set(`${id}:__notes_registry__`, { id: randomUUID(), docId: `${id}:__notes_registry__`, workspaceId: id, state: registryState(noteIds) });
		return { id, systemKind: ws.systemKind ?? null, failing: ws.failing === true };
	});
	function owner(id) {
		return owners.get(id);
	}
	const sameTime = (a, b) => new Date(a).getTime() === new Date(b).getTime();
	const prisma = {
		rows,
		records,
		people,
		hooks,
		log,
		noteTrash: {
			findMany: async ({ where }) => {
				const found = [...records.values()].filter((record) => record.workspaceId === where.workspaceId).map((record) => ({ ...record }));
				if (hooks.afterRecordsRead) await hooks.afterRecordsRead();
				return found;
			},
			createMany: async ({ data, skipDuplicates }) => {
				let count = 0;
				for (const record of data) {
					if (records.has(record.docId)) {
						if (!skipDuplicates) throw new Error('duplicate');
						continue;
					}
					records.set(record.docId, { ...record });
					count += 1;
				}
				return { count };
			},
			deleteMany: async ({ where }) => {
				let count = 0;
				for (const [docId, record] of records) {
					const hit = where.OR
						? where.OR.some((match) => match.docId === docId && sameTime(match.trashedAt, record.trashedAt))
						: where.docId.in.includes(docId);
					if (hit) {
						records.delete(docId);
						count += 1;
					}
				}
				return { count };
			},
		},
		workspaceMember: {
			findMany: async ({ where }) =>
				members.filter((member) => member.workspaceId === where.workspaceId && where.userId.in.includes(member.userId)).map((member) => ({ ...member })),
		},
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

	it("goes by the server's record of when, never the date written inside the note", async () => {
		const { prisma, workspaces } = makeWorld([
			{
				notes: {
					// A device with its clock wrong wrote 1970 into the note; the server saw it trashed 5 days ago.
					backdated: { days: 5, docDays: 20000 },
					// The note says today; the server saw it trashed 40 days ago.
					honest: { days: 40, docDays: 0 },
				},
			},
		]);
		const ws = workspaces[0].id;
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 1);
		} finally {
			job.stop();
		}
		assert.equal(prisma.rows.has(`${ws}:backdated`), true);
		assert.equal(prisma.rows.has(`${ws}:honest`), false);
		// Its record goes with it; the other's stays.
		assert.equal(prisma.records.has(`${ws}:honest`), false);
		assert.equal(prisma.records.has(`${ws}:backdated`), true);
	});

	it('only acts on a trash by a member who can edit: not a collaborator, a viewer, a disabled or removed member', async () => {
		const { prisma, workspaces } = makeWorld([
			{
				notes: {
					byOwner: { days: 400, by: 'owner' },
					byEditor: { days: 400, by: 'editor' },
					byCollaborator: { days: 400, by: 'collaborator' },
					byViewer: { days: 400, by: 'viewer' },
					byDisabled: { days: 400, by: 'disabled' },
					byRemoved: { days: 400, by: 'removed' },
				},
			},
		]);
		const ws = workspaces[0].id;
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 2);
		} finally {
			job.stop();
		}
		assert.equal(prisma.rows.has(`${ws}:byOwner`), false);
		assert.equal(prisma.rows.has(`${ws}:byEditor`), false);
		for (const kept of ['byCollaborator', 'byViewer', 'byDisabled', 'byRemoved']) {
			assert.equal(prisma.rows.has(`${ws}:${kept}`), true, kept);
			// Still in the trash, still on record: it waits for someone to restore it or empty the trash.
			assert.equal(prisma.records.has(`${ws}:${kept}`), true, kept);
		}
	});

	it('stamps a note found in the trash with no record, and gives it its full retention from then', async () => {
		const { prisma, workspaces } = makeWorld([{ notes: { old: { days: 400, record: false }, seen: { days: 400, by: 'unknown' } } }]);
		const ws = workspaces[0].id;
		let clock = NOW;
		const tombstones = [];
		const job = createTrashCleanup({ prisma, now: () => clock, onNoteDocumentDeleted: (docId) => tombstones.push(docId) });
		try {
			// First sight: the note's own date says 400 days, but nothing is deleted on a device's date.
			// The one already stamped (nobody behind it) is due, though.
			assert.equal(await job.runNow(), 1);
			assert.equal(prisma.rows.has(`${ws}:old`), true);
			assert.equal(prisma.rows.has(`${ws}:seen`), false);
			assert.deepEqual(prisma.records.get(`${ws}:old`), { docId: `${ws}:old`, workspaceId: ws, trashedAt: new Date(NOW), trashedByUserId: null });
			// 29 days on, still waiting; 30 days on, gone.
			clock = NOW + 29 * DAY;
			assert.equal(await job.runNow(), 0);
			clock = NOW + 30 * DAY;
			assert.equal(await job.runNow(), 1);
			assert.equal(prisma.rows.has(`${ws}:old`), false);
		} finally {
			job.stop();
		}
	});

	it('sweeps the record of a note no longer in the trash, but keeps one rewritten while it ran', async () => {
		const { prisma, workspaces } = makeWorld([{ notes: { restored: { days: 40, docDays: null }, retrashed: { days: 40, docDays: null } } }]);
		const ws = workspaces[0].id;
		// While the cleanup runs, someone trashes `retrashed` again (its copy as read says restored):
		// the recorder rewrites its record with a new time after the cleanup has read the old one.
		prisma.hooks.afterRecordsRead = async () => {
			prisma.hooks.afterRecordsRead = null;
			const record = prisma.records.get(`${ws}:retrashed`);
			prisma.records.set(`${ws}:retrashed`, { ...record, trashedAt: new Date(NOW), trashedByUserId: prisma.people.get(ws).collaborator });
		};
		const { job } = cleanup(prisma);
		try {
			assert.equal(await job.runNow(), 0);
		} finally {
			job.stop();
		}
		assert.equal(prisma.records.has(`${ws}:restored`), false);
		assert.equal(prisma.records.has(`${ws}:retrashed`), true);
		assert.equal(prisma.records.get(`${ws}:retrashed`).trashedByUserId, prisma.people.get(ws).collaborator);
	});
});
