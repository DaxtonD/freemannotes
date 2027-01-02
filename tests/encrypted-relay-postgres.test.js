'use strict';

// Encrypted workspaces on a REAL PostgreSQL: the migration's checks and triggers, the relay's store,
// and a note travelling between two devices through the real database. Everything else in the suite
// runs on stand-ins; these are the parts a stand-in can't prove.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes workspaces, so never point it at a real one. A throwaway one:
//
//   docker run -d --name freeman-e2ee-pg -e POSTGRES_PASSWORD=<anything> -p 127.0.0.1:55432:5432 postgres:16-alpine
//   DATABASE_URL=postgresql://postgres:<anything>@127.0.0.1:55432/postgres npx prisma migrate deploy
// 127.0.0.1, not localhost: on Windows "localhost" tries IPv6 first, and a refused connection there
// takes about two seconds, which is exactly Prisma's limit for starting a transaction. The races
// then fail with P2028 for a reason that has nothing to do with the code.
//   E2EE_TEST_DATABASE_URL=<that url> node --test tests/encrypted-relay-postgres.test.js

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const WebSocket = require('ws');
const { createEncryptedRelay, createPrismaEncryptedRoomStore } = require('../server/encryptedRelay');
const { isWorkspaceEncrypted } = require('../server/encryptedWorkspaces');
const { EncryptedRelayProvider } = require('../src/core/encryptedRelay/EncryptedRelayProvider.ts');
const { RoomCipher } = require('../src/core/crypto/updateCipher.ts');
const { generateContentKey } = require('../src/core/crypto/contentKeys.ts');
const { randomBytes } = require('../src/core/crypto/bytes.ts');

const url = process.env.E2EE_TEST_DATABASE_URL;

