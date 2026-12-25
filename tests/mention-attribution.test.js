const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { YjsPersistenceAdapter } = require('../server/YjsPersistenceAdapter');

// Who gets credited with an @mention, and what that mention may do.
//
// The server learns who wrote each part of a note from the signed-in socket that delivered it.
// It used to credit every new mention to "whoever sent the last change before the save", so with
// two people in a note one could be credited with the other's mention. Once a mention could only
// invite someone if its author was allowed to share the note, that guess became a hole: an outside
// collaborator's mention, credited to the owner typing alongside, would invite whoever they liked.

const WS = 'ws-family';
const NOTE = 'note-camping';
const ROOM = `${WS}:${NOTE}`;

const ALICE = 'alice'; // owns the workspace: may share the note
const BOB = 'bob'; // the note was shared with him as an editor: may type, may not share
const CAROL = 'carol'; // can't see the note
const DANA = 'dana'; // a workspace member: can see it

function makeWorld() {
	const invitations = [];
	const activities = [];
	const refs = [];
	const prisma = {
		workspaceMember: {
			findMany: async ({ where }) => [ALICE, DANA]
				.filter((id) => where.userId.in.includes(id))
				.map((userId) => ({ userId })),
		},
		noteCollaborator: {
			findMany: async ({ where }) => [BOB]
				.filter((id) => where.userId.in.includes(id))
				.map((userId) => ({ userId })),
		},
		entityReference: {
			findMany: async () => refs.map((r) => ({ nodeId: r.nodeId, targetType: r.targetType, targetId: r.targetId })),
			deleteMany: async () => ({ count: 0 }),
			createMany: async ({ data }) => {
				refs.push(...data);
				return { count: data.length };
			},
		},
		noteShareInvitation: {
			findFirst: async ({ where }) => invitations.find((row) => row.docId === where.docId
				&& row.inviteeUserId === where.inviteeUserId
				&& row.status === 'PENDING'
				&& !row.revokedAt) || null,
			create: async ({ data }) => {
				const row = { id: `inv-${invitations.length + 1}`, revokedAt: null, ...data };
				invitations.push(row);
				return row;
			},
			updateMany: async () => ({ count: 0 }),
		},
		user: {
			findUnique: async ({ where }) => ({ email: `${where.id}@example.com`, name: where.id, disabled: false }),
		},
		$transaction: async (fn) => {
			const record = { targets: [] };
			const result = await fn({
				activity: {
					create: async ({ data }) => {
						Object.assign(record, data, { id: `act-${activities.length + 1}` });
						return { id: record.id };
					},
				},
				activityTarget: {
					createMany: async ({ data }) => {
						record.targets.push(...data);
						return { count: data.length };
					},
				},
				activityRead: { createMany: async () => ({ count: 0 }) },
			});
			activities.push(record);
			return result;
		},
	};

	const sockets = new Map([[ALICE, { name: 'alice-socket' }], [BOB, { name: 'bob-socket' }]]);
	const socketUser = new Map([...sockets].map(([userId, socket]) => [socket, userId]));
	const adapter = new YjsPersistenceAdapter(prisma, {
		debounceMs: 60_000,
		connectionUserId: (origin) => socketUser.get(origin) || null,
		canShareNote: async (userId) => userId === ALICE,
	});

	// The server's copy of the note, wired the way bindState wires it.
	const serverDoc = new Y.Doc();
	adapter._docWorkspaceId.set(ROOM, WS);
	serverDoc.on('update', (update, origin) => adapter._recordUpdateAuthor(ROOM, update, origin));

	const clients = new Map();
	const clientOf = (userId) => {
		if (!clients.has(userId)) {
			const doc = new Y.Doc();
			Y.applyUpdate(doc, Y.encodeStateAsUpdate(serverDoc));
			clients.set(userId, doc);
		}
		return clients.get(userId);
	};

	// A client changes its copy, and the change reaches the server over that person's socket.
	const send = (userId, change, { origin = sockets.get(userId) } = {}) => {
		const doc = clientOf(userId);
		const before = Y.encodeStateVector(doc);
		doc.transact(() => change(doc));
		Y.applyUpdate(serverDoc, Y.encodeStateAsUpdate(doc, before), origin);
	};

	const mention = (userId, targetId, nodeId) => send(userId, (doc) => {
		const paragraph = new Y.XmlElement('paragraph');
		const chip = new Y.XmlElement('reference');
		chip.setAttribute('type', 'user');
		chip.setAttribute('id', targetId);
		chip.setAttribute('nodeId', nodeId);
		chip.setAttribute('label', targetId);
		paragraph.insert(0, [new Y.XmlText('Ask '), chip]);
		const fragment = doc.getXmlFragment('contentRich');
		fragment.insert(fragment.length, [paragraph]);
	});

	const type = (userId, text) => send(userId, (doc) => {
		const paragraph = new Y.XmlElement('paragraph');
		paragraph.insert(0, [new Y.XmlText(text)]);
		const fragment = doc.getXmlFragment('contentRich');
		fragment.insert(fragment.length, [paragraph]);
	});

	const save = async () => {
		await adapter._syncEntityReferences(ROOM, serverDoc, WS);
		await adapter._flushPendingMentionNotifications(ROOM, serverDoc);
	};

	return { adapter, serverDoc, invitations, activities, send, mention, type, save, clientOf };
}

