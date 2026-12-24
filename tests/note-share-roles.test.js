'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeWorld, noteState, tick } = require('./helpers/shareWorld');

// Two promises. Only the owner and admins of a workspace decide who gets into its notes, and what
// they can do there. And a role somebody else gave you is one you can't change by yourself, on the
// note or on the drawings that come with it.

const REFUSED = [403, 'CANNOT_MANAGE_SHARING'];
const outcome = ({ status, body }) => [status, body.code];

const makeLink = (world, who, permission = 'EDITOR') => who('POST', '/api/share-links', { entityType: 'NOTE', entityId: world.room.note, permission });
const setRole = (world, role, { who = world.call.alice, docId = world.room.note } = {}) => who('PUT', `/api/note-shares/collaborators/${world.rowFor(docId).id}`, { role });
const setMemberRole = (world, user, role) => world.call.aliceMembers('PATCH', `/api/workspaces/${world.ws}/members/${user.id}`, { role });
const roleOn = (world, docId, user = world.bob) => { const row = world.rowFor(docId, user); return row && !row.revokedAt ? row.role : null; };

describe('who decides who gets in', () => {
	for (const role of ['VIEWER', 'EDITOR']) {
		it(`a workspace ${role} can't invite anybody, make a link, or change what somebody can do`, async () => {
			const world = makeWorld();
			await world.join(world.room.note, 'VIEWER');
			const member = world.addPerson('Mel', role);
			assert.deepEqual(outcome(await makeLink(world, member.links)), REFUSED);
			assert.deepEqual(outcome(await makeLink(world, member.links, 'VIEWER')), REFUSED);
			assert.deepEqual(outcome(await member.links('POST', `/api/docs/${encodeURIComponent(world.room.note)}/share`, { permission: 'EDITOR' })), REFUSED);
			assert.deepEqual(outcome(await member.links('POST', '/api/share-links', { entityType: 'WORKSPACE', entityId: world.ws, permission: 'ADMIN' })), REFUSED);
			assert.deepEqual(outcome(await member.notes('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier: 'x@example.com', role: 'EDITOR' })), REFUSED);
			assert.deepEqual(outcome(await setRole(world, 'EDITOR', { who: member.notes })), REFUSED);
			assert.equal(roleOn(world, world.room.note), 'VIEWER');
			assert.equal(world.prisma.shareAccessToken.rows.length, 0);
			assert.equal(world.prisma.noteShareInvitation.rows.length, 1, 'only the one Bob came in on');
		});
	}

	it('an admin can do all of it', async () => {
		const world = makeWorld();
		await world.join(world.room.note, 'VIEWER');
		const admin = world.addPerson('Ada', 'ADMIN');
		assert.equal((await makeLink(world, admin.links)).status, 201);
		assert.equal((await admin.notes('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier: 'x@example.com', role: 'EDITOR' })).status, 201);
		assert.equal((await setRole(world, 'EDITOR', { who: admin.notes })).status, 200);
		assert.equal(roleOn(world, world.room.note), 'EDITOR');
	});

	it('somebody the note is shared with can\'t change their own role or anybody else\'s', async () => {
		const world = makeWorld();
		await world.join(world.room.note, 'VIEWER');
		assert.deepEqual(outcome(await setRole(world, 'EDITOR', { who: world.call.bob })), REFUSED);
		assert.deepEqual(outcome(await setRole(world, 'EDITOR', { who: world.addPerson('Sam').notes })), REFUSED);
		assert.equal(roleOn(world, world.room.note), 'VIEWER');
	});

	it('a view-only member can\'t take somebody off a note', async () => {
		const world = makeWorld();
		await world.join();
		assert.deepEqual(outcome(await world.remove(world.room.note, world.addPerson('Vic', 'VIEWER').notes)), REFUSED);
		assert.deepEqual(outcome(await world.remove(world.room.note, world.addPerson('Sam').notes)), REFUSED);
		assert.equal(world.isOn(world.room.note), true);
	});

	it('an editor can, because trashing a shared note does it; and anybody can leave', async () => {
		const world = makeWorld();
		await world.join();
		assert.equal((await world.remove(world.room.note, world.addPerson('Eddie', 'EDITOR').notes)).status, 200);
		assert.equal(world.isOn(world.room.note), false);
		await world.join(world.room.other, 'VIEWER');
		assert.equal((await world.remove(world.room.other, world.call.bob)).status, 200);
		assert.equal(world.isOn(world.room.other), false);
	});

	it('a note we haven\'t got yet is a different answer, so an invitation made offline is tried again', async () => {
		const world = makeWorld();
		const result = await world.call.alice('POST', '/api/note-shares/invitations', { docId: `${world.ws}:not-here-yet`, identifier: 'x@example.com' });
		assert.deepEqual(outcome(result), [403, undefined]);
	});
});

describe('somebody who stops being an admin', () => {
	it('stops being able to share at once, and so do the links they made', async () => {
		const world = makeWorld();
		const admin = world.addPerson('Ada', 'ADMIN');
		const note = (await makeLink(world, admin.links)).body.shareUrl.split('/share/')[1];
		const workspace = (await admin.links('POST', '/api/share-links', { entityType: 'WORKSPACE', entityId: world.ws, permission: 'ADMIN' })).body.shareUrl.split('/share/')[1];
		// Two that don't count: one they turned off, and one that isn't theirs.
		await makeLink(world, admin.links, 'VIEWER');
		world.prisma.shareAccessToken.rows.at(-1).revokedAt = new Date();
		await makeLink(world, world.call.aliceLinks);

		assert.equal((await setMemberRole(world, admin.user, 'EDITOR')).body.linksStopped, 2);
		assert.deepEqual(outcome(await makeLink(world, admin.links)), REFUSED, 'not thirty seconds from now');
		for (const token of [note, workspace]) {
			assert.deepEqual(outcome(await world.call.bobLinks('POST', '/api/share/accept', { token, target: 'personal' })), [410, 'LINK_MAKER_GONE']);
		}
		assert.equal(world.rowFor(world.room.note), null);
		assert.equal((await setMemberRole(world, admin.user, 'VIEWER')).body.linksStopped, 0, 'already told');

		assert.equal((await setMemberRole(world, admin.user, 'ADMIN')).body.linksStopped, 0);
		assert.equal((await world.call.bobLinks('GET', `/api/share/${note}`)).status, 200, 'made an admin again');
	});
});

describe('a change to who\'s in a workspace counts straight away', () => {
	const makeWorkspaceLink = async (world, permission) => (await world.call.aliceLinks('POST', '/api/share-links', { entityType: 'WORKSPACE', entityId: world.ws, permission })).body.shareUrl.split('/share/')[1];
	const inviteByEmail = (world, user, role) => world.prisma.inviteToken.create({ data: { token: `t-${user.id}`, email: user.email, workspaceId: world.ws, createdByUserId: world.alice.id, role, expiresAt: new Date(Date.now() + 60_000) } });
	const roleIn = (world, user) => world.members.find((row) => row.userId === user.id && row.workspaceId === world.ws)?.role;

	for (const [how, join] of [
		['a link', async (world, sam) => sam.links('POST', '/api/share/accept', { token: await makeWorkspaceLink(world, 'ADMIN') })],
		['an email invitation', async (world, sam) => { const { token } = await inviteByEmail(world, sam.user, 'ADMIN'); return sam.members('POST', '/api/invites/accept', { token }); }],
	]) {
		it(`somebody who joins with ${how} is in at once, even if they were turned away a moment ago`, async () => {
			const world = makeWorld();
			const sam = world.addPerson('Sam');
			assert.deepEqual(outcome(await makeLink(world, sam.links)), REFUSED);
			assert.equal((await join(world, sam)).status, 200);
			assert.equal((await makeLink(world, sam.links)).status, 201);
		});
	}

	it('an unused email invitation can\'t give somebody back the role they had', async () => {
		const world = makeWorld();
		const admin = world.addPerson('Ada', 'ADMIN');
		const { token } = await inviteByEmail(world, admin.user, 'ADMIN');
		const somebodyElses = await inviteByEmail(world, world.bob, 'ADMIN');
		await setMemberRole(world, admin.user, 'VIEWER');
		assert.equal((await admin.members('POST', '/api/invites/accept', { token })).status, 200);
		assert.equal(roleIn(world, admin.user), 'VIEWER');
		assert.equal(world.prisma.inviteToken.rows.find((row) => row.id === somebodyElses.id).role, 'ADMIN');
	});
});

describe('a role on a note goes for its drawings too', () => {
	const withDrawing = async (role = 'EDITOR') => {
		const world = makeWorld();
		await world.join(world.room.note, role);
		await world.openDrawing(world.room.note, world.room.drawing);
		assert.equal(roleOn(world, world.room.drawing), role);
		return world;
	};
	const list = (world, room, drawingIds) => { world.documents.find((row) => row.docId === room).state = noteState({ drawingIds }); };

	it('down and up again', async () => {
		const world = await withDrawing();
		await setRole(world, 'VIEWER');
		assert.deepEqual([roleOn(world, world.room.note), roleOn(world, world.room.drawing)], ['VIEWER', 'VIEWER']);
		await setRole(world, 'EDITOR');
		assert.deepEqual([roleOn(world, world.room.note), roleOn(world, world.room.drawing)], ['EDITOR', 'EDITOR']);
	});

	it('other notes, and other people, are left alone', async () => {
		const world = await withDrawing();
		await world.join(world.room.other);
		await world.openDrawing(world.room.other, world.room.otherDrawing);
		const sam = world.addPerson('Sam');
		await world.prisma.noteCollaborator.create({ data: { docId: world.room.drawing, sourceWorkspaceId: world.ws, sourceNoteId: world.ids.drawing, userId: sam.user.id, role: 'EDITOR' } });
		const sams = await world.invite(world.room.note, { inviteeUserId: sam.user.id, inviteeEmail: sam.user.email });
		await setRole(world, 'VIEWER');
		assert.deepEqual([roleOn(world, world.room.other), roleOn(world, world.room.otherDrawing)], ['EDITOR', 'EDITOR']);
		assert.equal(roleOn(world, world.room.drawing, sam.user), 'EDITOR');
		assert.equal(world.prisma.noteShareInvitation.rows.find((row) => row.id === sams.id).role, 'EDITOR');
	});

	it('an editor can\'t take the drawing off the note first and go on editing it', async () => {
		const world = await withDrawing();
		list(world, world.room.note, []);
		await setRole(world, 'VIEWER');
		assert.equal(roleOn(world, world.room.drawing), 'VIEWER');
	});

	it('changing a role never brings back something that was taken away', async () => {
		const world = await withDrawing();
		await world.join(world.room.other);
		await world.remove(world.room.note);
		list(world, world.room.other, [world.ids.otherDrawing, world.ids.drawing]);
		await setRole(world, 'VIEWER', { docId: world.room.other });
		await setRole(world, 'EDITOR', { docId: world.room.other });
		assert.equal(roleOn(world, world.room.drawing), null);
	});

	it('a genuine share whose inviter has been deleted keeps its own role', async () => {
		const world = await withDrawing();
		await world.join(world.room.other);
		world.rowFor(world.room.other).invitationId = null;
		await setRole(world, 'VIEWER');
		assert.equal(roleOn(world, world.room.other), 'EDITOR');
	});
});

describe('a view-only role can\'t be got around', () => {
	it('not by accepting another invitation that was still waiting', async () => {
		const world = makeWorld();
		const waiting = await world.invite();
		await world.join();
		await setRole(world, 'VIEWER');
		assert.equal((await world.accept(waiting)).status, 200);
		assert.equal(roleOn(world, world.room.note), 'VIEWER');
	});

	// Bob can only look at the first note, and can edit the second. He puts the first one's drawing
	// in the second one, and asks for it there.
	for (const [how, setUp] of [
		['made view-only later', async (world) => { await world.join(); await world.openDrawing(world.room.note, world.room.drawing); await setRole(world, 'VIEWER'); }],
		['view-only from the start', async (world) => { await world.join(world.room.note, 'VIEWER'); await world.openDrawing(world.room.note, world.room.drawing); }],
		['view-only, and never opened the drawing', async (world) => { await world.join(world.room.note, 'VIEWER'); }],
	]) {
		it(`not by asking for the drawing through a note they can edit (${how})`, async () => {
			const world = makeWorld();
			await setUp(world);
			await world.join(world.room.other);
			world.documents.find((row) => row.docId === world.room.other).state = noteState({ drawingIds: [world.ids.otherDrawing, world.ids.drawing] });
			assert.equal((await world.openDrawing(world.room.other, world.room.drawing)).status, 200);
			assert.equal(roleOn(world, world.room.drawing), 'VIEWER');
			// Nor when the owner's own app asks, on opening that note.
			await world.openDrawing(world.room.other, world.room.drawing, world.call.alice);
			assert.equal(roleOn(world, world.room.drawing), 'VIEWER');
			// Nor by leaving that note and being let back on.
			await world.remove(world.room.other, world.call.bob);
			await world.join(world.room.other);
			assert.equal(roleOn(world, world.room.drawing), 'VIEWER');
			assert.equal(roleOn(world, world.room.other), 'EDITOR');
		});
	}

	it('not because they could edit the drawing before it was taken away', async () => {
		const world = makeWorld();
		await world.join();
		await world.openDrawing(world.room.note, world.room.drawing);
		await world.remove();
		// He's on two more notes, one to look at and one to edit, and the drawing is put in both. The
		// row that was taken away still says EDITOR, which mustn't count as him having it now.
		const third = `${world.ws}:${randomUUID()}`;
		world.documents.push({ docId: third, workspaceId: world.ws, state: noteState() });
		await world.join(world.room.other, 'VIEWER');
		await world.join(third);
		for (const docId of [world.room.other, third]) {
			world.documents.find((row) => row.docId === docId).state = noteState({ drawingIds: [world.ids.drawing] });
		}
		assert.equal((await world.openDrawing(third, world.room.drawing, world.call.alice)).status, 200);
		assert.equal(roleOn(world, world.room.drawing), 'VIEWER');
	});

	it('asking again changes nothing and announces nothing, or every app would refresh for ever', async () => {
		const world = makeWorld();
		await world.join(world.room.note, 'VIEWER');
		await world.join(world.room.other);
		await world.openDrawing(world.room.other, world.room.drawing);
		await tick();
		const before = world.events.length;
		for (const parent of [world.room.note, world.room.other, world.room.note]) await world.openDrawing(parent, world.room.drawing);
		await tick();
		assert.equal(world.events.length, before);
	});

	it('and an editor still gets to edit the drawings on their note', async () => {
		const world = makeWorld();
		await world.join();
		await world.openDrawing(world.room.note, world.room.drawing, world.call.alice);
		assert.equal(roleOn(world, world.room.drawing), 'EDITOR');
	});
});

describe('what somebody already has open', () => {
	const { EventEmitter } = require('node:events');
	const { trackConnection } = require('../server/liveConnections');
	/** A socket that's open in this room, as the server would track it. */
	const openRoom = (user, room) => {
		const conn = new EventEmitter();
		conn.closedWith = null;
		conn.close = (code) => { conn.closedWith = code; conn.emit('close'); };
		trackConnection(conn, { userId: user.id, kind: 'yjs', room });
		return conn;
	};

	it('is closed when they are removed from the workspace, or their role changes', async () => {
		const world = makeWorld();
		const sam = world.addPerson('Sam', 'EDITOR');
		const first = openRoom(sam.user, world.room.note);
		const elsewhere = openRoom(sam.user, 'some-other-workspace:note');
		await setMemberRole(world, sam.user, 'VIEWER');
		assert.equal(first.closedWith, 4000, 'reconnects, and comes back view-only');
		assert.equal(elsewhere.closedWith, null, 'nothing outside this workspace');
		const second = openRoom(sam.user, world.room.note);
		assert.equal((await world.call.aliceMembers('DELETE', `/api/workspaces/${world.ws}/members/${sam.user.id}`, {})).status, 200);
		assert.equal(second.closedWith, 4000, 'reconnects, and is turned away');
	});

	it('is closed when they are taken off a note, or its role changes', async () => {
		const world = makeWorld();
		await world.join();
		const open = openRoom(world.bob, world.room.note);
		assert.equal((await setRole(world, 'VIEWER')).status, 200);
		assert.equal(open.closedWith, 4000);
		const again = openRoom(world.bob, world.room.note);
		assert.equal((await world.remove()).status, 200);
		assert.equal(again.closedWith, 4000);
	});
});
