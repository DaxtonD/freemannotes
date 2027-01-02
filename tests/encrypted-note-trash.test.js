'use strict';

// An encrypted note's trash time, stamped by the server (server/encryptedNoteFacts.js and
// POST /api/e2ee/trash; plan decisions 15 and 45b). The server can't read "trashed" out of the note,
// so the device says so, and the server keeps the time from its own clock. What matters: no device
// can choose the time, trashing again never pushes the auto-delete further off, only people who can
// write the note can do it, and a deleted note stays deleted.
//
// Run individually:  node --test tests/encrypted-note-trash.test.js

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const encrypted = require('../server/encryptedWorkspaces');
const { invalidateMembershipCache } = require('../server/workspaceAccess');
const { setEncryptedNoteTrashed } = require('../server/encryptedNoteFacts');
const { createE2eeRouter } = require('../server/e2eeRouter');

const USER = randomUUID();
const WS_ENCRYPTED = randomUUID();
const WS_PLAIN = randomUUID();
const session = { userId: USER, workspaceId: WS_ENCRYPTED };

function makePrisma({ role = 'EDITOR', tombstones = [], checkedIn = true } = {}) {
	const documents = new Map();
	const trash = new Map();
	const prisma = {
		documents,
		trash,
		workspace: {
			findUnique: async ({ where }) => (where.id === WS_ENCRYPTED || where.id === WS_PLAIN ? { encrypted: where.id === WS_ENCRYPTED } : null),
		},
		workspaceMember: {
			findFirst: async ({ where }) => (where.userId === USER && (where.workspaceId === WS_ENCRYPTED || where.workspaceId === WS_PLAIN) && role ? { role } : null),
		},
		noteCollaborator: { findFirst: async () => null },
		// Holding a copy of the workspace key is being checked in (server/e2eePeople.js).
		e2eeWorkspaceKey: { findFirst: async ({ where }) => (checkedIn && where.userId === USER ? { id: 'key' } : null) },
		deletedEncryptedRoom: {
			findUnique: async ({ where }) => (tombstones.includes(where.docId) ? { docId: where.docId } : null),
		},
		document: {
			upsert: async ({ where, create }) => {
				if (!documents.has(where.docId)) documents.set(where.docId, create);
			},
		},
		encryptedNoteTrash: {
			upsert: async ({ where, create }) => {
				if (!trash.has(where.docId)) trash.set(where.docId, { ...create, trashedAt: new Date() });
				return { trashedAt: trash.get(where.docId).trashedAt };
			},
			deleteMany: async ({ where }) => {
				trash.delete(where.docId);
				return { count: 1 };
			},
		},
		async $transaction(run) {
			return run(prisma);
		},
	};
	return prisma;
}

beforeEach(() => {
	encrypted.forgetEncryptedWorkspaces();
	invalidateMembershipCache(USER, WS_ENCRYPTED);
	invalidateMembershipCache(USER, WS_PLAIN);
});

