'use strict';

// Who can be let into an end-to-end encrypted workspace, and how (encrypted-workspaces-plan.md).
// Share links: never, not to the workspace and not to a note in it (decision 8): a link lets in whoever
// has it, and nobody would know whom to check. Workspace invitations: yes (decision 66), from someone
// who holds its key and so can check the person in afterwards; joining opens nothing until they're
// checked in, and until then their role does nothing there. Taking access away always works.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeWorld } = require('./helpers/shareWorld');
const { forgetEncryptedWorkspaces } = require('../server/encryptedWorkspaces');

const ENCRYPTED = [409, 'WORKSPACE_ENCRYPTED'];
const outcome = ({ status, body }) => [status, body && body.code];

/** Alice's workspace, encrypted. Fresh ids per world, so the server's cached answers can't leak in. */
function encryptedWorld() {
	forgetEncryptedWorkspaces();
	const world = makeWorld();
	world.prisma.workspace.rows.find((row) => row.id === world.ws).encrypted = true;
	return world;
}

const noteLink = (world, who = world.call.aliceLinks) => who('POST', '/api/share-links', { entityType: 'NOTE', entityId: world.room.note, permission: 'EDITOR' });
const workspaceLink = (world, who = world.call.aliceLinks) => who('POST', '/api/share-links', { entityType: 'WORKSPACE', entityId: world.ws, permission: 'EDITOR' });
const legacyLink = (world, who = world.call.aliceLinks) => who('POST', `/api/docs/${encodeURIComponent(world.room.note)}/share`, { permission: 'EDITOR' });
const inviteBob = (world, who = world.call.aliceMembers) => who('POST', `/api/workspaces/${world.ws}/invites`, { identifier: world.bob.email, role: 'EDITOR', sendEmail: false });

/** A link as if it had been made before the check existed. */
function oldLink(world, entityType) {
	const token = `old-${randomUUID()}`;
	world.prisma.shareAccessToken.rows.push({
		id: randomUUID(), token, entityType, entityId: entityType === 'NOTE' ? world.room.note : world.ws,
		sourceWorkspaceId: world.ws, createdByUserId: world.alice.id, permission: 'EDITOR',
		expiresAt: new Date(Date.now() + 60_000), revokedAt: null, createdAt: new Date(),
	});
	return token;
}

function oldInvite(world, user = world.bob) {
	return world.prisma.inviteToken.create({ data: { token: `inv-${randomUUID()}`, email: user.email, workspaceId: world.ws, createdByUserId: world.alice.id, role: 'EDITOR', expiresAt: new Date(Date.now() + 60_000) } });
}

const isMember = (world, user = world.bob) => world.members.some((row) => row.userId === user.id && row.workspaceId === world.ws);

describe('share links into an encrypted workspace', () => {
	it('can\'t be made: not to a note in it, not to the workspace, not the old way', async () => {
		const world = encryptedWorld();
		assert.deepEqual(outcome(await noteLink(world)), ENCRYPTED);
		assert.deepEqual(outcome(await workspaceLink(world)), ENCRYPTED);
		assert.deepEqual(outcome(await legacyLink(world)), ENCRYPTED);
		assert.equal(world.prisma.shareAccessToken.rows.length, 0);
	});

	it('a live one made before the check isn\'t handed out again', async () => {
		const world = encryptedWorld();
		oldLink(world, 'NOTE');
		const answer = await noteLink(world);
		assert.deepEqual(outcome(answer), ENCRYPTED);
		assert.equal(answer.body.shareUrl, undefined);
	});

	it('somebody who couldn\'t share it anyway is told that, not that it\'s encrypted', async () => {
		const world = encryptedWorld();
		const editor = world.addPerson('Eddie', 'EDITOR');
		for (const make of [noteLink, workspaceLink, legacyLink]) {
			assert.deepEqual(outcome(await make(world, editor.links)), [403, 'CANNOT_MANAGE_SHARING']);
		}
	});

	for (const entityType of ['NOTE', 'WORKSPACE']) {
		it(`one made before the check (${entityType.toLowerCase()}) opens nothing and lets nobody in`, async () => {
			const world = encryptedWorld();
			const token = oldLink(world, entityType);
			assert.deepEqual(outcome(await world.call.bobLinks('GET', `/api/share/${token}`)), [409, 'LINK_ENCRYPTED']);
			const accepted = await world.call.bobLinks('POST', '/api/share/accept', { token, target: 'personal' });
			assert.deepEqual(outcome(accepted), [409, 'LINK_ENCRYPTED']);
			assert.equal(accepted.body.entityType, entityType.toLowerCase());
			assert.equal(world.rowFor(world.room.note), null);
			assert.equal(isMember(world), false);
		});
	}

	it('a turned-off or expired one still says so first', async () => {
		const world = encryptedWorld();
		const off = oldLink(world, 'NOTE');
		world.prisma.shareAccessToken.rows.at(-1).revokedAt = new Date();
		const expired = oldLink(world, 'NOTE');
		world.prisma.shareAccessToken.rows.at(-1).expiresAt = new Date(Date.now() - 1000);
		assert.deepEqual(outcome(await world.call.bobLinks('GET', `/api/share/${off}`)), [410, 'LINK_TURNED_OFF']);
		assert.deepEqual(outcome(await world.call.bobLinks('GET', `/api/share/${expired}`)), [410, 'LINK_EXPIRED']);
	});

	it('a note whose row and name disagree about its workspace counts as encrypted if either is', async () => {
		const world = encryptedWorld();
		const plainWs = randomUUID();
		world.prisma.workspace.rows.push({ id: plainWs, name: 'Plain', deletedAt: null, ownerUserId: world.alice.id, systemKind: null, encrypted: false });
		const docId = `${plainWs}:${randomUUID()}`;
		world.documents.push({ docId, workspaceId: world.ws, state: null });
		const token = oldLink(world, 'NOTE');
		world.prisma.shareAccessToken.rows.at(-1).entityId = docId;
		assert.deepEqual(outcome(await world.call.bobLinks('GET', `/api/share/${token}`)), [409, 'LINK_ENCRYPTED']);
	});

	it('the owner can still turn one off', async () => {
		const world = encryptedWorld();
		oldLink(world, 'WORKSPACE');
		const id = world.prisma.shareAccessToken.rows.at(-1).id;
		assert.equal((await world.call.aliceLinks('DELETE', `/api/share-links/${id}`)).status, 200);
		assert.ok(world.prisma.shareAccessToken.rows.at(-1).revokedAt);
	});

	it('a plain workspace\'s links work as before', async () => {
		forgetEncryptedWorkspaces();
		const world = makeWorld();
		assert.equal((await noteLink(world)).status, 201);
		assert.equal((await workspaceLink(world)).status, 201);
		const token = (await noteLink(world, world.call.aliceLinks)).body.shareUrl.split('/share/')[1];
		assert.equal((await world.call.bobLinks('POST', '/api/share/accept', { token, target: 'personal' })).status, 200);
	});
});

