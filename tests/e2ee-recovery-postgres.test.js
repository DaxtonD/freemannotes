'use strict';

// Getting back in, on a REAL PostgreSQL (server/e2eeRecovery.js, plan decision 52).
// tests/e2ee-recovery.test.js covers the rules on stand-ins; these are what a stand-in can't prove:
// the migration's checks, a passkey's copy going with the passkey by the foreign key, and the races
// the recovery generation's row lock is there for. Two new phrases at once must give exactly one
// winner; a new phrase and a workspace being made at once must never both succeed, or the
// workspace's recovery copy would sit under the key the phrase just replaced.
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes people and workspaces, so never point it at a real one. See
// tests/encrypted-relay-postgres.test.js for how to start one.

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const e2ee = require('../server/e2eeKeys');
const recovery = require('../server/e2eeRecovery');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const signatures = require('../src/core/crypto/recoverySignatures.ts');

const url = process.env.E2EE_TEST_DATABASE_URL;
const blob = (n = 80) => randomBytes(n).toString('base64url');
const bytesOf = (b64) => Buffer.from(b64, 'base64url');
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const PASSKEY = 'cG9zdGdyZXMtcGFzc2tleS0x';

describe('getting back in, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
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

	/** A person with an identity, a phone and a laptop, one encrypted workspace and one passkey. */
	async function person() {
		const user = await prisma.user.create({ data: { email: `recovery-${randomUUID()}@example.test`, name: 'Test', passwordHash: 'x' } });
		createdUsers.push(user.id);
		const identity = await identityKeys.generateIdentityKey();
		await prisma.e2eeIdentity.create({ data: { userId: user.id, identityPublicKey: Buffer.from(identity.publicKey), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90) } });
		const phone = randomBytes(16).toString('hex');
		const laptop = randomBytes(16).toString('hex');
		for (const keyId of [phone, laptop]) {
			await prisma.e2eeDevice.create({ data: { userId: user.id, keyId, appDeviceId: keyId, encodedPublicKeys: randomBytes(1218), signature: randomBytes(66) } });
		}
		const workspaceId = await workspace(user.id);
		await prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId: user.id, recipient: 'recovery', epoch: 0, wrapped: randomBytes(80), senderUserId: user.id } });
		await prisma.userPasskey.create({ data: { userId: user.id, credentialId: PASSKEY, prfEnabled: true } });
		return { userId: user.id, identity, phone, laptop, workspaceId };
	}

	async function workspace(ownerUserId) {
		const ws = await prisma.workspace.create({ data: { name: `recovery-test-${randomUUID()}`, encrypted: true, ownerUserId } });
		createdWorkspaces.push(ws.id);
		return ws.id;
	}

	/** A new phrase from the person's phone, signed with their identity as a real device does. */
	async function newPhrase(who, generation = 0) {
		const raw = {
			generation,
			fromDeviceKeyId: who.phone,
			recoveryKit: blob(90),
			identityWrapped: blob(80),
			workspaces: [{ workspaceId: who.workspaceId, epoch: 0, wrapped: blob(80) }],
			deliveries: [{ deviceKeyId: who.laptop, sealed: blob(1250) }],
		};
		const change = {
			userId: who.userId,
			generation,
			fromDeviceKeyId: raw.fromDeviceKeyId,
			recoveryKit: bytesOf(raw.recoveryKit),
			identityWrapped: bytesOf(raw.identityWrapped),
			workspaces: raw.workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, wrapped: bytesOf(w.wrapped) })),
			deliveries: raw.deliveries.map((d) => ({ deviceKeyId: d.deviceKeyId, sealed: bytesOf(d.sealed) })),
			passkeyWrap: null,
		};
		raw.signature = b64(await signatures.signRecoveryChange(who.identity, change));
		return raw;
	}

	async function passkeyCopy(who, generation = 0) {
		const wrapped = blob(80);
		const signature = await signatures.signPasskeyWrap(who.identity, { userId: who.userId, credentialId: PASSKEY, generation, wrapped: bytesOf(wrapped) });
		return { generation, wrapped, signature: b64(signature) };
	}

	it("keeps the migration's checks", async () => {
		const who = await person();
		await assert.rejects(prisma.$executeRawUnsafe('UPDATE "e2ee_identity" SET "recovery_generation" = -1 WHERE "user_id" = $1::uuid', who.userId));
		await assert.rejects(prisma.e2eeRecoveryDelivery.create({ data: { userId: who.userId, deviceKeyId: 'NOT-HEX', generation: 1, sealed: randomBytes(1250) } }));
		await assert.rejects(prisma.e2eeRecoveryDelivery.create({ data: { userId: who.userId, deviceKeyId: who.laptop, generation: 0, sealed: randomBytes(1250) } }));
		await assert.rejects(prisma.e2eePasskeyWrap.create({ data: { userId: who.userId, credentialId: PASSKEY, generation: 0, wrapped: randomBytes(8) } }));
		// A copy for a passkey the person doesn't have: the foreign key refuses it.
		await assert.rejects(prisma.e2eePasskeyWrap.create({ data: { userId: who.userId, credentialId: 'bm8tc3VjaC1wYXNza2V5LTk5', generation: 0, wrapped: randomBytes(80) } }));
	});

	it("deletes a passkey's copy with the passkey", async () => {
		const who = await person();
		await recovery.putOwnPasskeyWrap(prisma, { userId: who.userId, credentialId: PASSKEY, raw: await passkeyCopy(who) });
		assert.equal(await prisma.e2eePasskeyWrap.count({ where: { userId: who.userId } }), 1);
		await prisma.userPasskey.deleteMany({ where: { userId: who.userId, credentialId: PASSKEY } });
		assert.equal(await prisma.e2eePasskeyWrap.count({ where: { userId: who.userId } }), 0);
	});

	it("doesn't count a deleted workspace waiting for the cleanup, and removes its copy under the old key", async () => {
		const who = await person();
		const deleted = await workspace(who.userId);
		await prisma.e2eeWorkspaceKey.create({ data: { workspaceId: deleted, userId: who.userId, recipient: 'recovery', epoch: 0, wrapped: randomBytes(80), senderUserId: who.userId } });
		await prisma.e2eeWorkspaceKey.create({ data: { workspaceId: deleted, userId: who.userId, recipient: who.phone, epoch: 0, wrapped: randomBytes(1250), senderUserId: who.userId } });
		await prisma.workspace.update({ where: { id: deleted }, data: { deletedAt: new Date() } });
		assert.deepEqual(await recovery.replaceRecovery(prisma, { userId: who.userId, raw: await newPhrase(who) }), { generation: 1 });
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: deleted, recipient: 'recovery' } }), 0);
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: deleted, recipient: who.phone } }), 1, "the device's own copy is the cleanup's");
	});

	it('gives two new phrases made at once exactly one winner', async () => {
		const who = await person();
		const [one, two] = [await newPhrase(who), await newPhrase(who)];
		const results = await Promise.allSettled([
			recovery.replaceRecovery(prisma, { userId: who.userId, raw: one }),
			recovery.replaceRecovery(prisma, { userId: who.userId, raw: two }),
		]);
		const won = results.filter((r) => r.status === 'fulfilled');
		const lost = results.filter((r) => r.status === 'rejected');
		assert.equal(won.length, 1);
		assert.equal(lost[0].reason.code, 'E2EE_RECOVERY_CHANGED');
		const winner = results[0].status === 'fulfilled' ? one : two;
		const identity = await prisma.e2eeIdentity.findUnique({ where: { userId: who.userId } });
		assert.equal(identity.recoveryGeneration, 1);
		assert.ok(Buffer.from(identity.recoveryKit).equals(Buffer.from(winner.recoveryKit, 'base64url')), "the winner's kit, whole");
		const row = await prisma.e2eeWorkspaceKey.findFirst({ where: { userId: who.userId, recipient: 'recovery' } });
		assert.ok(Buffer.from(row.wrapped).equals(Buffer.from(winner.workspaces[0].wrapped, 'base64url')), "and the winner's recovery copy, not a mix");
	});

	it('never lets a new phrase and a workspace being made at the same moment both succeed', async () => {
		for (let round = 0; round < 10; round += 1) {
			const who = await person();
			const late = await workspace(who.userId);
			const payload = e2ee.parseCreatePayload({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: who.phone, recoveryGeneration: 0 });
			const results = await Promise.allSettled([
				recovery.replaceRecovery(prisma, { userId: who.userId, raw: await newPhrase(who) }),
				prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: who.userId, workspaceId: late, payload })),
			]);
			const [phrase, create] = results;
			assert.ok(!(phrase.status === 'fulfilled' && create.status === 'fulfilled'), `round ${round}: both succeeded`);
			assert.ok(phrase.status === 'fulfilled' || create.status === 'fulfilled', `round ${round}: neither succeeded`);
			if (phrase.status === 'fulfilled') {
				assert.equal(create.reason.code, 'E2EE_RECOVERY_CHANGED');
				assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late } }), 0);
			} else {
				assert.equal(phrase.reason.code, 'E2EE_WORKSPACES_CHANGED');
				assert.equal((await prisma.e2eeIdentity.findUnique({ where: { userId: who.userId } })).recoveryGeneration, 0);
			}
		}
	});

	// The race above is won by the new phrase nearly every time (it takes the lock in its first
	// statement), so this forces the other order: the workspace's transaction holds the lock while the
	// new phrase arrives. Whether the phrase waits on the lock or starts after the commit, it must see
	// the new workspace and be refused, never seal everything but it.
	it('refuses a new phrase that started while a workspace was being made, once that workspace exists', async () => {
		const who = await person();
		const late = await workspace(who.userId);
		const payload = e2ee.parseCreatePayload({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: who.phone, recoveryGeneration: 0 });
		let phrase;
		await prisma.$transaction(async (tx) => {
			await e2ee.writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: who.userId, workspaceId: late, payload });
			phrase = recovery.replaceRecovery(prisma, { userId: who.userId, raw: await newPhrase(who) }).then(() => 'won', (error) => error.code);
			await new Promise((resolve) => setImmediate(resolve));
		});
		assert.equal(await phrase, 'E2EE_WORKSPACES_CHANGED');
		assert.equal((await prisma.e2eeIdentity.findUnique({ where: { userId: who.userId } })).recoveryGeneration, 0);
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late, recipient: 'recovery' } }), 1);
	});

	it("never leaves a passkey's copy under the old key", async () => {
		for (let round = 0; round < 10; round += 1) {
			const who = await person();
			await Promise.allSettled([
				recovery.putOwnPasskeyWrap(prisma, { userId: who.userId, credentialId: PASSKEY, raw: await passkeyCopy(who) }),
				recovery.replaceRecovery(prisma, { userId: who.userId, raw: await newPhrase(who) }),
			]);
			assert.equal(await prisma.e2eePasskeyWrap.count({ where: { userId: who.userId, generation: 0 } }), 0, `round ${round}`);
		}
	});
});
