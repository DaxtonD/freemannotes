'use strict';

// Encrypted workspaces on a REAL PostgreSQL: the migration's checks and triggers, the relay's store,
// and a note travelling between two devices through the real database. Everything else in the suite
// runs on stand-ins; these are the parts a stand-in can't prove.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes workspaces, so never point it at a real one. A throwaway one:
//
//   docker run -d --name freeman-e2ee-pg -e POSTGRES_PASSWORD=<anything> -p 55432:5432 postgres:16-alpine
//   DATABASE_URL=postgresql://postgres:<anything>@localhost:55432/postgres npx prisma migrate deploy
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

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: created } } });
		await prisma.$disconnect();
	});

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

	it('carries a note between devices through the real database, which holds only ciphertext', async () => {
		const ws = await workspace({ encrypted: true });
		const room = `${ws.id}:shopping`;
		const relay = createEncryptedRelay({
			store: createPrismaEncryptedRoomStore(prisma),
			getSession: () => ({ userId: randomUUID(), workspaceId: ws.id }),
			checkSessionEnded: async () => null,
			resolveAccess: async () => ({ ok: true, docName: room, workspaceId: ws.id, readOnly: false }),
			isEncryptedWorkspace: (workspaceId) => isWorkspaceEncrypted(prisma, workspaceId),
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
