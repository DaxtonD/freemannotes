'use strict';

// The check between two devices on a REAL PostgreSQL (server/e2eePairing.js, server/e2eeKeys.js;
// plan decisions 46-49). tests/e2ee-pairing.test.js covers the rules on stand-ins; these are the
// parts a stand-in can't prove: the migration's checks, a real unique-key race between two
// confirms, the cascades, and a second device registered and given its own key copy.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes people and workspaces, so never point it at a real one. See
// tests/encrypted-relay-postgres.test.js for how to start one.

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const pairing = require('../server/e2eePairing');
const e2ee = require('../server/e2eeKeys');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');

const url = process.env.E2EE_TEST_DATABASE_URL;
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const fill = (size, value = 7) => b64(Buffer.alloc(size, value));

describe('the check between two devices, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	const createdUsers = [];
	const createdWorkspaces = [];

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaces } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	/** A person whose first encrypted workspace exists: identity, one device, its key copies. */
	async function personWithWorkspace() {
		const owner = await prisma.user.create({ data: { email: `pair-${randomUUID()}@example.test`, name: 'Test', passwordHash: 'x' } });
		createdUsers.push(owner.id);
		const identity = await identityKeys.generateIdentityKey();
		const phone = await deviceKeys.generateDeviceKeys();
		const payload = e2ee.parseCreatePayload({
			setup: {
				identityPublicKey: b64(identity.publicKey),
				identityWrapped: fill(80, 2),
				recoveryKit: fill(96, 3),
				devicePublicKeys: b64(phone.encoded),
				deviceSignature: b64(await identityKeys.signDeviceKeys(identity, owner.id, phone.encoded)),
			},
			workspaceKey: { forDevice: fill(1248, 4), forRecovery: fill(80, 5) },
		});
		const ws = await prisma.workspace.create({ data: { name: `pair-test-${randomUUID()}`, encrypted: true, ownerUserId: owner.id } });
		createdWorkspaces.push(ws.id);
		const { deviceKeyId } = await prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: owner.id, workspaceId: ws.id, payload }));
		return { userId: owner.id, workspaceId: ws.id, identity, phoneKeyId: deviceKeyId };
	}

	const ask = (userId, extra = {}) =>
		pairing.createPairing({ prisma, userId, sessionId: randomUUID(), appDeviceId: 'laptop', label: 'Laptop', commitment: fill(32), ...extra });

	it('runs a whole check, takes two confirms that arrive together, and leaves no messages behind', async () => {
		const { userId, phoneKeyId } = await personWithWorkspace();
		const asked = await ask(userId);
		const id = asked.session.sessionId;
		const answered = await pairing.acceptPairing({ prisma, userId, sessionId: id, deviceKeyId: phoneKeyId });
		await assert.rejects(pairing.acceptPairing({ prisma, userId, sessionId: id, deviceKeyId: phoneKeyId }), (e) => e.code === 'E2EE_PAIRING_TAKEN');
		const post = (token, type, body) => pairing.postPairingMessage({ prisma, userId, sessionId: id, token, type, body });
		await post(answered.token, 'key', fill(32));
		await post(asked.token, 'reveal', fill(1216));
		await post(answered.token, 'encapsulation', fill(1088));
		// Both at once: the real unique key on (session, seq) decides, and the loser retries.
		const [one, two] = await Promise.all([post(asked.token, 'confirm', fill(32)), post(answered.token, 'confirm', fill(32))]);
		assert.deepEqual([one.seq, two.seq].sort(), [5, 6]);
		await post(answered.token, 'handover', fill(80));
		const read = await pairing.readPairingMessages({ prisma, userId, sessionId: id, token: asked.token, after: 1 });
		assert.equal(read.messages.length, 6);
		assert.equal((await post(asked.token, 'done')).status, 'done');
		assert.equal(await prisma.e2eePairingMessage.count({ where: { sessionId: id } }), 0);
		assert.equal((await prisma.e2eePairingSession.findUnique({ where: { id } })).status, 'done');
	});

	it('enforces the shapes in the database itself', async () => {
		const { userId } = await personWithWorkspace();
		const asked = await ask(userId);
		const id = asked.session.sessionId;
		await assert.rejects(prisma.e2eePairingSession.update({ where: { id }, data: { status: 'hacked' } }), /status_check/);
		await assert.rejects(prisma.e2eePairingMessage.create({ data: { sessionId: id, seq: 50, side: 'server', type: 'key', body: Buffer.alloc(32) } }), /side_check/);
		await assert.rejects(prisma.e2eePairingMessage.create({ data: { sessionId: id, seq: 51, side: 'holder', type: 'secret', body: Buffer.alloc(32) } }), /type_check/);
		await assert.rejects(prisma.e2eePairingMessage.create({ data: { sessionId: id, seq: 52, side: 'holder', type: 'handover', body: Buffer.alloc(5000) } }), /body_check/);
		await assert.rejects(prisma.e2eePairingSession.update({ where: { id }, data: { joinerTokenHash: Buffer.alloc(5) } }), /token_check/);
		await assert.rejects(ask(userId, { sessionId: id }), (e) => e.code === 'E2EE_PAIRING_EXISTS');
	});

	it('sweeps expired requests with their messages, and everything goes with the person', async () => {
		const { userId } = await personWithWorkspace();
		const old = await ask(userId, { now: Date.now() - pairing.SESSION_LIFETIME_MS - 1000 });
		await ask(userId);
		assert.equal(await prisma.e2eePairingSession.count({ where: { id: old.session.sessionId } }), 0);
		assert.equal(await prisma.e2eePairingMessage.count({ where: { sessionId: old.session.sessionId } }), 0);
		await prisma.user.delete({ where: { id: userId } });
		assert.equal(await prisma.e2eePairingSession.count({ where: { userId } }), 0);
	});

	it('registers a second device signed by the identity, takes its key copy once, and removes it for good', async () => {
		const { userId, workspaceId, identity, phoneKeyId } = await personWithWorkspace();
		const laptop = await deviceKeys.generateDeviceKeys();
		const signature = await identityKeys.signDeviceKeys(identity, userId, laptop.encoded);

		// Signed by someone else's identity: refused.
		const stranger = await identityKeys.generateIdentityKey();
		const forged = await identityKeys.signDeviceKeys(stranger, userId, laptop.encoded);
		await assert.rejects(e2ee.registerOwnDevice(prisma, { userId, raw: { devicePublicKeys: b64(laptop.encoded), deviceSignature: b64(forged) } }), (e) => e.code === 'E2EE_BAD_SIGNATURE');

		const raw = { devicePublicKeys: b64(laptop.encoded), deviceSignature: b64(signature), appDeviceId: 'laptop' };
		const registered = await e2ee.registerOwnDevice(prisma, { userId, raw });
		assert.equal(registered.created, true);
		assert.equal((await e2ee.registerOwnDevice(prisma, { userId, raw })).created, false);

		assert.deepEqual(await e2ee.addOwnDeviceWrap(prisma, { userId, workspaceId, raw: { deviceKeyId: registered.deviceKeyId, wrapped: fill(1248, 6) } }), { created: true });
		assert.deepEqual(await e2ee.addOwnDeviceWrap(prisma, { userId, workspaceId, raw: { deviceKeyId: registered.deviceKeyId, wrapped: fill(1248, 8) } }), { created: false });
		const keys = await e2ee.readOwnWorkspaceKeys(prisma, { userId, workspaceId, deviceKeyId: registered.deviceKeyId });
		assert.deepEqual(keys.map((k) => k.recipient).sort(), [registered.deviceKeyId, 'recovery'].sort());

		// Signed by the identity (decision 55); unsigned, nothing is removed.
		await assert.rejects(e2ee.revokeOwnDevice(prisma, { userId, keyId: registered.deviceKeyId, raw: {} }), (e) => e.status === 400);
		const { signDeviceRemoval } = require('../src/core/crypto/deviceRemovalSignature.ts');
		const removal = Buffer.from(await signDeviceRemoval(identity, { userId, deviceKeyId: registered.deviceKeyId })).toString('base64url');
		await e2ee.revokeOwnDevice(prisma, { userId, keyId: registered.deviceKeyId, raw: { signature: removal } });
		const removedRow = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: registered.deviceKeyId } } });
		assert.ok(removedRow.revokedAt && removedRow.revocationSignature?.length === 66, 'the signature is stored in the new column');
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { userId, recipient: registered.deviceKeyId } }), 0);
		await assert.rejects(e2ee.registerOwnDevice(prisma, { userId, raw }), (e) => e.code === 'E2EE_DEVICE_REVOKED');
		// The phone is untouched.
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { userId, recipient: phoneKeyId } }), 1);
	});
});
