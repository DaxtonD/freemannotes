const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { makeWorld, noteState, tick } = require('./helpers/shareWorld');

// The promise: once you're off a note, only somebody else can let you back on. Each test drives the
// real routes the way a removed person (or their app, resending things) would.

// ── Invitations ───────────────────────────────────────────────────────────────────────────────

test('an invitation still works once, and puts the note where it was asked to go', async () => {
	const world = makeWorld();
	const result = await world.accept(await world.invite());
	assert.equal(result.status, 200);
	assert.equal(result.body.invitation.status, 'ACCEPTED');
	assert.equal(result.body.placement.targetWorkspaceId, world.bobWs);
	assert.equal(world.isOn(world.room.note), true);
});

test('somebody who was removed cannot accept their old invitation again', async () => {
	const world = makeWorld();
	const invitation = await world.join();
	assert.equal((await world.remove()).status, 200);
	assert.equal(world.isOn(world.room.note), false);
	const again = await world.accept(invitation);
	assert.equal(again.status, 409);
	assert.equal(again.body.code, 'STALE_INVITATION');
	assert.equal(world.isOn(world.room.note), false);
});

test('a withdrawn invitation and a declined one cannot be accepted', async () => {
	const world = makeWorld();
	const withdrawn = await world.invite();
	assert.equal((await world.call.alice('DELETE', `/api/note-shares/invitations/${withdrawn.id}`)).status, 200);
	assert.equal((await world.accept(withdrawn)).status, 409);
	const declined = await world.invite();
	assert.equal((await world.call.bob('POST', `/api/note-shares/invitations/${declined.id}/decline`)).status, 200);
	assert.equal((await world.accept(declined)).status, 409);
	assert.equal(world.rowFor(world.room.note), null);
});

test('being removed also closes a second invitation to the same note, and nobody else\'s', async () => {
	const world = makeWorld();
	const mention = await world.invite(world.room.note, { source: 'mention' });
	const byEmail = await world.invite(world.room.note, { inviteeUserId: null });
	const otherNote = await world.invite(world.room.other);
	await world.join();
	await world.remove();
	assert.equal((await world.accept(mention)).status, 409);
	assert.equal((await world.accept(byEmail)).status, 409);
	assert.equal(world.isOn(world.room.note), false);
	assert.equal((await world.accept(otherNote)).status, 200);
});

test('leaving by yourself leaves an unanswered invitation open', async () => {
	const world = makeWorld();
	const mention = await world.invite(world.room.note, { source: 'mention' });
	await world.join();
	assert.equal((await world.remove(world.room.note, world.call.bob)).status, 200);
	assert.equal(world.isOn(world.room.note), false);
	assert.equal((await world.accept(mention)).status, 200);
});

test('an accept sent twice (the reply got lost) gets the same answer and announces nothing new', async () => {
	const world = makeWorld();
	const invitation = await world.invite();
	const first = await world.accept(invitation);
	await tick();
	const announced = world.events.length;
	const second = await world.accept(invitation);
	assert.equal(second.status, 200);
	assert.equal(second.body.placement.id, first.body.placement.id);
	await tick();
	assert.ok(announced > 0);
	assert.equal(world.events.length, announced);
	assert.equal(world.prisma.noteSharePlacement.rows.length, 1);
});

test('a decline sent twice is fine too, but cannot undo an accept', async () => {
	const world = makeWorld();
	const invitation = await world.invite();
	const decline = (id) => world.call.bob('POST', `/api/note-shares/invitations/${id}/decline`);
	assert.equal((await decline(invitation.id)).status, 200);
	await tick();
	const announced = world.events.length;
	assert.ok(announced > 0);
	assert.equal((await decline(invitation.id)).status, 200);
	await tick();
	assert.equal(world.events.length, announced);
	const accepted = await world.join();
	assert.equal((await decline(accepted.id)).status, 409);
	assert.equal(world.isOn(world.room.note), true);
});

test('a new invitation lets a removed person back on', async () => {
	const world = makeWorld();
	await world.join();
	await world.remove();
	await world.join();
	assert.equal(world.isOn(world.room.note), true);
});

test('removing somebody twice does not move the moment it happened', async () => {
	const world = makeWorld();
	await world.join();
	await world.remove();
	const when = world.rowFor(world.room.note).revokedAt;
	await tick();
	assert.equal((await world.remove()).status, 200);
	assert.equal(world.rowFor(world.room.note).revokedAt, when);
});

// ── Attached drawings ─────────────────────────────────────────────────────────────────────────

test('being removed from a note takes its drawings too, and leaves other notes alone', async () => {
	const world = makeWorld();
	await world.join();
	await world.join(world.room.other);
	await world.openDrawing(world.room.note, world.room.drawing);
	await world.openDrawing(world.room.other, world.room.otherDrawing);
	assert.equal(world.isOn(world.room.drawing), true);
	await world.remove();
	assert.equal(world.isOn(world.room.drawing), false);
	assert.equal(world.isOn(world.room.other), true);
	assert.equal(world.isOn(world.room.otherDrawing), true);
});

