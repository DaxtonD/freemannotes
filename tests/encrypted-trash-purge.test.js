'use strict';

// The auto-delete for encrypted workspaces (server/trashCleanup.js purgeExpiredEncryptedTrash, plan
// decision 45d). It goes by the server's own trash stamps, follows each workspace owner's retention
// ("never" included, which is stored as 0), tombstones each note as it deletes it, and closes its
// open copies.
//
// Run individually:  node --test tests/encrypted-trash-purge.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { purgeExpiredEncryptedTrash, readDeleteAfterDays } = require('../server/trashCleanup');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 26, 20, 0, 0);

function makePrisma({ workspaces, failDocs = [] }) {
	// workspaces: [{ id, ownerUserId, deleteAfterDays (undefined = no preference), trash: [[docId, daysAgo]] }]
	const trash = [];
	const documents = new Set();
	const prefs = new Map();
	const owners = new Map();
	for (const ws of workspaces) {
		owners.set(ws.id, ws.ownerUserId);
		if (ws.deleteAfterDays !== undefined) prefs.set(ws.ownerUserId, ws.deleteAfterDays);
		for (const [docId, daysAgo] of ws.trash) {
			trash.push({ docId, workspaceId: ws.id, trashedAt: new Date(NOW - daysAgo * DAY) });
			documents.add(docId);
		}
	}
	const tombstones = new Map();
	const prisma = {
		trash,
		documents,
		tombstones,
		workspace: { findUnique: async ({ where }) => (owners.has(where.id) ? { ownerUserId: owners.get(where.id) } : null) },
		userPreference: { findUnique: async ({ where }) => (prefs.has(where.userId) ? { deleteAfterDays: prefs.get(where.userId) } : null) },
		encryptedNoteTrash: {
			findMany: async ({ where, distinct }) => {
				if (distinct) return [...new Set(trash.map((row) => row.workspaceId))].map((workspaceId) => ({ workspaceId }));
				return trash.filter((row) => row.workspaceId === where.workspaceId && row.trashedAt < where.trashedAt.lt).map((row) => ({ docId: row.docId }));
			},
		},
		deletedEncryptedRoom: { upsert: async ({ create }) => tombstones.set(create.docId, create) },
		shareAccessToken: { deleteMany: async () => ({ count: 0 }) },
		document: {
			deleteMany: async ({ where }) => {
				if (failDocs.includes(where.docId)) throw new Error('database hiccup');
				documents.delete(where.docId);
				for (let index = trash.length - 1; index >= 0; index -= 1) if (trash[index].docId === where.docId) trash.splice(index, 1);
				return { count: 1 };
			},
		},
		async $transaction(run) {
			// A failure inside leaves nothing behind, as a real transaction would.
			const tombstonesBefore = new Map(tombstones);
			try {
				return await run(prisma);
			} catch (error) {
				tombstones.clear();
				for (const [key, value] of tombstonesBefore) tombstones.set(key, value);
				throw error;
			}
		},
	};
	return prisma;
}

describe('the auto-delete for encrypted workspaces', () => {
	it("deletes what's been in the trash past the owner's retention, and nothing newer", async () => {
		const ws = randomUUID();
		const prisma = makePrisma({ workspaces: [{ id: ws, ownerUserId: randomUUID(), deleteAfterDays: 30, trash: [[`${ws}:old`, 31], [`${ws}:recent`, 10]] }] });
		const closed = [];
		assert.equal(await purgeExpiredEncryptedTrash({ prisma, now: NOW, onEncryptedRoomDeleted: (docId) => closed.push(docId) }), 1);
		assert.deepEqual([...prisma.documents], [`${ws}:recent`]);
		assert.deepEqual(prisma.tombstones.get(`${ws}:old`), { docId: `${ws}:old`, workspaceId: ws });
		assert.deepEqual(closed, [`${ws}:old`]);
	});

	it('follows each owner: their own number, the default with none set, and never for "never"', async () => {
		const short = randomUUID();
		const unset = randomUUID();
		const never = randomUUID();
		const prisma = makePrisma({
			workspaces: [
				{ id: short, ownerUserId: randomUUID(), deleteAfterDays: 7, trash: [[`${short}:a`, 8], [`${short}:b`, 6]] },
				{ id: unset, ownerUserId: randomUUID(), trash: [[`${unset}:a`, 31], [`${unset}:b`, 29]] },
				{ id: never, ownerUserId: randomUUID(), deleteAfterDays: 0, trash: [[`${never}:a`, 400]] },
			],
		});
		assert.equal(await purgeExpiredEncryptedTrash({ prisma, now: NOW }), 2);
		assert.deepEqual([...prisma.documents].sort(), [`${never}:a`, `${short}:b`, `${unset}:b`].sort());
	});

	it('reads "never" as never: it is stored as 0', async () => {
		const owner = randomUUID();
		const ws = randomUUID();
		const prisma = makePrisma({ workspaces: [{ id: ws, ownerUserId: owner, deleteAfterDays: 0, trash: [] }] });
		assert.equal(await readDeleteAfterDays(prisma, ws), 0);
		const none = makePrisma({ workspaces: [{ id: ws, ownerUserId: owner, trash: [] }] });
		assert.equal(await readDeleteAfterDays(none, ws), 30);
	});

	it('carries on past a note it could not delete, and leaves that one whole', async () => {
		const ws = randomUUID();
		const prisma = makePrisma({
			workspaces: [{ id: ws, ownerUserId: randomUUID(), deleteAfterDays: 30, trash: [[`${ws}:stuck`, 40], [`${ws}:fine`, 40]] }],
			failDocs: [`${ws}:stuck`],
		});
		const closed = [];
		assert.equal(await purgeExpiredEncryptedTrash({ prisma, now: NOW, onEncryptedRoomDeleted: (docId) => closed.push(docId) }), 1);
		assert.ok(prisma.documents.has(`${ws}:stuck`));
		assert.equal(prisma.tombstones.has(`${ws}:stuck`), false, 'no tombstone without the delete');
		assert.deepEqual(closed, [`${ws}:fine`]);
	});

	it('does nothing on a database without the table', async () => {
		assert.equal(await purgeExpiredEncryptedTrash({ prisma: {}, now: NOW }), 0);
	});
});