async function waitFor(check, what, timeoutMs = 10000) {
	const started = Date.now();
	while (!(await check())) {
		if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

describe('encrypted workspaces on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	const created = [];
	const createdUsers = [];

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: created } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	async function user() {
		const row = await prisma.user.create({ data: { email: `e2ee-${randomUUID()}@example.test`, name: 'Test', passwordHash: 'x' } });
		createdUsers.push(row.id);
		return row;
	}

	async function workspace({ encrypted, systemKind = null }) {
		const row = await prisma.workspace.create({
			data: { name: `e2ee-test-${randomUUID()}`, encrypted, systemKind, ownerUserId: randomUUID() },
		});
		created.push(row.id);
		return row;
	}

	const empty = () => ({ state: Buffer.alloc(0), stateVector: Buffer.alloc(0) });
	const plaintext = () => ({ state: Buffer.from([0, 0]), stateVector: Buffer.from([0]) });

	it('refuses plaintext in an encrypted workspace\'s document rows, however it gets there', async () => {
		const ws = await workspace({ encrypted: true });
		await assert.rejects(prisma.document.create({ data: { workspaceId: ws.id, docId: `${ws.id}:a`, ...plaintext() } }), /encrypted/);
		// An empty anchor is what the relay writes, and it's fine...
		await prisma.document.create({ data: { workspaceId: ws.id, docId: `${ws.id}:anchor`, ...empty() } });
		// ...until something tries to fill it.
		await assert.rejects(prisma.document.update({ where: { docId: `${ws.id}:anchor` }, data: { state: Buffer.from([0, 0]) } }), /encrypted/);
		// Nor can a plaintext row be moved in.
		const plain = await workspace({ encrypted: false });
		await prisma.document.create({ data: { workspaceId: plain.id, docId: `${plain.id}:x`, ...plaintext() } });
		await assert.rejects(prisma.document.update({ where: { docId: `${plain.id}:x` }, data: { workspaceId: ws.id } }), /encrypted/);
	});

	it('never encrypts Personal or Shared With Me, and never changes its mind', async () => {
		await assert.rejects(workspace({ encrypted: true, systemKind: 'PERSONAL' }), /workspace_encrypted_not_system/);
		await assert.rejects(workspace({ encrypted: true, systemKind: 'SHARED_WITH_ME' }), /workspace_encrypted_not_system/);
		const plain = await workspace({ encrypted: false });
		await assert.rejects(prisma.workspace.update({ where: { id: plain.id }, data: { encrypted: true } }), /cannot change/);
		const locked = await workspace({ encrypted: true });
		await assert.rejects(prisma.workspace.update({ where: { id: locked.id }, data: { encrypted: false } }), /cannot change/);
		// Everything else about a workspace still changes as normal.
		await prisma.workspace.update({ where: { id: locked.id }, data: { name: `renamed-${randomUUID()}` } });
	});

	it('keeps wrapped workspace keys to encrypted workspaces, and their sizes to the formats\'', async () => {
		const person = await user();
		const plain = await workspace({ encrypted: false });
		const wrap = (workspaceId, extra = {}) => ({ workspaceId, userId: person.id, recipient: 'recovery', wrapped: Buffer.alloc(80, 1), senderUserId: person.id, ...extra });
		await assert.rejects(prisma.e2eeWorkspaceKey.create({ data: wrap(plain.id) }), /not encrypted/);
		const secret = await workspace({ encrypted: true });
		await prisma.e2eeWorkspaceKey.create({ data: wrap(secret.id) });
		await assert.rejects(prisma.e2eeWorkspaceKey.create({ data: wrap(secret.id, { recipient: 'not-a-key-id' }) }), /recipient_format/);
		await assert.rejects(prisma.e2eeWorkspaceKey.create({ data: wrap(secret.id, { recipient: 'a'.repeat(32), wrapped: Buffer.alloc(8) }) }), /wrapped_length/);
		await assert.rejects(prisma.e2eeIdentity.create({ data: { userId: person.id, identityPublicKey: Buffer.alloc(31), identityWrapped: Buffer.alloc(80), recoveryKit: Buffer.alloc(96) } }), /public_key_length/);
		await assert.rejects(prisma.e2eeDevice.create({ data: { userId: person.id, keyId: 'NOT-HEX', encodedPublicKeys: Buffer.alloc(1218), signature: Buffer.alloc(66) } }), /key_id_format/);
	});

	it('sets a person up with their first encrypted workspace in one transaction, and removal takes their keys', async () => {
		const identityKeys = require('../src/core/crypto/identityKeys.ts');
		const deviceKeys = require('../src/core/crypto/deviceKeys.ts');
		const e2ee = require('../server/e2eeKeys');
		const { removeWorkspaceMember } = require('../server/workspaceMembers');
		const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

		const owner = await user();
		const identity = await identityKeys.generateIdentityKey();
		const device = await deviceKeys.generateDeviceKeys();
		const payload = e2ee.parseCreatePayload({
			setup: {
				identityPublicKey: b64(identity.publicKey),
				identityWrapped: b64(Buffer.alloc(80, 2)),
				recoveryKit: b64(Buffer.alloc(96, 3)),
				devicePublicKeys: b64(device.encoded),
				deviceSignature: b64(await identityKeys.signDeviceKeys(identity, owner.id, device.encoded)),
			},
			workspaceKey: { forDevice: b64(Buffer.alloc(1248, 4)), forRecovery: b64(Buffer.alloc(80, 5)) },
		});
		const ws = await workspace({ encrypted: true });
		await prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: owner.id, workspaceId: ws.id, payload }));
		// And again, as a replayed offline request would.
		await prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: owner.id, workspaceId: ws.id, payload }));
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: ws.id } }), 2);
		const keyId = e2ee.deviceKeyIdOf(Buffer.from(device.encoded));
		assert.equal((await e2ee.readOwnWorkspaceKeys(prisma, { userId: owner.id, workspaceId: ws.id, deviceKeyId: keyId })).length, 2);

		// A failure part-way leaves nothing behind: a bad signature after the identity was written.
		const second = await user();
		const theirs = await deviceKeys.generateDeviceKeys();
		const unsigned = e2ee.parseCreatePayload({
			setup: {
				identityPublicKey: b64((await identityKeys.generateIdentityKey()).publicKey),
				identityWrapped: b64(Buffer.alloc(80, 2)),
				recoveryKit: b64(Buffer.alloc(96, 3)),
				devicePublicKeys: b64(theirs.encoded),
				deviceSignature: b64(Buffer.alloc(66)),
			},
			workspaceKey: { forDevice: b64(Buffer.alloc(1248, 4)), forRecovery: b64(Buffer.alloc(80, 5)) },
		});
		await assert.rejects(prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: second.id, workspaceId: ws.id, payload: unsigned })), { code: 'E2EE_BAD_SIGNATURE' });
		assert.equal(await prisma.e2eeIdentity.count({ where: { userId: second.id } }), 0);

		// Removed from the workspace: their wrapped keys go too.
		await prisma.workspaceMember.create({ data: { userId: owner.id, workspaceId: ws.id, role: 'EDITOR' } });
		await removeWorkspaceMember(prisma, { workspaceId: ws.id, userId: owner.id, actorUserId: randomUUID() });
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: ws.id, userId: owner.id } }), 0);
		// Their identity and device stay: they're about the person, not this workspace.
		assert.equal(await prisma.e2eeDevice.count({ where: { userId: owner.id } }), 1);
	});

	it('keeps encrypted rooms to encrypted workspaces', async () => {
		const plain = await workspace({ encrypted: false });
		await prisma.document.create({ data: { workspaceId: plain.id, docId: `${plain.id}:n`, ...empty() } });
		await assert.rejects(prisma.encryptedRoom.create({ data: { docId: `${plain.id}:n` } }), /not encrypted/);
	});

	it('numbers, compacts and cascades (the relay\'s store)', async () => {
		const ws = await workspace({ encrypted: true });
		const store = createPrismaEncryptedRoomStore(prisma);
		const room = `${ws.id}:note`;
		const entry = (n) => ({ frame: Buffer.from(`frame ${n}`), epoch: 0, writerKeyId: randomBytes(16), content: true, authorUserId: randomUUID() });
		assert.deepEqual([await store.appendUpdate(room, ws.id, entry(1)), await store.appendUpdate(room, ws.id, entry(2)), await store.appendUpdate(room, ws.id, entry(3))], [1, 2, 3]);
		const anchor = await prisma.document.findUnique({ where: { docId: room } });
		assert.equal(anchor.state.length, 0);

		assert.deepEqual(await store.readRoom(room), { lastSeq: 3, generation: 0, coversSeq: 0, checkpoint: null });
		assert.deepEqual((await store.readUpdates(room, 1)).map((u) => [u.seq, Buffer.from(u.frame).toString()]), [[2, 'frame 2'], [3, 'frame 3']]);

		assert.deepEqual(await store.storeCheckpoint(room, { frame: Buffer.from('snapshot'), covers: 2 }), { generation: 1, covers: 2 });
		assert.equal(await store.storeCheckpoint(room, { frame: Buffer.from('late'), covers: 2 }), null);
		assert.equal(await store.storeCheckpoint(room, { frame: Buffer.from('future'), covers: 9 }), null);
		assert.deepEqual((await store.readUpdates(room, 0)).map((u) => u.seq), [3]);
		assert.equal(Buffer.from((await store.readRoom(room)).checkpoint).toString(), 'snapshot');

		// Deleting the note deletes everything stored for it.
		await prisma.document.delete({ where: { docId: room } });
		assert.equal(await prisma.encryptedRoom.count({ where: { docId: room } }), 0);
		assert.equal(await prisma.encryptedRoomUpdate.count({ where: { docId: room } }), 0);
	});

	it('keeps a deleted note deleted: a tombstoned room is never rebuilt (decision 45a)', async () => {
		const { RoomDeletedError } = require('../server/encryptedRelay');
		const ws = await workspace({ encrypted: true });
		const store = createPrismaEncryptedRoomStore(prisma);
		const room = `${ws.id}:note`;
		const entry = () => ({ frame: Buffer.from('frame'), epoch: 0, writerKeyId: randomBytes(16), content: true, authorUserId: randomUUID() });
		await store.appendUpdate(room, ws.id, entry());
		assert.equal(await store.isDeleted(room), false);

		// What DELETE /api/notes/:id/document does: tombstone and rows in one transaction, then the relay.
		await prisma.$transaction(async (tx) => {
			await tx.deletedEncryptedRoom.upsert({ where: { docId: room }, create: { docId: room, workspaceId: ws.id }, update: {} });
			await tx.document.delete({ where: { docId: room } });
		});
		assert.equal(await store.isDeleted(room), true);

		// A copy that still believes the room exists writes to it: refused, nothing comes back, even
		// before the store has been told to forget (another process, say).
		await assert.rejects(store.appendUpdate(room, ws.id, entry()), RoomDeletedError);
		store.forget(room);
		await assert.rejects(store.appendUpdate(room, ws.id, entry()), RoomDeletedError);
		assert.equal(await prisma.document.count({ where: { docId: room } }), 0);
		assert.equal(await prisma.encryptedRoom.count({ where: { docId: room } }), 0);

		// Deleting the workspace takes its tombstones with it.
		await prisma.workspace.delete({ where: { id: ws.id } });
		assert.equal(await prisma.deletedEncryptedRoom.count({ where: { docId: room } }), 0);
	});

	it('stamps trash with the server clock and auto-deletes by it (decisions 45b, 45d)', async () => {
		const { setEncryptedNoteTrashed } = require('../server/encryptedNoteFacts');
		const { purgeExpiredEncryptedTrash } = require('../server/trashCleanup');
		const owner = await user();
		const ws = await prisma.workspace.create({ data: { name: `e2ee-test-${randomUUID()}`, encrypted: true, ownerUserId: owner.id } });
		created.push(ws.id);
		await prisma.workspaceMember.create({ data: { userId: owner.id, workspaceId: ws.id, role: 'OWNER' } });
		// Its maker holds its key, as every real one does; only a member checked in may report the trash.
		await prisma.e2eeWorkspaceKey.create({ data: { workspaceId: ws.id, userId: owner.id, recipient: 'recovery', wrapped: Buffer.from(randomBytes(64)), senderUserId: owner.id } });
		const session = { userId: owner.id, workspaceId: ws.id };
		const oldNote = `${ws.id}:old`;
		const newNote = `${ws.id}:new`;

		// A note that never reached the relay still gets stamped (and its empty anchor row).
		const stamped = await setEncryptedNoteTrashed({ prisma, session, room: oldNote, trashed: true });
		assert.equal(stamped.status, 200);
		assert.equal((await prisma.document.findUnique({ where: { docId: oldNote } })).state.length, 0);
		await setEncryptedNoteTrashed({ prisma, session, room: newNote, trashed: true });
		// Thirty-one days on, by the server's clock: only the first one is due.
		await prisma.encryptedNoteTrash.update({ where: { docId: oldNote }, data: { trashedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) } });

		const closed = [];
		assert.equal(await purgeExpiredEncryptedTrash({ prisma, onEncryptedRoomDeleted: (docId) => closed.push(docId) }), 1);
		assert.deepEqual(closed, [oldNote]);
		assert.equal(await prisma.document.count({ where: { docId: oldNote } }), 0);
		assert.equal(await prisma.encryptedNoteTrash.count({ where: { docId: oldNote } }), 0, 'the trash row went with the note');
		assert.equal(await prisma.deletedEncryptedRoom.count({ where: { docId: oldNote } }), 1);
		assert.equal(await prisma.document.count({ where: { docId: newNote } }), 1);

		// A deleted note can't be stamped again, and restoring clears the row.
		assert.equal((await setEncryptedNoteTrashed({ prisma, session, room: oldNote, trashed: true })).status, 410);
		await setEncryptedNoteTrashed({ prisma, session, room: newNote, trashed: false });
		assert.equal(await prisma.encryptedNoteTrash.count({ where: { docId: newNote } }), 0);
	});

	it('carries a note between devices through the real database, which holds only ciphertext', async () => {
		const ws = await workspace({ encrypted: true });
		const room = `${ws.id}:shopping`;
		const relay = createEncryptedRelay({
			store: createPrismaEncryptedRoomStore(prisma),
			getSession: () => ({ userId: randomUUID(), workspaceId: ws.id }),
			checkSessionEnded: async () => null,
			resolveAccess: async () => ({ ok: true, docName: room, workspaceId: ws.id, readOnly: false }),
			isEncryptedWorkspace: (workspaceId) => isWorkspaceEncrypted(prisma, workspaceId),
			isCheckedIn: async () => true,
		});
		const server = http.createServer();
		server.on('upgrade', (req, socket, head) => relay.handleUpgrade(req, socket, head));
		await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
		const noteKey = generateContentKey();
		const providers = [];
		const device = () => {
			const provider = new EncryptedRelayProvider({
				url: `ws://127.0.0.1:${server.address().port}/e2ee/${room}`,
				roomId: room,
				doc: new Y.Doc(),
				cipher: new RoomCipher(room, () => noteKey),
				writerKeyId: randomBytes(16),
				epoch: 0,
				syncState: { load: async () => null, save: async () => {} },
				createSocket: (address) => new WebSocket(address),
			});
			providers.push(provider);
			return provider;
		};
		try {
			const phone = device();
			const laptop = device();
			await waitFor(() => phone.synced && laptop.synced, 'both synced');
			phone.doc.getText('body').insert(0, 'Milk, eggs, the good coffee');
			await waitFor(() => laptop.doc.getText('body').toString() === 'Milk, eggs, the good coffee', 'the laptop');
			await waitFor(() => !phone.hasPendingChanges, 'stored');

			const rows = await prisma.encryptedRoomUpdate.findMany({ where: { docId: room } });
			assert.ok(rows.length >= 1);
			for (const row of rows) assert.equal(Buffer.from(row.frame).includes(Buffer.from('coffee')), false);
			assert.equal((await prisma.document.findUnique({ where: { docId: room } })).state.length, 0);

			// A reload: a new device with nothing gets the note back from the database.
			const reloaded = device();
			await waitFor(() => reloaded.synced && reloaded.doc.getText('body').toString() === 'Milk, eggs, the good coffee', 'the reload');
		} finally {
			for (const provider of providers) provider.destroy();
			relay.close();
			await new Promise((resolve) => server.close(resolve));
		}
	});
});