test('a removed person cannot ask for the drawing back through another note, even one they never opened', async () => {
	for (const openedBefore of [true, false]) {
		const world = makeWorld();
		await world.join();
		await world.join(world.room.other);
		if (openedBefore) await world.openDrawing(world.room.note, world.room.drawing);
		await world.remove();
		await world.openDrawing(world.room.other, world.room.drawing);
		assert.equal(world.isOn(world.room.drawing), false, `opened before: ${openedBefore}`);
	}
});

test('taking a drawing off the list before being removed does not let an editor keep it', async () => {
	const world = makeWorld();
	await world.join();
	await world.openDrawing(world.room.note, world.room.drawing);
	world.documents.find((row) => row.docId === world.room.note).state = noteState({ drawingIds: [] });
	await world.remove();
	assert.equal(world.isOn(world.room.drawing), false);
});

test('a genuine share whose inviter has been deleted is not mistaken for a drawing', async () => {
	const world = makeWorld();
	await world.join();
	await world.join(world.room.other);
	world.rowFor(world.room.other).invitationId = null;
	await world.remove();
	assert.equal(world.isOn(world.room.other), true);
});

test('being let back onto the note brings its drawings back', async () => {
	const world = makeWorld();
	await world.join();
	await world.openDrawing(world.room.note, world.room.drawing);
	await world.remove();
	await world.join();
	assert.equal(world.isOn(world.room.drawing), true);
});

test('a view-only member of the workspace gets no row of their own to keep after leaving', async () => {
	const world = makeWorld();
	world.members.push({ userId: world.bob.id, workspaceId: world.ws, role: 'VIEWER' });
	assert.equal((await world.openDrawing(world.room.note, world.room.drawing)).status, 200);
	assert.equal(world.rowFor(world.room.drawing), null);
});

// ── Share links ───────────────────────────────────────────────────────────────────────────────

const tokenOf = (result) => result.body.shareUrl.split('/share/')[1];
const makeLink = async (world, who = world.call.aliceLinks) => {
	const result = await who('POST', '/api/share-links', { entityType: 'NOTE', entityId: world.room.note, permission: 'EDITOR' });
	assert.ok(result.status === 201 || result.status === 200, `link: ${result.status}`);
	return tokenOf(result);
};
const useLink = (world, token) => world.call.bobLinks('POST', '/api/share/accept', { token, target: 'personal' });

test('the link somebody joined with does not let them back in; one made since does', async () => {
	const world = makeWorld();
	const token = await makeLink(world);
	assert.equal(await makeLink(world), token, 'an unused link is handed out again');
	assert.equal((await useLink(world, token)).status, 200);
	await tick();
	await world.remove();
	const refused = await useLink(world, token);
	assert.equal(refused.status, 403);
	assert.equal(refused.body.code, 'ACCESS_ENDED');
	assert.equal(world.isOn(world.room.note), false);
	await tick();
	const fresh = await makeLink(world);
	assert.notEqual(fresh, token, 'the old link would be a dud for Bob');
	assert.equal(await makeLink(world), fresh, 'and the new one is reused in turn');
	assert.equal((await useLink(world, fresh)).status, 200);
	assert.equal(world.isOn(world.room.note), true);
});

test('a link stops working when the person who made it loses the workspace', async () => {
	const world = makeWorld();
	const membership = { userId: world.bob.id, workspaceId: world.ws, role: 'ADMIN' };
	world.members.push(membership);
	const token = await makeLink(world, world.call.bobLinks);
	assert.equal((await world.call.aliceLinks('GET', `/api/share/${token}`)).status, 200);
	world.members.splice(world.members.indexOf(membership), 1);
	const shown = await world.call.aliceLinks('GET', `/api/share/${token}`);
	assert.deepEqual([shown.status, shown.body.code], [410, 'LINK_MAKER_GONE']);
	assert.equal((await useLink(world, token)).body.code, 'LINK_MAKER_GONE');
	assert.equal(world.rowFor(world.room.note), null);
});

test('a link stops working when the account that made it is disabled', async () => {
	const world = makeWorld();
	const token = await makeLink(world);
	world.alice.disabled = true;
	assert.equal((await useLink(world, token)).body.code, 'LINK_MAKER_GONE');
});