test('a mention by someone who may share the note invites the person, from them', async () => {
	const world = makeWorld();
	world.mention(ALICE, CAROL, 'n1');
	await world.save();

	assert.equal(world.invitations.length, 1);
	assert.equal(world.invitations[0].inviterUserId, ALICE);
	assert.equal(world.invitations[0].inviteeUserId, CAROL);
	assert.equal(world.invitations[0].source, 'mention');
	// The card is held back until Carol answers the invitation.
	assert.equal(world.activities.length, 1);
	assert.deepEqual(world.activities[0].targets.map((t) => [t.userId, t.visible]), [[CAROL, false]]);
});

test("someone the note was shared with can't invite anybody by mentioning them", async () => {
	const world = makeWorld();
	world.mention(BOB, CAROL, 'n1');
	await world.save();

	assert.equal(world.invitations.length, 0);
	// Not even a hidden card: Carol would be told the title of a note she can't open.
	assert.equal(world.activities.length, 0);
});

test("the owner typing straight afterwards doesn't get credited with Bob's mention", async () => {
	const world = makeWorld();
	world.mention(BOB, CAROL, 'n1');
	world.type(ALICE, 'Bring the stove too');
	await world.save();

	assert.equal(world.invitations.length, 0, 'the old "last person to type" guess invited Carol here');
	assert.equal(world.activities.length, 0);
});

test('a mention of someone who can see the note is credited to whoever placed it', async () => {
	const world = makeWorld();
	world.mention(BOB, DANA, 'n1');
	world.type(ALICE, 'and the map');
	await world.save();

	assert.equal(world.invitations.length, 0);
	assert.equal(world.activities.length, 1);
	assert.equal(world.activities[0].actorId, BOB);
	assert.deepEqual(world.activities[0].targets.map((t) => [t.userId, t.visible]), [[DANA, true]]);
});

test("borrowing someone else's client id credits the mention to nobody", async () => {
	const world = makeWorld();
	world.type(ALICE, 'Packing list');
	// Bob's crafted client writes under Alice's client id.
	world.clientOf(BOB).clientID = world.clientOf(ALICE).clientID;
	world.mention(BOB, CAROL, 'n1');
	await world.save();

	assert.equal(world.invitations.length, 0);
	assert.equal(world.activities.length, 0);
});

test("a chip whose target somebody else rewrote isn't anyone's mention", async () => {
	const world = makeWorld();
	world.mention(BOB, DANA, 'n1');
	// Before the save picks it up, Alice's copy points the same chip at Carol.
	world.send(ALICE, (doc) => {
		const paragraph = doc.getXmlFragment('contentRich').get(0);
		paragraph.get(1).setAttribute('id', CAROL);
	});
	await world.save();

	assert.equal(world.invitations.length, 0);
	assert.equal(world.activities.length, 0);
});

test('a mention that arrived with no signed-in socket behind it notifies nobody', async () => {
	const world = makeWorld();
	// An import, say: the server applies it itself, from a copy no socket ever spoke for.
	world.send('importer', (doc) => {
		const chip = new Y.XmlElement('reference');
		chip.setAttribute('type', 'user');
		chip.setAttribute('id', CAROL);
		chip.setAttribute('nodeId', 'n1');
		const paragraph = new Y.XmlElement('paragraph');
		paragraph.insert(0, [chip]);
		doc.getXmlFragment('contentRich').insert(0, [paragraph]);
	}, { origin: 'import' });
	await world.save();

	assert.equal(world.invitations.length, 0);
	assert.equal(world.activities.length, 0);
});

test("a mention of someone already invited from the Share box doesn't invite them twice", async () => {
	const world = makeWorld();
	world.invitations.push({ id: 'inv-share', docId: ROOM, inviteeUserId: CAROL, status: 'PENDING', revokedAt: null, source: 'share' });
	world.mention(ALICE, CAROL, 'n1');
	await world.save();

	assert.equal(world.invitations.length, 1);
	assert.equal(world.activities[0].snapshot.invitationId, 'inv-share');
});
