'use strict';

// Start over on a REAL PostgreSQL (server/e2eeStartOver.js, plan decision 63).
// tests/e2ee-start-over.test.js covers the rules on stand-ins; these are what a stand-in can't prove:
// the migration's checks and foreign keys, Prisma taking the queries as written (a relation filter,
// a JSON column), and the races the identity row's lock is there for:
//   - a Start over and a workspace being made at once never leave a device's copy of a key behind;
//   - two restores at once, or a restore and a fresh setup, have exactly one winner;
//   - a move and a new recovery phrase at once never both succeed (the moved workspaces' recovery
//     copies would sit under the key the phrase just replaced).
//
// Skipped unless E2EE_TEST_DATABASE_URL names a THROWAWAY database with the migrations applied. It
// creates and deletes people and workspaces, so never point it at a real one. See
// tests/encrypted-relay-postgres.test.js for how to start one.

require('ts-node/register/transpile-only');

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const e2ee = require('../server/e2eeKeys');
const recovery = require('../server/e2eeRecovery');
const { createRateLimiter } = require('../server/rateLimit');
const { forgetEmptyArchive, listOwnArchives, moveArchive, restoreArchive, startOver } = require('../server/e2eeStartOver');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const archiveSignatures = require('../src/core/crypto/archiveSignatures.ts');
const recoverySignatures = require('../src/core/crypto/recoverySignatures.ts');

const url = process.env.E2EE_TEST_DATABASE_URL;
const PASSWORD = 'correct horse battery staple';
const PASSKEY = 'c3RhcnQtb3Zlci1wYXNza2V5';
const blob = (n = 80) => randomBytes(n).toString('base64url');
const bytesOf = (b64) => Buffer.from(b64, 'base64url');
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const hexId = () => randomBytes(16).toString('hex');
const sorted = (list) => [...list].sort();