test('every dead link says why, and an unknown one gives nothing away', async () => {
	const world = makeWorld();
	const read = async (token) => {
		const { status, body } = await world.call.bobLinks('GET', `/api/share/${token}`);
		return [status, body.code, body.entityType];
	};
	assert.deepEqual(await read('nonsense'), [404, 'LINK_NOT_FOUND', undefined]);
	const token = await makeLink(world);
	const [row] = world.prisma.shareAccessToken.rows;
	await world.call.aliceLinks('DELETE', `/api/share-links/${row.id}`);
	assert.deepEqual(await read(token), [410, 'LINK_TURNED_OFF', 'note']);
	row.revokedAt = null;
	row.expiresAt = new Date(Date.now() - 1000);
	assert.deepEqual(await read(token), [410, 'LINK_EXPIRED', 'note']);
	row.expiresAt = new Date(Date.now() + 60_000);
	world.documents.splice(world.documents.findIndex((item) => item.docId === world.room.note), 1);
	assert.deepEqual(await read(token), [410, 'LINK_TARGET_GONE', 'note']);
});

// ── Workspaces ────────────────────────────────────────────────────────────────────────────────

const makeWorkspaceLink = async (world, permission = 'EDITOR', who = world.call.aliceLinks) => tokenOf(await who('POST', '/api/share-links', { entityType: 'WORKSPACE', entityId: world.ws, permission }));
const isMember = (world, userId = world.bob.id) => world.members.some((row) => row.userId === userId && row.workspaceId === world.ws);
const removeMember = (world, userId = world.bob.id, who = world.call.aliceMembers) => who('DELETE', `/api/workspaces/${world.ws}/members/${userId}`);

test('a removed member cannot rejoin with the workspace link they came in on, and is told why', async () => {
	const world = makeWorld();
	const token = await makeWorkspaceLink(world);
	assert.equal((await useLink(world, token)).status, 200);
	assert.equal(isMember(world), true);
	assert.equal((await removeMember(world)).status, 200);
	assert.equal(isMember(world), false);
	const refused = await useLink(world, token);
	assert.deepEqual([refused.status, refused.body.code, refused.body.entityType], [410, 'LINK_TURNED_OFF', 'workspace']);
	assert.equal(isMember(world), false);
	const fresh = await makeWorkspaceLink(world);
	assert.notEqual(fresh, token);
	assert.equal((await useLink(world, fresh)).body.status, 'accepted', 'a new link is somebody letting them back in');
	assert.equal(isMember(world), true);
});

test('whoever removes a member hears how many links went and who else made some', async () => {
	const world = makeWorld();
	const carol = { id: randomUUID(), email: 'carol@example.com', name: 'Carol', disabled: false };
	world.users.push(carol);
	world.members.push({ userId: carol.id, workspaceId: world.ws, role: 'ADMIN' }, { userId: world.bob.id, workspaceId: world.ws, role: 'ADMIN' });
	await makeWorkspaceLink(world, 'EDITOR');
	await makeWorkspaceLink(world, 'VIEWER');
	await makeWorkspaceLink(world, 'VIEWER', world.call.bobLinks);
	const noteToken = await makeLink(world);
	const base = { entityType: 'WORKSPACE', permission: 'VIEWER', createdByUserId: carol.id, sourceWorkspaceId: world.ws, entityId: world.ws };
	const later = new Date(Date.now() + 60_000);
	await world.prisma.shareAccessToken.create({ data: { ...base, token: 'carols', expiresAt: later } });
	await world.prisma.shareAccessToken.create({ data: { ...base, token: 'expired', expiresAt: new Date(Date.now() - 1000) } });
	await world.prisma.shareAccessToken.create({ data: { ...base, token: 'elsewhere', expiresAt: later, sourceWorkspaceId: world.bobWs, entityId: world.bobWs } });
	const { body } = await removeMember(world);
	// Alice's two, Bob's one and Carol's live one. Bob is the one leaving, so he isn't somebody to tell.
	assert.deepEqual([body.linksTurnedOff, body.otherLinkMakers], [4, ['Carol']]);
	const live = world.prisma.shareAccessToken.rows.filter((row) => !row.revokedAt).map((row) => row.token);
	assert.deepEqual(live.sort(), ['elsewhere', 'expired', noteToken].sort(), 'other workspaces and note links are left alone');
});

test('an email invitation somebody never used is closed when they are removed', async () => {
	const world = makeWorld();
	const invite = (email) => world.prisma.inviteToken.create({ data: { token: randomUUID(), email, workspaceId: world.ws, createdByUserId: world.alice.id, role: 'EDITOR', expiresAt: new Date(Date.now() + 60_000) } });
	const unused = await invite(world.bob.email);
	const somebodyElses = await invite('dave@example.com');
	await useLink(world, await makeWorkspaceLink(world));
	await removeMember(world);
	assert.equal((await world.call.bobMembers('POST', '/api/invites/accept', { token: unused.token })).status, 404);
	assert.equal(isMember(world), false);
	assert.equal(world.prisma.inviteToken.rows.find((row) => row.id === somebodyElses.id).used, false);
});
