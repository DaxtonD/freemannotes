'use strict';

// A workspace's lists only take entries written for them (server/registryCrossover.js).
//
// The incident this pins down: a device synced one workspace's whole note list into another
// workspace's room, both ways, so each list ended up holding the other's entries (titles included),
// every one pointing at a room that was empty in its new workspace. Measured on the real data: all 84
// shared entries were the SAME Yjs items in both lists, not copies. That is what the check keys on,
// so the ordinary cases that put a known note id into a list (a note moved in, a new note, a
// reorder, a removal) must all still pass, and they are tested here alongside the refusals.
//
// Run individually:  node --test tests/registry-crossover.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Y = require('yjs');
const {
	REGISTRY_CROSSOVER_REASON,
	applyRegistryUpdate,
	createRegistryCrossoverCheck,
	loadOtherRegistries,
	registryRoomOf,
} = require('../server/registryCrossover');

const PERSONAL = '0b3e6a52-6f0c-4b9f-9a51-2b7b7d0c1a01';
const SHARED = '7f2a9c14-3d55-4e2b-8c6e-5a9d0e7b3c02';
const OTHER = 'c41d8e77-1b2a-4c3d-9e8f-0a1b2c3d4e03';
const notes = (ws) => `${ws}:__notes_registry__`;

/** A note list the way the app writes one: an id in noteOrder, and an {id, title} map in notesList. */
function listWith(ids) {
	const doc = new Y.Doc();
	doc.transact(() => {
		for (const id of ids) {
			const entry = new Y.Map();
			entry.set('id', id);
			entry.set('title', `title of ${id}`);
			doc.getArray('notesList').insert(0, [entry]);
			doc.getArray('noteOrder').insert(0, [id]);
		}
	});
	return doc;
}

function copyOf(doc) {
	const copy = new Y.Doc();
	Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
	return copy;
}

/** What a device sends a room on connect: everything it has that the room doesn't (sync step 2). */
function step2(deviceDoc, roomDoc) {
	return Y.encodeStateAsUpdate(deviceDoc, Y.encodeStateVector(roomDoc));
}

function savedVectorOf(doc) {
	return Y.decodeStateVector(Y.encodeStateVector(doc));
}

describe('which rooms are lists', () => {
	it('knows the three lists of a workspace, and nothing else', () => {
		assert.deepEqual(registryRoomOf(notes(PERSONAL)), { workspaceId: PERSONAL, registryId: '__notes_registry__' });
		assert.deepEqual(registryRoomOf(`${PERSONAL}:__labels_registry__`), { workspaceId: PERSONAL, registryId: '__labels_registry__' });
		assert.deepEqual(registryRoomOf(`${PERSONAL}:__collections_registry__`), { workspaceId: PERSONAL, registryId: '__collections_registry__' });
		assert.equal(registryRoomOf(`${PERSONAL}:9d1c2f3e-0000-4000-8000-000000000001`), null, 'a note room');
		assert.equal(registryRoomOf('__notes_registry__'), null, 'a bare name names no workspace');
		assert.equal(registryRoomOf(`${PERSONAL.toUpperCase()}:__notes_registry__`), null, 'a workspace spelled another way');
		assert.equal(registryRoomOf('markup:abc'), null);
	});
});

describe('a list refuses another workspace\'s entries', () => {
	it('refuses the incident: a copy of Personal\'s list connected to the shared workspace\'s room', () => {
		const personalRoom = listWith(['p1', 'p2', 'p3']);
		const sharedRoom = listWith(['s1', 's2']);
		// The device's copy came from Personal's room, so it holds Personal's own items.
		const device = copyOf(personalRoom);
		const check = createRegistryCrossoverCheck({
			others: [{ docName: notes(PERSONAL), savedVector: savedVectorOf(personalRoom) }],
		});
		const crossed = check(step2(device, sharedRoom));
		assert.deepEqual(crossed, { from: notes(PERSONAL), clients: 1 });
	});

	it('refuses the way back too: the shared list\'s entries arriving in Personal on that same copy', () => {
		const personalRoom = listWith(['p1', 'p2']);
		const sharedRoom = listWith(['s1', 's2']);
		const device = copyOf(personalRoom);
		// The shared room answered the device with its own entries, and the device kept them.
		Y.applyUpdate(device, Y.encodeStateAsUpdate(sharedRoom));
		const check = createRegistryCrossoverCheck({
			others: [{ docName: notes(SHARED), savedVector: savedVectorOf(sharedRoom) }],
		});
		assert.ok(check(step2(device, personalRoom)), 'the shared list\'s items must not land in Personal');
	});

	it('names whichever list already holds the items, when there are several', () => {
		const personalRoom = listWith(['p1']);
		const otherRoom = listWith(['o1']);
		const sharedRoom = listWith(['s1']);
		const device = copyOf(otherRoom);
		const check = createRegistryCrossoverCheck({
			others: [
				{ docName: notes(PERSONAL), savedVector: savedVectorOf(personalRoom) },
				{ docName: notes(OTHER), savedVector: savedVectorOf(otherRoom) },
			],
		});
		assert.equal(check(step2(device, sharedRoom)).from, notes(OTHER));
	});

	it('reads a list that is open right now live, ahead of its saved copy', () => {
		const personalRoom = listWith(['p1']);
		const sharedRoom = listWith(['s1']);
		// Nothing saved yet for Personal (a brand-new workspace, say), but its room is open.
		const liveDocs = new Map([[notes(PERSONAL), personalRoom]]);
		const check = createRegistryCrossoverCheck({
			others: [{ docName: notes(PERSONAL), savedVector: new Map() }],
			liveDocs,
		});
		assert.ok(check(step2(copyOf(personalRoom), sharedRoom)));
	});
});

