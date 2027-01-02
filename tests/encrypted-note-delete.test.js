'use strict';

// Deleting a note in an encrypted workspace (DELETE /api/notes/:id/document, plan decision 45a). The
// relay would rebuild a deleted room on the next write from any copy still open, so the delete writes
// a tombstone in the same transaction and then tells the relay to close those copies. Ordinary notes
// keep the old path (rows deleted, the persistence adapter's tombstone).
//
// Run individually:  node --test tests/encrypted-note-delete.test.js

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const encrypted = require('../server/encryptedWorkspaces');
const { createApiRouter } = require('../server/apiRouter');
const { invalidateMembershipCache } = require('../server/workspaceAccess');

const USER = randomUUID();
const WS_ENCRYPTED = randomUUID();
const WS_PLAIN = randomUUID();

function makePrisma({ role = 'EDITOR', rows = [], checkedIn = true } = {}) {
	const documents = new Map(rows.map((docId) => [docId, { id: randomUUID(), docId, workspaceId: docId.split(':')[0] }]));
	const tombstones = new Map();
	const log = [];
	const prisma = {
		documents,
		tombstones,
		log,
		workspace: {
			findUnique: async ({ where }) => (where.id === WS_ENCRYPTED || where.id === WS_PLAIN ? { encrypted: where.id === WS_ENCRYPTED } : null),
			findFirst: async ({ where }) => ({ id: where.id, deletedAt: null }),
		},
		workspaceMember: {
			findFirst: async ({ where }) => (where.userId === USER ? { role } : null),
		},
		// Holding a copy of the workspace key is being checked in (server/e2eePeople.js).
		e2eeWorkspaceKey: { findFirst: async ({ where }) => (checkedIn && where.userId === USER ? { id: 'key' } : null) },
		document: {
			findUnique: async ({ where }) => documents.get(where.docId) ?? null,
			delete: async ({ where }) => {
				log.push('document.delete');
				for (const [docId, row] of documents) if (row.id === where.id) documents.delete(docId);
			},
		},
		shareAccessToken: {
			deleteMany: async () => {
				log.push('shareAccessToken.deleteMany');
				return { count: 0 };
			},
		},
		deletedEncryptedRoom: {
			upsert: async ({ where, create }) => {
				log.push('tombstone');
				if (!tombstones.has(where.docId)) tombstones.set(where.docId, create);
			},
		},
		async $transaction(run) {
			log.push('begin');
			const result = await run(prisma);
			log.push('commit');
			return result;
		},
	};
	return prisma;
}

function request(handle, { method = 'DELETE', url, workspaceId = WS_ENCRYPTED }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from([]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin: 'http://localhost' }, auth: { userId: USER, workspaceId } });
		const res = {
			headersSent: false,
			statusCode: 200,
			setHeader() {},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(data) {
				resolve({ status: this.statusCode, body: data ? JSON.parse(String(data)) : null });
			},
		};
		if (!handle(req, res)) reject(new Error(`no route for ${method} ${url}`));
	});
}

beforeEach(() => {
	encrypted.forgetEncryptedWorkspaces();
	// Memberships are cached; each test sets its own role.
	invalidateMembershipCache(USER, WS_ENCRYPTED);
	invalidateMembershipCache(USER, WS_PLAIN);
});

describe('deleting an encrypted note', () => {
	it('tombstones it with the delete, in one transaction, then closes its open copies', async () => {
		const room = `${WS_ENCRYPTED}:note-1`;
		const prisma = makePrisma({ rows: [room] });
		const closed = [];
		const handle = createApiRouter({ prisma, adapter: {}, onEncryptedRoomDeleted: (docName) => closed.push(docName) });
		const answer = await request(handle, { url: '/api/notes/note-1/document' });
		assert.equal(answer.status, 200);
		assert.deepEqual(answer.body, { deleted: true });
		assert.deepEqual(prisma.log, ['begin', 'tombstone', 'shareAccessToken.deleteMany', 'document.delete', 'commit']);
		assert.deepEqual(prisma.tombstones.get(room), { docId: room, workspaceId: WS_ENCRYPTED });
		assert.equal(prisma.documents.has(room), false);
		assert.deepEqual(closed, [room]);
	});

	it('is refused to an editor still waiting to be checked in, and nothing is touched', async () => {
		const room = `${WS_ENCRYPTED}:note-1`;
		const prisma = makePrisma({ role: 'ADMIN', rows: [room], checkedIn: false });
		const closed = [];
		const handle = createApiRouter({ prisma, adapter: {}, onEncryptedRoomDeleted: (docName) => closed.push(docName) });
		const answer = await request(handle, { url: '/api/notes/note-1/document' });
		assert.equal(answer.status, 403);
		assert.equal(answer.body.code, 'E2EE_NOT_CHECKED_IN');
		assert.deepEqual(prisma.log, []);
		assert.equal(prisma.documents.has(room), true);
		assert.deepEqual(closed, []);
	});

	it('tombstones a note that never reached the server, so a copy elsewhere can\'t create it', async () => {
		const prisma = makePrisma();
		const closed = [];
		const handle = createApiRouter({ prisma, adapter: {}, onEncryptedRoomDeleted: (docName) => closed.push(docName) });
		const answer = await request(handle, { url: '/api/notes/never-sent/document' });
		assert.equal(answer.status, 200);
		assert.deepEqual(answer.body, { deleted: false, alreadyAbsent: true });
		assert.ok(prisma.tombstones.has(`${WS_ENCRYPTED}:never-sent`));
		assert.deepEqual(closed, [`${WS_ENCRYPTED}:never-sent`]);
	});

	it('is still refused to a viewer, and never touches a registry', async () => {
		const viewer = makePrisma({ role: 'VIEWER', rows: [`${WS_ENCRYPTED}:note-1`] });
		const handle = createApiRouter({ prisma: viewer, adapter: {} });
		assert.equal((await request(handle, { url: '/api/notes/note-1/document' })).status, 403);
		assert.deepEqual(viewer.log, []);

		invalidateMembershipCache(USER, WS_ENCRYPTED);
		const editor = makePrisma();
		const registry = await request(createApiRouter({ prisma: editor, adapter: {} }), { url: '/api/notes/__notes_registry__/document' });
		assert.equal(registry.status, 400);
		assert.deepEqual(editor.log, []);
	});

	it('leaves ordinary notes on the old path, without a tombstone', async () => {
		const room = `${WS_PLAIN}:note-1`;
		const prisma = makePrisma({ rows: [room] });
		const closed = [];
		const handle = createApiRouter({ prisma, adapter: {}, onEncryptedRoomDeleted: (docName) => closed.push(docName) });
		const answer = await request(handle, { url: '/api/notes/note-1/document', workspaceId: WS_PLAIN });
		assert.equal(answer.status, 200);
		assert.equal(prisma.tombstones.size, 0);
		assert.deepEqual(closed, []);
		assert.equal(prisma.documents.has(room), false);
	});
});