describe('Start over, on PostgreSQL', { skip: !url && 'set E2EE_TEST_DATABASE_URL to a throwaway database' }, () => {
	let prisma;
	let passwordHash;
	const createdUsers = [];
	const createdWorkspaces = [];

	before(() => {
		const { PrismaClient } = require('@prisma/client');
		prisma = new PrismaClient({ datasources: { db: { url } } });
		passwordHash = bcrypt.hashSync(PASSWORD, 4);
	});

	after(async () => {
		if (!prisma) return;
		await prisma.workspace.deleteMany({ where: { id: { in: createdWorkspaces } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
		await prisma.$disconnect();
	});

	async function device(userId, keyId, extra = {}) {
		await prisma.e2eeDevice.create({ data: { userId, keyId, appDeviceId: keyId, encodedPublicKeys: randomBytes(1218), signature: randomBytes(66), ...extra } });
	}

	async function workspace(userId, { encrypted = true } = {}) {
		const ws = await prisma.workspace.create({ data: { name: `start-over-test-${randomUUID()}`, encrypted, ownerUserId: userId } });
		createdWorkspaces.push(ws.id);
		await prisma.workspaceMember.create({ data: { userId, workspaceId: ws.id, role: 'OWNER' } });
		return ws.id;
	}

	/** Someone with an identity, a phone, a laptop, a removed tablet, two encrypted workspaces and a passkey's copy. */
	async function person() {
		const user = await prisma.user.create({ data: { email: `start-over-${randomUUID()}@example.test`, name: 'Test', passwordHash } });
		createdUsers.push(user.id);
		const identity = await identityKeys.generateIdentityKey();
		await prisma.e2eeIdentity.create({ data: { userId: user.id, identityPublicKey: Buffer.from(identity.publicKey), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90) } });
		const phone = hexId();
		const laptop = hexId();
		const removed = hexId();
		await device(user.id, phone);
		await device(user.id, laptop);
		await device(user.id, removed, { revokedAt: new Date(), revocationSignature: randomBytes(64) });
		const workspaces = [await workspace(user.id), await workspace(user.id)];
		for (const workspaceId of workspaces) {
			await prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId: user.id, recipient: 'recovery', epoch: 0, wrapped: randomBytes(80), senderUserId: user.id } });
			await prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId: user.id, recipient: phone, epoch: 0, wrapped: randomBytes(1250), senderUserId: user.id } });
		}
		await prisma.userPasskey.create({ data: { userId: user.id, credentialId: PASSKEY, prfEnabled: true } });
		await prisma.e2eePasskeyWrap.create({ data: { userId: user.id, credentialId: PASSKEY, generation: 0, wrapped: randomBytes(80) } });
		return { userId: user.id, identity, phone, laptop, removed, workspaces };
	}

	const start = (who) => startOver(prisma, { userId: who.userId, password: PASSWORD, limiter: createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 }) });

	/** Encryption set up afresh after a start over: a new identity and one device. */
	async function setUpAfresh(who) {
		const identity = await identityKeys.generateIdentityKey();
		await prisma.e2eeIdentity.create({ data: { userId: who.userId, identityPublicKey: Buffer.from(identity.publicKey), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90) } });
		const keyId = hexId();
		await device(who.userId, keyId);
		return { identity, keyId };
	}

	async function restoreBody(who, archiveId) {
		return { signature: b64(await archiveSignatures.signArchiveRestore(who.identity, { userId: who.userId, archiveId })) };
	}

	/** What a current device sends to move the locked workspaces: signed by the old identity and the new one. */
	async function moveBody(who, archiveId, fresh, generation = 0) {
		const raw = {
			generation,
			fromDeviceKeyId: fresh.keyId,
			workspaces: who.workspaces.map((workspaceId) => ({ workspaceId, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) })),
		};
		const move = {
			userId: who.userId,
			archiveId,
			generation,
			fromDeviceKeyId: fresh.keyId,
			identityPublicKey: fresh.identity.publicKey,
			workspaces: raw.workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, recoveryWrap: bytesOf(w.recoveryWrap), deviceWrap: bytesOf(w.deviceWrap) })),
		};
		raw.oldSignature = b64(await archiveSignatures.signArchiveMove(who.identity, move));
		raw.signature = b64(await archiveSignatures.signArchiveMove(fresh.identity, move));
		return raw;
	}

	/** A new recovery phrase from the fresh setup's one device: no workspace of its own, none to deliver to. */
	async function newPhrase(who, fresh, generation = 0) {
		const raw = { generation, fromDeviceKeyId: fresh.keyId, recoveryKit: blob(90), identityWrapped: blob(80), workspaces: [], deliveries: [] };
		const change = { userId: who.userId, generation, fromDeviceKeyId: fresh.keyId, recoveryKit: bytesOf(raw.recoveryKit), identityWrapped: bytesOf(raw.identityWrapped), workspaces: [], deliveries: [], passkeyWrap: null };
		raw.signature = b64(await recoverySignatures.signRecoveryChange(fresh.identity, change));
		return raw;
	}

	const lockOf = async (workspaceId) => (await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { e2eeLockedArchiveId: true } })).e2eeLockedArchiveId;
	const deviceCopies = (userId) => prisma.e2eeWorkspaceKey.count({ where: { userId, recipient: { not: 'recovery' } } });

	it("keeps the migration's checks and foreign keys", async () => {
		const who = await person();
		const ordinary = await workspace(who.userId, { encrypted: false });
		const archive = await prisma.e2eeIdentityArchive.create({ data: { userId: who.userId, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90), recoveryGeneration: 0 } });
		// Only an encrypted workspace has keys to be locked away from.
		await assert.rejects(prisma.workspace.update({ where: { id: ordinary }, data: { e2eeLockedArchiveId: archive.id } }));
		await assert.rejects(prisma.e2eeIdentityArchive.create({ data: { userId: who.userId, identityPublicKey: randomBytes(31), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90), recoveryGeneration: 0 } }));
		await assert.rejects(prisma.e2eeIdentityArchive.create({ data: { userId: who.userId, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(8), recoveryKit: randomBytes(90), recoveryGeneration: 0 } }));
		await assert.rejects(prisma.e2eeIdentityArchive.create({ data: { userId: who.userId, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90), recoveryGeneration: -1 } }));
		await assert.rejects(prisma.e2eeIdentityArchive.create({ data: { userId: who.userId, identityPublicKey: randomBytes(32), identityWrapped: randomBytes(80), recoveryKit: randomBytes(90), recoveryGeneration: 0, devices: { not: 'a list' } } }));
		// Deleting a copy a workspace still points at lets the workspace go rather than failing (the
		// server never does it to a live one: forgetEmptyArchive checks first).
		await prisma.workspace.update({ where: { id: who.workspaces[0] }, data: { e2eeLockedArchiveId: archive.id } });
		await prisma.e2eeIdentityArchive.delete({ where: { id: archive.id } });
		assert.equal(await lockOf(who.workspaces[0]), null);
	});

	it('starts over in one go: an archive, both workspaces locked, recovery copies kept, devices and their copies gone', async () => {
		const who = await person();
		const result = await start(who);
		assert.equal(result.status, 200);
		assert.deepEqual(sorted(result.body.lockedWorkspaceIds), sorted(who.workspaces));
		const { archiveId } = result.body;

		assert.equal(await prisma.e2eeIdentity.count({ where: { userId: who.userId } }), 0);
		const archive = await prisma.e2eeIdentityArchive.findUnique({ where: { id: archiveId } });
		assert.ok(Buffer.from(archive.identityPublicKey).equals(Buffer.from(who.identity.publicKey)));
		assert.deepEqual(sorted(archive.devices.map((d) => d.keyId)), sorted([who.phone, who.laptop]), 'the live devices, not the removed one');
		for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), archiveId);

		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { userId: who.userId, recipient: 'recovery' } }), 2);
		assert.equal(await deviceCopies(who.userId), 0);
		const devices = await prisma.e2eeDevice.findMany({ where: { userId: who.userId } });
		assert.deepEqual(devices.map((d) => d.keyId), [who.removed], 'only the removed device is left, still removed');
		assert.ok(devices[0].revokedAt);
		assert.equal(await prisma.e2eePasskeyWrap.count({ where: { userId: who.userId } }), 0, "the passkey's copy goes with the identity");
		assert.equal(await prisma.userPasskey.count({ where: { userId: who.userId } }), 1, 'the passkey itself still unlocks the app');

		const listing = await listOwnArchives(prisma, who.userId);
		assert.equal(listing.currentIdentity, false);
		assert.equal(listing.archives.length, 1);
		assert.deepEqual(sorted(listing.archives[0].workspaces.map((w) => w.workspaceId)), sorted(who.workspaces));
		for (const w of listing.archives[0].workspaces) assert.equal(w.keys.length, 1);
	});

	it('restores with the old keys: identity and devices back, workspaces open, archive gone, and only once', async () => {
		const who = await person();
		const { body } = await start(who);
		const raw = await restoreBody(who, body.archiveId);
		const restored = await restoreArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw });
		assert.deepEqual(sorted(restored.workspaceIds), sorted(who.workspaces));
		const identity = await prisma.e2eeIdentity.findUnique({ where: { userId: who.userId } });
		assert.ok(Buffer.from(identity.identityPublicKey).equals(Buffer.from(who.identity.publicKey)));
		const live = await prisma.e2eeDevice.findMany({ where: { userId: who.userId, revokedAt: null } });
		assert.deepEqual(sorted(live.map((d) => d.keyId)), sorted([who.phone, who.laptop]));
		assert.equal(await prisma.e2eeDevice.count({ where: { userId: who.userId, keyId: who.removed, revokedAt: { not: null } } }), 1);
		for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), null);
		assert.equal(await prisma.e2eeIdentityArchive.count({ where: { userId: who.userId } }), 0);
		await assert.rejects(restoreArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw }), (error) => error.code === 'E2EE_NO_ARCHIVE');
	});

	it('moves to the new keys after a fresh setup, every workspace at once', async () => {
		const who = await person();
		const { body } = await start(who);
		const fresh = await setUpAfresh(who);
		const raw = await moveBody(who, body.archiveId, fresh);
		const moved = await moveArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw });
		assert.deepEqual(sorted(moved.workspaceIds), sorted(who.workspaces));
		for (const sent of raw.workspaces) {
			const rows = await prisma.e2eeWorkspaceKey.findMany({ where: { userId: who.userId, workspaceId: sent.workspaceId } });
			assert.equal(b64(rows.find((row) => row.recipient === 'recovery').wrapped), sent.recoveryWrap);
			assert.equal(b64(rows.find((row) => row.recipient === fresh.keyId).wrapped), sent.deviceWrap);
			assert.equal(await lockOf(sent.workspaceId), null);
		}
		assert.equal(await prisma.e2eeIdentityArchive.count({ where: { userId: who.userId } }), 0);
	});

	it('gives two restores at once exactly one winner, with one identity and no doubled devices', async () => {
		for (let round = 0; round < 5; round += 1) {
			const who = await person();
			const { body } = await start(who);
			const raw = await restoreBody(who, body.archiveId);
			const results = await Promise.allSettled([
				restoreArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw }),
				restoreArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw }),
			]);
			const won = results.filter((r) => r.status === 'fulfilled');
			const lost = results.filter((r) => r.status === 'rejected');
			assert.equal(won.length, 1, `round ${round}: ${lost.map((r) => r.reason?.code || r.reason?.message).join(', ')}`);
			assert.ok(['E2EE_NO_ARCHIVE', 'E2EE_IDENTITY_EXISTS'].includes(lost[0].reason.code), `round ${round}: ${lost[0].reason.code || lost[0].reason.message}`);
			assert.equal(await prisma.e2eeDevice.count({ where: { userId: who.userId, revokedAt: null } }), 2, `round ${round}`);
			for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), null, `round ${round}`);
		}
	});

	it('never lets a restore and a fresh setup both win, and a lost restore changes nothing', async () => {
		for (let round = 0; round < 5; round += 1) {
			const who = await person();
			const { body } = await start(who);
			const raw = await restoreBody(who, body.archiveId);
			const results = await Promise.allSettled([
				restoreArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw }),
				setUpAfresh(who),
			]);
			const [restore, setup] = results;
			assert.ok(!(restore.status === 'fulfilled' && setup.status === 'fulfilled'), `round ${round}: both succeeded`);
			assert.ok(restore.status === 'fulfilled' || setup.status === 'fulfilled', `round ${round}: neither succeeded`);
			assert.equal(await prisma.e2eeIdentity.count({ where: { userId: who.userId } }), 1);
			if (setup.status === 'fulfilled') {
				assert.equal(restore.reason.code, 'E2EE_IDENTITY_EXISTS', `round ${round}`);
				for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), body.archiveId, `round ${round}: still locked`);
				assert.equal(await prisma.e2eeIdentityArchive.count({ where: { id: body.archiveId } }), 1, `round ${round}: the archive is kept`);
				assert.equal(await prisma.e2eeDevice.count({ where: { userId: who.userId, keyId: { in: [who.phone, who.laptop] } } }), 0, `round ${round}: no old device came back`);
			}
		}
	});

	it('never leaves a device copy behind when a workspace is being made at the moment of Start over', async () => {
		for (let round = 0; round < 10; round += 1) {
			const who = await person();
			const late = await workspace(who.userId);
			const payload = e2ee.parseCreatePayload({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: who.phone, recoveryGeneration: 0 });
			const [over, create] = await Promise.allSettled([
				start(who),
				prisma.$transaction((tx) => e2ee.writeWorkspaceKeys(tx, { userId: who.userId, workspaceId: late, payload })),
			]);
			assert.equal(over.status, 'fulfilled', `round ${round}: ${over.reason?.message}`);
			assert.equal(over.value.status, 200, `round ${round}`);
			assert.equal(await deviceCopies(who.userId), 0, `round ${round}: a device copy outlived its device`);
			assert.equal(await lockOf(late), over.value.body.archiveId, `round ${round}: the new one is locked with the rest`);
			if (create.status === 'fulfilled') {
				assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late, recipient: 'recovery' } }), 1, `round ${round}`);
			} else {
				assert.ok(['E2EE_NO_IDENTITY', 'E2EE_RECOVERY_CHANGED'].includes(create.reason.code), `round ${round}: ${create.reason.code || create.reason.message}`);
				assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late } }), 0, `round ${round}`);
			}
		}
	});

	/** The Postgres session a transaction runs on, to see who it is blocking. */
	async function sessionOf(tx) {
		const [row] = await tx.$queryRawUnsafe('SELECT pg_backend_pid() AS pid');
		return row.pid;
	}

	/**
	 * Resolves once `count` sessions are waiting behind the session `holder`, read from Postgres itself
	 * (no timer stands in for it: Start over checks the password before its transaction begins, so "a
	 * moment later" says nothing about where it is). Only waiters in this holder's queue count, so other
	 * test files running at the same time can't satisfy it. The queue is followed all the way: a second
	 * session waiting for the same row is blocked by the first waiter, not by the holder. Fails after
	 * 10 s rather than hang.
	 */
	async function waitersBehind(holder, count) {
		const deadline = Date.now() + 10_000;
		for (;;) {
			const [row] = await prisma.$queryRawUnsafe(`
				WITH RECURSIVE queue(pid) AS (
					SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))
					UNION
					SELECT a.pid FROM pg_stat_activity a JOIN queue q ON q.pid = ANY(pg_blocking_pids(a.pid))
				)
				SELECT count(*)::int AS n FROM queue`, holder);
			if (row.n >= count) return;
			if (Date.now() > deadline) throw new Error(`expected ${count} session(s) waiting behind ${holder}, saw ${row.n}`);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}

	// The race above rarely overlaps (Start over checks the password first, so the workspace's short
	// transaction is usually done by then). These two force each order. First: the workspace's
	// transaction holds the identity row while Start over arrives. Start over must wait for it, then
	// see the new device copy and take it too; without its lock it would miss the copy, uncommitted
	// when it looked, and leave it behind.
	it('waits for a workspace being made, then locks it with the rest', async () => {
		const who = await person();
		const late = await workspace(who.userId);
		const payload = e2ee.parseCreatePayload({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: who.phone, recoveryGeneration: 0 });
		let over;
		await prisma.$transaction(async (tx) => {
			await e2ee.writeWorkspaceKeys(tx, { userId: who.userId, workspaceId: late, payload });
			const holder = await sessionOf(tx);
			over = start(who);
			await waitersBehind(holder, 1);
		}, { timeout: 20_000 });
		const result = await over;
		assert.equal(result.status, 200);
		assert.ok(result.body.lockedWorkspaceIds.includes(late));
		assert.equal(await lockOf(late), result.body.archiveId);
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late, recipient: 'recovery' } }), 1);
		assert.equal(await deviceCopies(who.userId), 0);
	});

	// The other order: Start over gets the identity row first and a workspace being made queues behind
	// it. (A third transaction holds the row until both are waiting, so the order isn't left to luck;
	// Postgres hands a row lock to its waiters first come, first served.) The workspace must then be
	// refused, not given keys under an identity that's gone.
	it('refuses a workspace being made once Start over has the identity', async () => {
		const who = await person();
		const late = await workspace(who.userId);
		const payload = e2ee.parseCreatePayload({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: who.phone, recoveryGeneration: 0 });
		let over;
		let create;
		await prisma.$transaction(async (tx) => {
			await tx.e2eeIdentity.updateMany({ where: { userId: who.userId }, data: { recoveryGeneration: { increment: 0 } } });
			const holder = await sessionOf(tx);
			over = start(who);
			await waitersBehind(holder, 1);
			create = prisma.$transaction((other) => e2ee.writeWorkspaceKeys(other, { userId: who.userId, workspaceId: late, payload }), { timeout: 20_000 })
				.then(() => 'made', (error) => error.code || error.message);
			await waitersBehind(holder, 2);
		}, { timeout: 20_000 });
		const result = await over;
		assert.equal(result.status, 200);
		assert.ok(['E2EE_NO_IDENTITY', 'E2EE_RECOVERY_CHANGED'].includes(await create), `the workspace got: ${await create}`);
		assert.equal(await prisma.e2eeWorkspaceKey.count({ where: { workspaceId: late } }), 0, 'no key under an identity that is gone');
		assert.equal(await lockOf(late), result.body.archiveId, 'and it is locked with the rest');
		assert.equal(await deviceCopies(who.userId), 0);
	});

	it('never lets a move and a new recovery phrase both succeed', async () => {
		for (let round = 0; round < 5; round += 1) {
			const who = await person();
			const { body } = await start(who);
			const fresh = await setUpAfresh(who);
			const [move, phrase] = await Promise.allSettled([
				moveArchive(prisma, { userId: who.userId, archiveId: body.archiveId, raw: await moveBody(who, body.archiveId, fresh) }),
				recovery.replaceRecovery(prisma, { userId: who.userId, raw: await newPhrase(who, fresh) }),
			]);
			assert.ok(!(move.status === 'fulfilled' && phrase.status === 'fulfilled'), `round ${round}: both succeeded`);
			assert.ok(move.status === 'fulfilled' || phrase.status === 'fulfilled', `round ${round}: neither succeeded: ${move.reason?.code} ${phrase.reason?.code}`);
			const generation = (await prisma.e2eeIdentity.findUnique({ where: { userId: who.userId } })).recoveryGeneration;
			if (move.status === 'fulfilled') {
				assert.equal(phrase.reason.code, 'E2EE_WORKSPACES_CHANGED', `round ${round}`);
				assert.equal(generation, 0, `round ${round}`);
			} else {
				assert.equal(move.reason.code, 'E2EE_RECOVERY_CHANGED', `round ${round}`);
				assert.equal(generation, 1, `round ${round}`);
				for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), body.archiveId, `round ${round}: still locked`);
			}
		}
	});

	it('forgets an archive once nothing live points at it', async () => {
		const who = await person();
		const { body } = await start(who);
		assert.equal(await forgetEmptyArchive(prisma, body.archiveId), false);
		assert.equal(await prisma.e2eeIdentityArchive.count({ where: { id: body.archiveId } }), 1);
		await prisma.workspace.updateMany({ where: { id: { in: who.workspaces } }, data: { deletedAt: new Date() } });
		assert.equal(await forgetEmptyArchive(prisma, body.archiveId), true);
		assert.equal(await prisma.e2eeIdentityArchive.count({ where: { id: body.archiveId } }), 0);
		for (const workspaceId of who.workspaces) assert.equal(await lockOf(workspaceId), null, 'the deleted ones let go of it');
	});
});