describe("an encrypted note's trash time", () => {
	it("is the server's own clock, and the first time sticks", async () => {
		const prisma = makePrisma();
		const room = `${WS_ENCRYPTED}:note-1`;
		const before = Date.now();
		const first = await setEncryptedNoteTrashed({ prisma, session, room, trashed: true });
		assert.equal(first.status, 200);
		assert.equal(first.body.trashed, true);
		const stamped = Date.parse(first.body.trashedAt);
		assert.ok(stamped >= before && stamped <= Date.now());
		// The note may never have reached the relay: it gets its empty anchor row.
		assert.deepEqual(prisma.documents.get(room).state, Buffer.alloc(0));

		await new Promise((resolve) => setTimeout(resolve, 5));
		const again = await setEncryptedNoteTrashed({ prisma, session, room, trashed: true });
		assert.equal(again.body.trashedAt, first.body.trashedAt, 'trashing again never pushes the auto-delete further off');

		const restored = await setEncryptedNoteTrashed({ prisma, session, room, trashed: false });
		assert.deepEqual(restored.body, { trashed: false, trashedAt: null });
		assert.equal(prisma.trash.has(room), false);
	});

	it('takes only a yes or no from the device, never a time', async () => {
		const prisma = makePrisma();
		const room = `${WS_ENCRYPTED}:note-1`;
		for (const trashed of ['yes', 1, null, undefined, '2020-01-01T00:00:00Z']) {
			assert.equal((await setEncryptedNoteTrashed({ prisma, session, room, trashed })).status, 400, String(trashed));
		}
		assert.equal(prisma.trash.size, 0);
	});

	it('is only for people who can write the note, and only for notes', async () => {
		const viewer = makePrisma({ role: 'VIEWER' });
		assert.equal((await setEncryptedNoteTrashed({ prisma: viewer, session, room: `${WS_ENCRYPTED}:note-1`, trashed: true })).status, 403);

		invalidateMembershipCache(USER, WS_ENCRYPTED);
		const stranger = makePrisma({ role: null });
		assert.equal((await setEncryptedNoteTrashed({ prisma: stranger, session, room: `${WS_ENCRYPTED}:note-1`, trashed: true })).status, 403);
		// A room in a workspace they aren't in proves nothing either.
		invalidateMembershipCache(USER, WS_ENCRYPTED);
		const editor = makePrisma();
		assert.equal((await setEncryptedNoteTrashed({ prisma: editor, session, room: `${randomUUID()}:note-1`, trashed: true })).status, 403);

		for (const room of [`${WS_ENCRYPTED}:__notes_registry__`, `${WS_ENCRYPTED}:__labels_registry__`, '', 'x'.repeat(201)]) {
			assert.ok([400, 403].includes((await setEncryptedNoteTrashed({ prisma: editor, session, room, trashed: true })).status), room);
		}
		assert.equal(editor.trash.size, 0);
		assert.equal((await setEncryptedNoteTrashed({ prisma: editor, session: null, room: `${WS_ENCRYPTED}:a`, trashed: true })).status, 401);
	});

	it('is refused, either way, to a member still waiting to be checked in (plan decision 66)', async () => {
		const room = `${WS_ENCRYPTED}:note-1`;
		const waiting = makePrisma({ role: 'ADMIN', checkedIn: false });
		for (const trashed of [true, false]) {
			const answer = await setEncryptedNoteTrashed({ prisma: waiting, session, room, trashed });
			assert.equal(answer.status, 403, `trashed: ${trashed}`);
			assert.equal(answer.body.code, 'E2EE_NOT_CHECKED_IN');
		}
		assert.equal(waiting.trash.size, 0);
		assert.equal(waiting.documents.size, 0);
	});

	it('is refused for an ordinary workspace (its notes say it themselves) and for a deleted note', async () => {
		const prisma = makePrisma({ tombstones: [`${WS_ENCRYPTED}:gone`] });
		const plain = await setEncryptedNoteTrashed({ prisma, session: { userId: USER, workspaceId: WS_PLAIN }, room: `${WS_PLAIN}:note-1`, trashed: true });
		assert.equal(plain.status, 409);
		const gone = await setEncryptedNoteTrashed({ prisma, session, room: `${WS_ENCRYPTED}:gone`, trashed: true });
		assert.equal(gone.status, 410);
		assert.equal(prisma.documents.size, 0, 'a deleted note gets no anchor row back');
	});
});

// Somebody one note is shared with can write it, but trashing a shared note in the app means leaving
// it. Their "trashed" would start the owner's 30-day auto-delete, so it's refused; their "restored"
// isn't, because keeping a note is always safe (server/noteTrashRecords.js has the same rule).
describe('someone a single encrypted note is shared with', () => {
	const HOME = randomUUID();
	const room = `${WS_ENCRYPTED}:shared-note`;
	const guest = { userId: USER, workspaceId: HOME };

	function sharedPrisma({ collaboratorRole = 'EDITOR' } = {}) {
		const prisma = makePrisma();
		prisma.workspaceMember.findFirst = async ({ where }) => (where.userId === USER && where.workspaceId === HOME ? { role: 'OWNER' } : null);
		prisma.noteCollaborator.findFirst = async ({ where }) => (
			where.docId === room && where.userId === USER && where.revokedAt === null ? { id: 'c1', role: collaboratorRole } : null
		);
		return prisma;
	}

	beforeEach(() => invalidateMembershipCache(USER, HOME));

	it("can't put it in the trash, so the owner's auto-delete never starts", async () => {
		const prisma = sharedPrisma();
		const answer = await setEncryptedNoteTrashed({ prisma, session: guest, room, trashed: true });
		assert.equal(answer.status, 403);
		assert.equal(prisma.trash.size, 0);
		assert.equal(prisma.documents.size, 0, 'and no anchor row either');
	});

	it('can take it out of the trash', async () => {
		const prisma = sharedPrisma();
		prisma.trash.set(room, { docId: room, workspaceId: WS_ENCRYPTED, trashedAt: new Date() });
		const answer = await setEncryptedNoteTrashed({ prisma, session: guest, room, trashed: false });
		assert.equal(answer.status, 200);
		assert.equal(prisma.trash.has(room), false);
	});

	it('a viewer of it can do neither', async () => {
		const prisma = sharedPrisma({ collaboratorRole: 'VIEWER' });
		for (const trashed of [true, false]) {
			assert.equal((await setEncryptedNoteTrashed({ prisma, session: guest, room, trashed })).status, 403);
		}
	});

	it('a member who can edit the workspace still can, and stops the moment they are removed', async () => {
		let role = 'EDITOR';
		const prisma = makePrisma();
		prisma.workspaceMember.findFirst = async ({ where }) => (where.userId === USER && where.workspaceId === WS_ENCRYPTED && role ? { role } : null);
		assert.equal((await setEncryptedNoteTrashed({ prisma, session, room: `${WS_ENCRYPTED}:a`, trashed: true })).status, 200);
		// Made a viewer, then removed: the room check may still have them as an editor for half a
		// minute (its cache), this doesn't.
		role = 'VIEWER';
		assert.equal((await setEncryptedNoteTrashed({ prisma, session, room: `${WS_ENCRYPTED}:c`, trashed: true })).status, 403);
		role = null;
		assert.equal((await setEncryptedNoteTrashed({ prisma, session, room: `${WS_ENCRYPTED}:b`, trashed: true })).status, 403);
		assert.equal(prisma.trash.has(`${WS_ENCRYPTED}:b`), false);
	});
});

