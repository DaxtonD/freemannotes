'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { makeWorld, tick } = require('./helpers/shareWorld');
const { listKnownPeople } = require('../server/knownPeople');

// Whose names the app offers you, and what it tells you about them.
//
// Suggestions come only from people you've dealt with yourself. A typed name only finds one of
// them: it used to search every account on the server and hand back that person's email address.
// And the @ list in a note is about that note: who can already see it, and (only for someone who
// may share it) who would be invited.

const named = (people) => people.map((person) => person.name).sort();

describe('people you know', () => {
	it("are the people you share a workspace or an accepted invitation with, and not other members' contacts", async () => {
		const world = makeWorld();
		const mel = world.addPerson('Mel', 'EDITOR');
		const carol = world.addPerson('Carol');
		await world.join(world.room.note);
		// Mel shares the other note with Carol. Carol is Mel's contact, not Alice's.
		const melInvite = await world.prisma.noteShareInvitation.create({ data: {
			docId: world.room.other, sourceWorkspaceId: world.ws, sourceNoteId: world.ids.other,
			inviterUserId: mel.user.id, inviteeUserId: carol.user.id, inviteeEmail: carol.user.email, role: 'EDITOR', status: 'ACCEPTED',
		} });
		await world.prisma.noteCollaborator.create({ data: {
			docId: world.room.other, sourceWorkspaceId: world.ws, sourceNoteId: world.ids.other, userId: carol.user.id, invitationId: melInvite.id, role: 'EDITOR',
		} });

		const known = await listKnownPeople(world.prisma, world.alice.id);
		assert.deepEqual(named(known), ['Bob', 'Mel']);
		assert.deepEqual(known.find((person) => person.name === 'Mel').how, { kind: 'workspace', workspaceName: 'Alice' });
		assert.deepEqual(known.find((person) => person.name === 'Bob').how, { kind: 'sharedWithThem' });
		assert.deepEqual((await listKnownPeople(world.prisma, world.bob.id)).find((person) => person.name === 'Alice').how, { kind: 'sharedWithYou' });
	});
});

describe('inviting by name', () => {
	it("finds nobody you don't know, even though they have an account", async () => {
		const world = makeWorld();
		world.addPerson('Carol');
		const byName = await world.call.alice('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier: 'Carol', role: 'EDITOR' });
		assert.equal(byName.status, 404);
		assert.equal(byName.body.code, 'PERSON_NOT_FOUND');
		assert.equal(JSON.stringify(byName.body).includes('carol@example.com'), false);
		assert.equal(world.prisma.noteShareInvitation.rows.length, 0);

		const byEmail = await world.call.alice('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier: 'carol@example.com', role: 'EDITOR' });
		assert.equal(byEmail.status, 201);
	});

	it('finds somebody you know, in any letter case', async () => {
		const world = makeWorld();
		world.addPerson('Mel', 'EDITOR');
		const response = await world.call.alice('POST', '/api/note-shares/invitations', { docId: world.room.other, identifier: '  mel ', role: 'VIEWER' });
		assert.equal(response.status, 201);
		assert.equal(response.body.invitation.inviteeEmail, 'mel@example.com');
	});

	it('asks for an email address when two people you know have that name', async () => {
		const world = makeWorld();
		world.addPerson('Sam', 'EDITOR');
		const second = world.addPerson('Sam2', 'VIEWER');
		second.user.name = 'Sam';
		const response = await world.call.alice('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier: 'Sam', role: 'EDITOR' });
		assert.equal(response.status, 409);
		assert.equal(response.body.code, 'PERSON_AMBIGUOUS');
	});

	it("works the same for a workspace invitation", async () => {
		const world = makeWorld();
		world.addPerson('Carol');
		const response = await world.call.aliceMembers('POST', `/api/workspaces/${world.ws}/invites`, { identifier: 'Carol', role: 'EDITOR', sendEmail: false });
		assert.equal(response.status, 404);
		assert.equal(response.body.code, 'PERSON_NOT_FOUND');
	});
});

describe('the @ list in a note', () => {
	it('shows the owner everyone who can see it, and the people they know who would be invited', async () => {
		const world = makeWorld();
		world.addPerson('Mel', 'EDITOR');
		await world.join(world.room.other); // Bob is on the other note, so Alice knows him
		const response = await world.call.alice('GET', `/api/note-shares/mention-people?docId=${encodeURIComponent(world.room.note)}`);
		assert.equal(response.status, 200);
		assert.equal(response.body.canManage, true);
		assert.deepEqual(named(response.body.canSee), ['Alice', 'Mel']);
		assert.deepEqual(named(response.body.invite), ['Bob']);
		assert.deepEqual(response.body.invite[0].how, { kind: 'sharedWithThem' });
	});

	it("shows someone it was shared with the note's people, not the owner's workspace, and nobody to invite", async () => {
		const world = makeWorld();
		world.addPerson('Mel', 'EDITOR');
		await world.join(world.room.note);
		const response = await world.call.bob('GET', `/api/note-shares/mention-people?docId=${encodeURIComponent(world.room.note)}`);
		assert.equal(response.status, 200);
		assert.equal(response.body.canManage, false);
		assert.deepEqual(named(response.body.canSee), ['Alice', 'Bob']);
		assert.deepEqual(response.body.invite, []);
	});

	it("refuses a note you can't open", async () => {
		const world = makeWorld();
		const response = await world.call.bob('GET', `/api/note-shares/mention-people?docId=${encodeURIComponent(world.room.note)}`);
		assert.equal(response.status, 403);
	});
});

describe('what a mention says', () => {
	it("tells someone who can share the note who's invited, and everyone else only who can see it", async () => {
		const world = makeWorld();
		const mel = world.addPerson('Mel', 'EDITOR');
		const carol = world.addPerson('Carol');
		await world.join(world.room.note);
		await world.prisma.noteShareInvitation.create({ data: {
			docId: world.room.note, sourceWorkspaceId: world.ws, sourceNoteId: world.ids.note,
			inviterUserId: world.alice.id, inviteeUserId: carol.user.id, inviteeEmail: carol.user.email, role: 'VIEWER',
		} });
		const ask = (who) => who('POST', '/api/note-shares/mention-status', {
			notes: [{ docId: world.room.note, userIds: [mel.user.id, world.bob.id, carol.user.id] }],
		});

		const forAlice = (await ask(world.call.alice)).body.notes[world.room.note];
		assert.deepEqual(forAlice[mel.user.id], { status: 'access' });
		assert.deepEqual(forAlice[world.bob.id], { status: 'access' });
		assert.deepEqual(forAlice[carol.user.id], { status: 'invited', role: 'VIEWER' });

		const forBob = (await ask(world.call.bob)).body.notes[world.room.note];
		assert.deepEqual(forBob[carol.user.id], { status: 'none' });
	});

	it("says nothing at all about a note you can't open", async () => {
		const world = makeWorld();
		const response = await world.call.bob('POST', '/api/note-shares/mention-status', {
			notes: [{ docId: world.room.note, userIds: [world.alice.id] }],
		});
		assert.equal(response.status, 200);
		assert.deepEqual(response.body.notes, {});
	});

	it('everyone who can see the note hears when somebody accepts', async () => {
		const world = makeWorld();
		await world.join(world.room.note);
		await tick();
		assert.ok(world.events.includes('note-share-accepted'));
		assert.ok(world.events.includes('note-share-access-changed'));
	});
});