/** Alice made it, so she holds its key: a copy of it, as the create route leaves her. */
function aliceHoldsTheKey(world) {
	world.prisma.e2eeWorkspaceKey.rows.push({ id: randomUUID(), workspaceId: world.ws, userId: world.alice.id, recipient: 'recovery', epoch: 0, senderUserId: world.alice.id });
}

const holdsKey = (world, user) => world.prisma.e2eeWorkspaceKey.rows.some((row) => row.workspaceId === world.ws && row.userId === user.id);

describe('inviting people into an encrypted workspace', () => {
	it('the owner, who holds its key, can invite; the person joins and waits to be checked in', async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		assert.equal((await inviteBob(world)).status, 201);
		const invite = world.prisma.inviteToken.rows.at(-1);
		assert.equal((await world.call.bobMembers('POST', '/api/invites/accept', { token: invite.token })).status, 200);
		assert.equal(isMember(world), true);
		assert.equal(holdsKey(world, world.bob), false, 'joining hands over no key: that waits for the check');
	});

	it("an admin who can't open it can't invite: nothing is looked up and nothing is kept", async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		// Still waiting to be checked in: an admin in name only.
		const adam = world.addPerson('Adam', 'ADMIN');
		assert.equal((await inviteBob(world, adam.members)).status, 403);
		assert.equal((await adam.members('POST', `/api/workspaces/${world.ws}/invites`, { identifier: 'nobody@example.com', role: 'EDITOR', sendEmail: false })).status, 403);
		assert.equal(world.prisma.inviteToken.rows.length, 0);
	});

	it("nobody invites into one that Start over locked: nobody could check them in", async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		world.prisma.workspace.rows.find((row) => row.id === world.ws).e2eeLockedArchiveId = randomUUID();
		assert.deepEqual(outcome(await inviteBob(world)), [409, 'E2EE_CANT_INVITE']);
		assert.deepEqual(outcome(await world.call.aliceMembers('POST', `/api/workspaces/${world.ws}/invites`, { identifier: 'nobody@example.com', role: 'EDITOR', sendEmail: false })), [409, 'E2EE_CANT_INVITE']);
		assert.equal(world.prisma.inviteToken.rows.length, 0);
	});

	it('somebody who can\'t invite is told that instead', async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		const editor = world.addPerson('Eddie', 'EDITOR');
		assert.equal((await inviteBob(world, editor.members)).status, 403);
	});

	it('one sent before invitations were allowed can be accepted now, and is used up', async () => {
		const world = encryptedWorld();
		const invite = await oldInvite(world);
		assert.equal((await world.call.bobMembers('POST', '/api/invites/accept', { token: invite.token })).status, 200);
		assert.equal(isMember(world), true);
		assert.equal(world.prisma.inviteToken.rows.find((row) => row.id === invite.id).used, true);
	});

	it('somebody else\'s invitation is still just "not yours"', async () => {
		const world = encryptedWorld();
		const invite = await oldInvite(world);
		const sam = world.addPerson('Sam');
		assert.equal((await sam.members('POST', '/api/invites/accept', { token: invite.token })).status, 403);
	});

	it('it can still be declined or withdrawn', async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		const declined = await oldInvite(world);
		assert.equal((await world.call.bobMembers('POST', `/api/invites/${declined.id}/decline`)).status, 200);
		const withdrawn = await oldInvite(world);
		assert.equal((await world.call.aliceMembers('POST', `/api/workspaces/${world.ws}/invites/${withdrawn.id}/cancel`)).status, 200);
	});

	it('people already in it can still be given another role or taken out', async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		const member = world.addPerson('Mel', 'EDITOR');
		assert.equal((await world.call.aliceMembers('PATCH', `/api/workspaces/${world.ws}/members/${member.user.id}`, { role: 'VIEWER' })).status, 200);
		assert.equal((await world.call.aliceMembers('DELETE', `/api/workspaces/${world.ws}/members/${member.user.id}`)).status, 200);
		assert.equal(isMember(world, member.user), false);
	});

	it("an admin still waiting to be checked in can't change anyone, take anyone out, or see or withdraw invitations", async () => {
		const world = encryptedWorld();
		aliceHoldsTheKey(world);
		const adam = world.addPerson('Adam', 'ADMIN');
		const mel = world.addPerson('Mel', 'EDITOR');
		const pending = await oldInvite(world);
		assert.equal((await adam.members('PATCH', `/api/workspaces/${world.ws}/members/${mel.user.id}`, { role: 'VIEWER' })).status, 403);
		assert.equal((await adam.members('DELETE', `/api/workspaces/${world.ws}/members/${mel.user.id}`)).status, 403);
		assert.equal((await adam.members('GET', `/api/workspaces/${world.ws}/invites`)).status, 403);
		assert.equal((await adam.members('POST', `/api/workspaces/${world.ws}/invites/${pending.id}/cancel`)).status, 403);
		assert.equal(isMember(world, mel.user), true);
		assert.equal(world.members.find((row) => row.userId === mel.user.id && row.workspaceId === world.ws).role, 'EDITOR');
		assert.equal(world.prisma.inviteToken.rows.find((row) => row.id === pending.id).used, false);

		// Once checked in, the same admin can.
		world.prisma.e2eeWorkspaceKey.rows.push({ id: randomUUID(), workspaceId: world.ws, userId: adam.user.id, recipient: 'recovery', epoch: 0, senderUserId: world.alice.id });
		assert.equal((await adam.members('PATCH', `/api/workspaces/${world.ws}/members/${mel.user.id}`, { role: 'VIEWER' })).status, 200);
	});

	it('a plain workspace\'s invitations work as before, whoever holds what', async () => {
		forgetEncryptedWorkspaces();
		const world = makeWorld();
		assert.equal((await inviteBob(world)).status, 201);
		const invite = world.prisma.inviteToken.rows.at(-1);
		assert.equal((await world.call.bobMembers('POST', '/api/invites/accept', { token: invite.token })).status, 200);
		assert.equal(isMember(world), true);
		const adam = world.addPerson('Adam', 'ADMIN');
		assert.equal((await adam.members('GET', `/api/workspaces/${world.ws}/invites`)).status, 200);
	});
});

