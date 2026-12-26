'use strict';

// "Send this note's @mention notifications now" (server/mentionFlush.js), asked by the app when an
// editor closes. It names a note, not a room, so each live room for that note has to pass the same
// check opening it would, and only rooms the person could write in are flushed.
//
// Run individually:  node --test tests/mention-flush-access.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { flushMentionsYouCanReach } = require('../server/mentionFlush');

/** memberships: [userId, workspaceId, role][]; collaborators: { docId, userId, role, revokedAt }[]. */
function makePrisma({ memberships = [], collaborators = [] } = {}) {
	return {
		workspaceMember: {
			findFirst: async ({ where }) => {
				const hit = memberships.find(([userId, workspaceId]) => userId === where.userId && workspaceId === where.workspaceId);
				return hit ? { role: hit[2] } : null;
			},
		},
		noteCollaborator: {
			findFirst: async ({ where }) => {
				if (where.docId?.contains) return null;
				return collaborators.find((row) => row.docId === where.docId && row.userId === where.userId && row.revokedAt == null) ?? null;
			},
		},
	};
}

function makeAdapter(rooms) {
	const flushed = [];
	return {
		flushed,
		activeRoomsForNote: (noteId) => rooms.filter((room) => room.endsWith(`:${noteId}`)),
		flushMentionsForRoom: async (docName) => {
			flushed.push(docName);
		},
	};
}

describe('flushing a note\'s mention notifications', () => {
	it('flushes the room in your own workspace when you can write there', async () => {
		for (const role of ['OWNER', 'ADMIN', 'EDITOR']) {
			const user = randomUUID();
			const ws = randomUUID();
			const adapter = makeAdapter([`${ws}:note-1`]);
			const prisma = makePrisma({ memberships: [[user, ws, role]] });
			await flushMentionsYouCanReach({ prisma, adapter, session: { userId: user, workspaceId: ws }, noteId: 'note-1' });
			assert.deepEqual(adapter.flushed, [`${ws}:note-1`], role);
		}
	});

	it('leaves it alone for a viewer, who could not have written a mention', async () => {
		const user = randomUUID();
		const ws = randomUUID();
		const adapter = makeAdapter([`${ws}:note-1`]);
		const prisma = makePrisma({ memberships: [[user, ws, 'VIEWER']] });
		await flushMentionsYouCanReach({ prisma, adapter, session: { userId: user, workspaceId: ws }, noteId: 'note-1' });
		assert.deepEqual(adapter.flushed, []);
	});

	it("never flushes another workspace's room for someone who isn't in it", async () => {
		const stranger = randomUUID();
		const theirs = randomUUID();
		const someoneElses = randomUUID();
		const adapter = makeAdapter([`${someoneElses}:note-1`]);
		const prisma = makePrisma({ memberships: [[stranger, theirs, 'OWNER']] });
		await flushMentionsYouCanReach({ prisma, adapter, session: { userId: stranger, workspaceId: theirs }, noteId: 'note-1' });
		assert.deepEqual(adapter.flushed, []);
	});

	it('flushes a note shared with you to edit, but not one shared to view or taken back', async () => {
		const user = randomUUID();
		const home = randomUUID();
		const owners = randomUUID();
		for (const [row, expected] of [
			[{ role: 'EDITOR', revokedAt: null }, [`${owners}:note-1`]],
			[{ role: 'VIEWER', revokedAt: null }, []],
			[{ role: 'EDITOR', revokedAt: new Date() }, []],
		]) {
			const adapter = makeAdapter([`${owners}:note-1`]);
			const prisma = makePrisma({
				memberships: [[user, home, 'OWNER']],
				collaborators: [{ docId: `${owners}:note-1`, userId: user, ...row }],
			});
			await flushMentionsYouCanReach({ prisma, adapter, session: { userId: user, workspaceId: home }, noteId: 'note-1' });
			assert.deepEqual(adapter.flushed, expected, JSON.stringify(row));
		}
	});

	it('with the same note id live in two workspaces, flushes only the one you can reach', async () => {
		const user = randomUUID();
		const mine = randomUUID();
		const notMine = randomUUID();
		const adapter = makeAdapter([`${mine}:note-1`, `${notMine}:note-1`, `${mine}:note-2`]);
		const prisma = makePrisma({ memberships: [[user, mine, 'EDITOR']] });
		const flushed = await flushMentionsYouCanReach({ prisma, adapter, session: { userId: user, workspaceId: mine }, noteId: 'note-1' });
		assert.deepEqual(flushed, [`${mine}:note-1`]);
		assert.deepEqual(adapter.flushed, [`${mine}:note-1`]);
	});

	it('does nothing without a session workspace, a note id or an adapter', async () => {
		const adapter = makeAdapter([`${randomUUID()}:note-1`]);
		const prisma = makePrisma();
		assert.deepEqual(await flushMentionsYouCanReach({ prisma, adapter, session: { userId: randomUUID(), workspaceId: null }, noteId: 'note-1' }), []);
		assert.deepEqual(await flushMentionsYouCanReach({ prisma, adapter, session: { userId: randomUUID(), workspaceId: randomUUID() }, noteId: '' }), []);
		assert.deepEqual(await flushMentionsYouCanReach({ prisma, adapter: null, session: { userId: randomUUID(), workspaceId: randomUUID() }, noteId: 'note-1' }), []);
		assert.deepEqual(adapter.flushed, []);
	});
});