describe('a list still takes everything written for it', () => {
	const personalRoom = listWith(['p1', 'p2']);
	const others = [{ docName: notes(PERSONAL), savedVector: savedVectorOf(personalRoom) }];

	it('takes a new note made on a device', () => {
		const sharedRoom = listWith(['s1']);
		const device = copyOf(sharedRoom);
		device.getArray('noteOrder').insert(0, ['s2']);
		const check = createRegistryCrossoverCheck({ others });
		assert.equal(check(step2(device, sharedRoom)), null);
	});

	it('takes a note moved in from Personal: same note id, but a new entry', () => {
		const sharedRoom = listWith(['s1']);
		const device = copyOf(sharedRoom);
		// What a move writes into the target list (DocumentManager / apiRouter addNoteToRegistry).
		device.transact(() => {
			const entry = new Y.Map();
			entry.set('id', 'p1');
			entry.set('title', 'title of p1');
			device.getArray('notesList').insert(0, [entry]);
			device.getArray('noteOrder').insert(0, ['p1']);
		});
		const check = createRegistryCrossoverCheck({ others });
		assert.equal(check(step2(device, sharedRoom)), null);
	});

	it('takes a reorder and a removal', () => {
		const sharedRoom = listWith(['s1', 's2', 's3']);
		const device = copyOf(sharedRoom);
		device.transact(() => {
			const order = device.getArray('noteOrder');
			order.delete(0, 1);
			order.push(['s3']);
			order.delete(0, 1);
		});
		const check = createRegistryCrossoverCheck({ others });
		assert.equal(check(step2(device, sharedRoom)), null);
	});

	it('takes a device reconnecting with nothing new, and an update that is only a removal', () => {
		const sharedRoom = listWith(['s1', 's2']);
		const device = copyOf(sharedRoom);
		const check = createRegistryCrossoverCheck({ others });
		assert.equal(check(step2(device, sharedRoom)), null, 'nothing new');
		const before = Y.encodeStateVector(device);
		device.getArray('noteOrder').delete(0, 1);
		assert.equal(check(Y.encodeStateAsUpdate(device, before)), null, 'only a removal');
	});

	it('takes anything when the person has no other workspace', () => {
		const check = createRegistryCrossoverCheck({ others: [] });
		assert.equal(check(Y.encodeStateAsUpdate(listWith(['a']))), null);
	});

	it('leaves an unreadable update to fail where it is applied', () => {
		const check = createRegistryCrossoverCheck({ others });
		assert.equal(check(new Uint8Array([255, 255, 255])), null);
	});
});

describe('applying a list update', () => {
	it('applies an ordinary update and leaves a refused one out entirely', () => {
		const personalRoom = listWith(['p1']);
		const sharedRoom = listWith(['s1']);
		const check = createRegistryCrossoverCheck({
			others: [{ docName: notes(PERSONAL), savedVector: savedVectorOf(personalRoom) }],
		});

		const refused = applyRegistryUpdate({ update: step2(copyOf(personalRoom), sharedRoom), doc: sharedRoom, origin: 'conn', check });
		assert.equal(refused.applied, false);
		assert.deepEqual(sharedRoom.getArray('noteOrder').toArray(), ['s1'], 'nothing of Personal\'s got in');

		const device = copyOf(sharedRoom);
		device.getArray('noteOrder').push(['s2']);
		const allowed = applyRegistryUpdate({ update: step2(device, sharedRoom), doc: sharedRoom, origin: 'conn', check });
		assert.equal(allowed.applied, true);
		assert.deepEqual(sharedRoom.getArray('noteOrder').toArray(), ['s1', 's2']);
	});

	it('applies with the socket as the origin, as y-protocols does', () => {
		const room = new Y.Doc();
		let origin = null;
		room.on('update', (_u, o) => { origin = o; });
		applyRegistryUpdate({ update: Y.encodeStateAsUpdate(listWith(['a'])), doc: room, origin: 'the-socket', check: null });
		assert.equal(origin, 'the-socket');
	});
});