describe("the server's list of trashed encrypted notes", () => {
	const { listEncryptedTrash } = require('../server/encryptedNoteFacts');

	it('is for members of that encrypted workspace only', async () => {
		const prisma = makePrisma();
		prisma.encryptedNoteTrash.findMany = async () => [{ docId: `${WS_ENCRYPTED}:a`, trashedAt: new Date('2026-12-01T00:00:00Z') }];
		const ok = await listEncryptedTrash({ prisma, session, workspaceId: WS_ENCRYPTED });
		assert.equal(ok.status, 200);
		assert.deepEqual(ok.body, { trashed: [{ room: `${WS_ENCRYPTED}:a`, trashedAt: '2026-12-01T00:00:00.000Z' }] });

		assert.equal((await listEncryptedTrash({ prisma, session, workspaceId: randomUUID() })).status, 403);
		assert.equal((await listEncryptedTrash({ prisma, session, workspaceId: 'not-an-id' })).status, 400);
		assert.equal((await listEncryptedTrash({ prisma, session, workspaceId: WS_PLAIN })).status, 409);
		assert.equal((await listEncryptedTrash({ prisma, session: null, workspaceId: WS_ENCRYPTED })).status, 401);
	});

	it("isn't for a member still waiting to be checked in: it would tell them which notes exist", async () => {
		const prisma = makePrisma({ role: 'ADMIN', checkedIn: false });
		prisma.encryptedNoteTrash.findMany = async () => [{ docId: `${WS_ENCRYPTED}:a`, trashedAt: new Date() }];
		const answer = await listEncryptedTrash({ prisma, session, workspaceId: WS_ENCRYPTED });
		assert.equal(answer.status, 403);
		assert.equal(answer.body.code, 'E2EE_NOT_CHECKED_IN');
		assert.equal(answer.body.trashed, undefined);
	});
});

describe('POST /api/e2ee/trash', () => {
	function request(handle, { method = 'POST', body, raw }) {
		return new Promise((resolve, reject) => {
			const chunks = raw !== undefined ? [Buffer.from(raw)] : body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
			const req = Readable.from(chunks);
			Object.assign(req, { method, url: '/api/e2ee/trash', headers: { host: 'localhost', origin: 'http://localhost' }, auth: session });
			const res = {
				headersSent: false,
				writeHead(status) {
					this.status = status;
					this.headersSent = true;
				},
				end(data) {
					resolve({ status: this.status, body: data ? JSON.parse(String(data)) : null });
				},
			};
			if (!handle(req, res)) reject(new Error('not routed'));
		});
	}

	it('stamps through the route, and turns away anything else', async () => {
		const prisma = makePrisma();
		const handle = createE2eeRouter({ prisma });
		const answer = await request(handle, { body: { room: `${WS_ENCRYPTED}:note-1`, trashed: true } });
		assert.equal(answer.status, 200);
		assert.equal(answer.body.trashed, true);
		// GET is the list, and needs a workspace; nothing else but POST is accepted.
		assert.equal((await request(handle, { method: 'GET' })).status, 400);
		assert.equal((await request(handle, { method: 'PUT', body: { room: 'x', trashed: true } })).status, 405);
		assert.equal((await request(handle, { raw: 'not json' })).status, 400);
		assert.equal((await request(handle, { raw: JSON.stringify({ room: 'x'.repeat(5000), trashed: true }) })).status, 400);
	});
});
