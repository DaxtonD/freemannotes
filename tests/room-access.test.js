'use strict';

// Who may open a live note room (server/roomAccess.js). Moved out of server.js's upgrade handler so it
// could be tested; these pin down what it decided before the move, plus the one rule added with it.
//
// Run individually:  node --test tests/room-access.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolveNoteRoomAccess } = require('../server/roomAccess');

/**
 * memberships: [userId, workspaceId, role][]; collaborators: rows with docId, userId, role, revokedAt.
 * Fresh ids per world, because workspaceAccess caches memberships for the life of the process.
 */
function makeWorld({ memberships = [], collaborators = [] } = {}) {
	return {
		workspaceMember: {
			findFirst: async ({ where }) => {
				const hit = memberships.find(([userId, workspaceId]) => userId === where.userId && workspaceId === where.workspaceId);
				return hit ? { role: hit[2] } : null;
			},
		},
		noteCollaborator: {
			findFirst: async ({ where }) => {
				if (where.docId?.contains) {
					return collaborators.find((row) => row.userId === where.userId && row.docId.includes(where.docId.contains)) ?? null;
				}
				return collaborators.find((row) => row.docId === where.docId && row.userId === where.userId && row.revokedAt == null) ?? null;
			},
		},
	};
}

describe('who may open a note room', () => {
	it('opens a room in your own workspace, read-only for a viewer', async () => {
		for (const [role, readOnly] of [['OWNER', false], ['ADMIN', false], ['EDITOR', false], ['VIEWER', true]]) {
			const user = randomUUID();
			const ws = randomUUID();
			const prisma = makeWorld({ memberships: [[user, ws, role]] });
			const session = { userId: user, workspaceId: ws };
			assert.deepEqual(await resolveNoteRoomAccess({ prisma, session, raw: `${ws}:note-1` }), { ok: true, docName: `${ws}:note-1`, workspaceId: ws, readOnly });
		}
	});

	it('refuses a room that does not name its workspace, instead of guessing it from the cookie', async () => {
		// The cookie's workspace is whichever one was last activated, not necessarily the one the app
		// meant. Filing a bare note list under it is how one workspace's list was synced into another's.
		const user = randomUUID();
		const ws = randomUUID();
		const prisma = makeWorld({ memberships: [[user, ws, 'OWNER']] });
		const session = { userId: user, workspaceId: ws };
		for (const raw of ['note-1', '__notes_registry__', '__labels_registry__', '__collections_registry__']) {
			assert.deepEqual(await resolveNoteRoomAccess({ prisma, session, raw }), { ok: false, reason: 'invalid room' }, raw);
		}
	});

	it('refuses someone who isn\'t a member of their own session\'s workspace', async () => {
		const prisma = makeWorld();
		const answer = await resolveNoteRoomAccess({ prisma, session: { userId: randomUUID(), workspaceId: randomUUID() }, raw: 'note-1' });
		assert.deepEqual(answer, { ok: false, reason: 'forbidden' });
		assert.deepEqual(await resolveNoteRoomAccess({ prisma, session: { userId: 'u', workspaceId: 'w' }, raw: '' }), { ok: false, reason: 'invalid room' });
	});

	it('opens another workspace\'s room for a member there, with their role THERE', async () => {
		const user = randomUUID();
		const home = randomUUID();
		const other = randomUUID();
		const prisma = makeWorld({ memberships: [[user, home, 'OWNER'], [user, other, 'VIEWER']] });
		const answer = await resolveNoteRoomAccess({ prisma, session: { userId: user, workspaceId: home }, raw: `${other}:note-9` });
		assert.deepEqual(answer, { ok: true, docName: `${other}:note-9`, workspaceId: other, readOnly: true });
	});

	it('refuses a room that spells its workspace id any other way (security review)', async () => {
		// The database matches these spellings to the same workspace, but closing a removed member's
		// sockets compares room names as text, so a differently spelled room would stay open.
		const user = randomUUID();
		const home = randomUUID();
		const other = randomUUID();
		const prisma = makeWorld({ memberships: [[user, home, 'OWNER'], [user, other, 'EDITOR']] });
		const session = { userId: user, workspaceId: home };
		for (const spelling of [other.toUpperCase(), other.replace(/-/g, ''), `{${other}}`, home.toUpperCase()]) {
			assert.deepEqual(await resolveNoteRoomAccess({ prisma, session, raw: `${spelling}:note-9` }), { ok: false, reason: 'invalid room' }, spelling);
		}
		assert.equal((await resolveNoteRoomAccess({ prisma, session, raw: `${other}:note-9` })).ok, true);
	});

	it('otherwise opens it only for someone the note is shared with, at that role', async () => {
		const user = randomUUID();
		const home = randomUUID();
		const other = randomUUID();
		const room = `${other}:note-9`;
		for (const [role, readOnly] of [['EDITOR', false], ['VIEWER', true]]) {
			const prisma = makeWorld({ memberships: [[user, home, 'EDITOR']], collaborators: [{ docId: room, userId: user, role, revokedAt: null }] });
			assert.deepEqual(await resolveNoteRoomAccess({ prisma, session: { userId: user, workspaceId: home }, raw: room }), { ok: true, docName: room, workspaceId: other, readOnly });
		}
	});

	it('refuses a revoked share, and says what it found for the log', async () => {
		const user = randomUUID();
		const home = randomUUID();
		const other = randomUUID();
		const room = `${other}:note-9`;
		const revokedAt = new Date();
		const prisma = makeWorld({ memberships: [[user, home, 'EDITOR']], collaborators: [{ docId: room, userId: user, role: 'EDITOR', revokedAt }] });
		const answer = await resolveNoteRoomAccess({ prisma, session: { userId: user, workspaceId: home }, raw: room });
		assert.equal(answer.ok, false);
		assert.equal(answer.reason, 'forbidden namespace');
		assert.deepEqual(answer.debug, { debugExactDocIdFound: false, debugCollaboratorWithSameNoteId: { docId: room, revokedAt } });
	});

	it('even a share doesn\'t help someone who isn\'t a member of their session workspace', async () => {
		const user = randomUUID();
		const room = `${randomUUID()}:note-9`;
		const prisma = makeWorld({ collaborators: [{ docId: room, userId: user, role: 'EDITOR', revokedAt: null }] });
		assert.deepEqual(await resolveNoteRoomAccess({ prisma, session: { userId: user, workspaceId: randomUUID() }, raw: room }), { ok: false, reason: 'forbidden' });
	});
});