describe('looking up the person\'s other lists', () => {
	function fakePrisma({ memberships, saved }) {
		const calls = [];
		return {
			calls,
			workspaceMember: {
				findMany: async (args) => {
					calls.push(['workspaceMember', args]);
					assert.deepEqual(args.where.workspace, { is: { deletedAt: null } }, 'only live workspaces');
					return memberships.filter((m) => m.userId === args.where.userId).map((m) => ({ workspaceId: m.workspaceId }));
				},
			},
			document: {
				findMany: async (args) => {
					calls.push(['document', args]);
					return saved.filter((row) => args.where.docId.in.includes(row.docId));
				},
			},
		};
	}

	it('loads the same kind of list from every other workspace the person is in', async () => {
		const personalRoom = listWith(['p1']);
		const prisma = fakePrisma({
			memberships: [
				{ userId: 'u1', workspaceId: PERSONAL },
				{ userId: 'u1', workspaceId: SHARED },
				{ userId: 'u1', workspaceId: OTHER },
				{ userId: 'u2', workspaceId: 'not-theirs' },
			],
			saved: [
				{ docId: notes(PERSONAL), stateVector: Buffer.from(Y.encodeStateVector(personalRoom)) },
				{ docId: `${PERSONAL}:__labels_registry__`, stateVector: Buffer.from([0]) },
			],
		});
		const others = await loadOtherRegistries({ prisma, userId: 'u1', docName: notes(SHARED) });
		assert.deepEqual(others.map((o) => o.docName).sort(), [notes(OTHER), notes(PERSONAL)].sort(), 'not its own room, and only note lists');
		const personal = others.find((o) => o.docName === notes(PERSONAL));
		assert.deepEqual([...personal.savedVector], [...savedVectorOf(personalRoom)]);
		assert.equal(others.find((o) => o.docName === notes(OTHER)).savedVector.size, 0, 'no saved copy yet: checked live if open');
	});

	it('asks nothing for a room that is not a list', async () => {
		const prisma = fakePrisma({ memberships: [], saved: [] });
		assert.deepEqual(await loadOtherRegistries({ prisma, userId: 'u1', docName: `${SHARED}:some-note` }), []);
		assert.equal(prisma.calls.length, 0);
	});

	it('lets a database failure through, so the room closes instead of opening unchecked', async () => {
		const prisma = { workspaceMember: { findMany: async () => { throw new Error('db down'); } } };
		await assert.rejects(loadOtherRegistries({ prisma, userId: 'u1', docName: notes(SHARED) }), /db down/);
	});
});

describe('server.js wiring', () => {
	const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

	it('sends both kinds of client update through the check', () => {
		assert.match(source, /applyClientUpdate\(decoder, syncProtocol\.readSyncStep2\)/);
		assert.match(source, /applyClientUpdate\(decoder, syncProtocol\.readUpdate\)/);
		// No path left that applies a client's update without it.
		assert.doesNotMatch(source, /syncProtocol\.readSyncStep2\(decoder, doc, conn\)/);
		assert.doesNotMatch(source, /syncProtocol\.readUpdate\(decoder, doc, conn\)/);
	});

	it('loads the check before the held messages are let through, and fails closed', () => {
		const attach = source.slice(source.indexOf('const attachRoomConnection = async'), source.indexOf('// ── Yjs WebSocket setup'));
		const load = attach.indexOf('loadOtherRegistries(');
		const release = attach.indexOf("conn.off('message', holdMessage)");
		assert.ok(load > 0 && release > load, 'loaded while messages are still held');
		assert.match(attach, /setupRoleAwareWSConnection\(conn, req, \{ \.\.\.options, docName, registryCheck \}\)/);
		assert.match(attach, /catch \(err\) \{[\s\S]{0,200}conn\.close\(1011/);
	});

	it('closes a refused socket with the reason the app acts on', () => {
		assert.equal(REGISTRY_CROSSOVER_REASON, 'list-from-another-workspace');
		assert.match(source, /conn\.close\(1008, REGISTRY_CROSSOVER_REASON\)/);
	});
});