// One note shared on its own: the invitation would open nothing, since the note's key can only go to
// the owner's own devices until phase 6 (his answer 2026-12-29: refuse it for now).
describe('sharing a single note from an encrypted workspace', () => {
	const inviteToNote = (world, identifier, who = world.call.alice) => who('POST', '/api/note-shares/invitations', { docId: world.room.note, identifier, role: 'EDITOR' });

	it('is refused before anybody is looked up, and nothing is kept', async () => {
		const world = encryptedWorld();
		const before = world.prisma.noteShareInvitation.rows.length;
		assert.deepEqual(outcome(await inviteToNote(world, world.bob.email)), ENCRYPTED);
		// Somebody nobody knows gets the same answer, not "not found": the refusal says nothing about accounts.
		assert.deepEqual(outcome(await inviteToNote(world, 'nobody@example.com')), ENCRYPTED);
		assert.equal(world.prisma.noteShareInvitation.rows.length, before);
	});

	it("somebody who can't share the note is told that instead", async () => {
		const world = encryptedWorld();
		const viewer = world.addPerson('Vera', 'VIEWER');
		assert.equal((await inviteToNote(world, world.bob.email, viewer.notes)).status, 403);
	});

	it("one sent before the check can't be accepted, gives no access, and can still be declined", async () => {
		const world = encryptedWorld();
		const invitation = await world.invite();
		assert.deepEqual(outcome(await world.accept(invitation)), ENCRYPTED);
		assert.equal(world.isOn(world.room.note), false);
		assert.equal((await world.call.bob('POST', `/api/note-shares/invitations/${invitation.id}/decline`, {})).status, 200);
	});

	it("a plain workspace's single notes are shared as before", async () => {
		forgetEncryptedWorkspaces();
		const world = makeWorld();
		assert.ok([200, 201].includes((await inviteToNote(world, world.bob.email)).status));
		const invitation = world.prisma.noteShareInvitation.rows.at(-1);
		assert.equal((await world.accept(invitation)).status, 200);
		assert.equal(world.isOn(world.room.note), true);
	});
});
