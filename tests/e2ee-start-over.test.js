'use strict';

// Start over keeps the encrypted workspaces locked, and finding the old phrase opens them again
// (server/e2eeStartOver.js, plan decision 63). On the stand-in database (tests/helpers/e2eeDb.js);
// tests/e2ee-start-over-postgres.test.js runs the parts a stand-in can't prove on a real one.
//
// What these hold it to:
//   - Start over takes the password, counts against the first-setup password's five tries, and
//     destroys nothing: every recovery copy stays, removed devices stay removed.
//   - Opening an archive again takes a signature by the OLD identity (and, for a move, the current
//     one too), so a stolen session can't overwrite a locked workspace's only key with junk.
//   - A new recovery phrase neither asks for nor touches a locked workspace's copy.

require('ts-node/register/transpile-only');

const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { makeDb } = require('./helpers/e2eeDb');
const { createRateLimiter } = require('../server/rateLimit');
const { forgetEmptyArchive, listOwnArchives, moveArchive, restoreArchive, startOver } = require('../server/e2eeStartOver');
const { replaceRecovery } = require('../server/e2eeRecovery');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const archiveSignatures = require('../src/core/crypto/archiveSignatures.ts');
const recoverySignatures = require('../src/core/crypto/recoverySignatures.ts');

const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE = '22222222-2222-4222-8222-222222222222';
const FAMILY = '33333333-3333-4333-8333-333333333333';
const WORK = '44444444-4444-4444-8444-444444444444';
const GROCERIES = '55555555-5555-4555-8555-555555555555';
const THEIRS = '66666666-6666-4666-8666-666666666666';
const PHONE = 'a'.repeat(32);
const LAPTOP = 'b'.repeat(32);
const STOLEN = 'c'.repeat(32);
const NEW_PHONE = 'd'.repeat(32);
const PASSWORD = 'correct horse battery staple';

const blob = (n = 80) => crypto.randomBytes(n).toString('base64url');
const bytesOf = (b64) => Buffer.from(b64, 'base64url');
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

async function rejectsWith(promise, code) {
	await assert.rejects(promise, (error) => {
		assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
		return true;
	});
}

let oldIdentity;
let newIdentity;
let strangerIdentity;
let passwordHash;
let db;
let limiter;

before(async () => {
	oldIdentity = await identityKeys.generateIdentityKey();
	newIdentity = await identityKeys.generateIdentityKey();
	strangerIdentity = await identityKeys.generateIdentityKey();
	passwordHash = bcrypt.hashSync(PASSWORD, 4);
});

async function addDevice(userId, keyId, extra = {}) {
	await db.e2eeDevice.create({ data: { userId, keyId, appDeviceId: `app-${keyId.slice(0, 4)}`, knownDeviceId: `browser-${keyId.slice(0, 4)}`, encodedPublicKeys: crypto.randomBytes(1218), signature: crypto.randomBytes(66), ...extra } });
}

async function addEncryptedWorkspace(workspaceId, userId = ME) {
	await db.workspace.create({ data: { id: workspaceId, encrypted: true } });
	await db.workspaceMember.create({ data: { userId, workspaceId, role: 'OWNER' } });
	await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: 'recovery', epoch: 0, wrapped: crypto.randomBytes(80), senderUserId: userId } });
	await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: PHONE, epoch: 0, wrapped: crypto.randomBytes(1250), senderUserId: userId } });
}

beforeEach(async () => {
	db = makeDb();
	limiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
	await db.user.create({ data: { id: ME, passwordHash } });
	await db.user.create({ data: { id: SOMEONE, passwordHash } });
	await db.e2eeIdentity.create({ data: { userId: ME, identityPublicKey: Buffer.from(oldIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90), recoveryGeneration: 2 } });
	await addDevice(ME, PHONE);
	await addDevice(ME, LAPTOP);
	// A phone they removed once: it must stay removed through all of this.
	await addDevice(ME, STOLEN, { revokedAt: new Date('2026-12-01T00:00:00Z'), revocationSignature: crypto.randomBytes(66) });
	await addEncryptedWorkspace(FAMILY);
	await addEncryptedWorkspace(WORK);
	// An ordinary workspace: nothing here is about it.
	await db.workspace.create({ data: { id: GROCERIES, encrypted: false } });
	await db.workspaceMember.create({ data: { userId: ME, workspaceId: GROCERIES, role: 'OWNER' } });
	await db.e2eePasskeyWrap.create({ data: { userId: ME, credentialId: 'bXktcGFzc2tleS0xMjM0NTY', generation: 2, wrapped: crypto.randomBytes(80) } });
	await db.e2eeRecoveryDelivery.create({ data: { userId: ME, deviceKeyId: LAPTOP, generation: 2, sealed: crypto.randomBytes(1250) } });
	await db.e2eePairingSession.create({ data: { id: crypto.randomUUID(), userId: ME, joinerTokenHash: crypto.randomBytes(32), expiresAt: new Date(Date.now() + 60_000) } });
	// Somebody else's encryption, which none of this may touch.
	await db.e2eeIdentity.create({ data: { userId: SOMEONE, identityPublicKey: Buffer.from(strangerIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90) } });
	await addEncryptedWorkspace(THEIRS, SOMEONE);
});

const start = (overrides = {}) => startOver(db, { userId: ME, password: PASSWORD, limiter, ...overrides });

/** Everything Start over could touch, to show a refusal touched none of it. */
async function snapshot() {
	return JSON.stringify({
		identity: [...db.e2eeIdentity.rows.values()],
		devices: [...db.e2eeDevice.rows.values()],
		keys: [...db.e2eeWorkspaceKey.rows.values()],
		workspaces: [...db.workspace.rows.values()],
		archives: [...db.e2eeIdentityArchive.rows.values()],
		wraps: [...db.e2eePasskeyWrap.rows.values()],
		deliveries: [...db.e2eeRecoveryDelivery.rows.values()],
		sessions: [...db.e2eePairingSession.rows.values()],
	});
}

describe('Start over', () => {
	it('takes the account password, and a wrong one changes nothing', async () => {
		const before = await snapshot();
		const wrong = await start({ password: 'not it' });
		assert.equal(wrong.status, 403);
		assert.equal(wrong.body.code, 'PASSWORD_WRONG');
		const none = await start({ password: '' });
		assert.equal(none.body.code, 'PASSWORD_WRONG');
		const notText = await start({ password: { toString: () => PASSWORD } });
		assert.equal(notText.body.code, 'PASSWORD_WRONG');
		assert.equal(await snapshot(), before);
	});

	it('shares the first-setup password limit: five tries, then a wait, the right password included', async () => {
		for (let i = 0; i < 5; i += 1) assert.equal((await start({ password: 'guess' })).status, 403);
		const blocked = await start();
		assert.equal(blocked.status, 429);
		assert.equal(blocked.body.code, 'TOO_MANY_REQUESTS');
		assert.ok(Number(blocked.headers['Retry-After']) > 0);
		assert.ok(db.e2eeIdentity.rows.has(ME), 'nothing happened');
	});

	it('refuses a switched-off account', async () => {
		db.user.rows.get(ME).disabled = true;
		const result = await start();
		assert.equal(result.status, 403);
		assert.equal(result.body.code, 'ACCOUNT_DISABLED');
		assert.ok(db.e2eeIdentity.rows.has(ME));
	});

	it('with nothing set up, says so', async () => {
		await db.e2eeIdentity.delete({ where: { userId: ME } });
		await rejectsWith(start(), 'E2EE_NO_IDENTITY');
	});

	it('refuses while an encrypted workspace has someone else in it, and changes nothing', async () => {
		await db.workspaceMember.create({ data: { userId: SOMEONE, workspaceId: FAMILY, role: 'EDITOR' } });
		const before = await snapshot();
		await rejectsWith(start(), 'E2EE_SHARED_ENCRYPTED');
		assert.equal(await snapshot(), before);
	});

	it('keeps the identity in an archive and locks every encrypted workspace under it', async () => {
		const original = { ...db.e2eeIdentity.rows.get(ME) };
		const result = await start();
		assert.equal(result.status, 200);
		assert.deepEqual([...result.lockedWorkspaceIds].sort(), [FAMILY, WORK]);
		assert.equal(db.e2eeIdentity.rows.has(ME), false, 'set up afresh from here');

		const [archive] = [...db.e2eeIdentityArchive.rows.values()];
		assert.equal(result.body.archiveId, archive.id);
		assert.equal(archive.userId, ME);
		assert.ok(Buffer.from(archive.identityPublicKey).equals(Buffer.from(original.identityPublicKey)));
		assert.ok(Buffer.from(archive.identityWrapped).equals(Buffer.from(original.identityWrapped)));
		assert.ok(Buffer.from(archive.recoveryKit).equals(Buffer.from(original.recoveryKit)));
		assert.equal(archive.recoveryGeneration, 2);
		assert.deepEqual(archive.devices.map((device) => device.keyId).sort(), [LAPTOP, PHONE].sort(), 'the removed phone is not one to bring back');

		assert.equal(db.workspace.rows.get(FAMILY).e2eeLockedArchiveId, archive.id);
		assert.equal(db.workspace.rows.get(WORK).e2eeLockedArchiveId, archive.id);
		assert.equal(db.workspace.rows.get(GROCERIES).e2eeLockedArchiveId, null, 'ordinary workspaces are not touched');
		assert.equal(db.workspace.rows.get(THEIRS).e2eeLockedArchiveId, null, "somebody else's are not touched");
	});

	it('destroys no key: the recovery copies stay, the devices and their copies go, removed devices stay removed', async () => {
		const recoveryBefore = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.userId === ME && row.recipient === 'recovery').map((row) => b64(row.wrapped)).sort();
		await start();
		const mine = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.userId === ME);
		assert.deepEqual(mine.map((row) => row.recipient), ['recovery', 'recovery']);
		assert.deepEqual(mine.map((row) => b64(row.wrapped)).sort(), recoveryBefore, 'byte for byte');
		const devices = [...db.e2eeDevice.rows.values()].filter((row) => row.userId === ME);
		assert.deepEqual(devices.map((row) => row.keyId), [STOLEN], 'only the removed one, still removed');
		assert.ok(devices[0].revokedAt);
		assert.equal([...db.e2eePasskeyWrap.rows.values()].filter((row) => row.userId === ME).length, 0);
		assert.equal([...db.e2eeRecoveryDelivery.rows.values()].filter((row) => row.userId === ME).length, 0);
		assert.equal([...db.e2eePairingSession.rows.values()].filter((row) => row.userId === ME).length, 0);
		// Somebody else's encryption is exactly as it was.
		assert.ok(db.e2eeIdentity.rows.has(SOMEONE));
		assert.equal([...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.userId === SOMEONE).length, 2);
	});

	it('a second start over leaves the first one\'s workspaces waiting for the first phrase', async () => {
		const first = await start();
		await db.e2eeIdentity.create({ data: { userId: ME, identityPublicKey: Buffer.from(newIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90) } });
		const BOOKS = '77777777-7777-4777-8777-777777777777';
		await addEncryptedWorkspace(BOOKS);
		const second = await start();
		assert.deepEqual(second.lockedWorkspaceIds, [BOOKS]);
		assert.equal(db.workspace.rows.get(FAMILY).e2eeLockedArchiveId, first.body.archiveId);
		assert.equal(db.workspace.rows.get(BOOKS).e2eeLockedArchiveId, second.body.archiveId);
		assert.notEqual(first.body.archiveId, second.body.archiveId);
	});

	it('with no encrypted workspace to lock, keeps no archive', async () => {
		for (const id of [FAMILY, WORK]) db.workspace.rows.get(id).deletedAt = new Date();
		const result = await start();
		assert.equal(result.status, 200);
		assert.equal(result.body.archiveId, null);
		assert.equal(db.e2eeIdentityArchive.rows.size, 0);
		assert.equal(db.e2eeIdentity.rows.has(ME), false);
	});
});

describe('the list of locked workspaces', () => {
	it('gives each archive, its old kit and its live workspaces\' recovery copies, and nobody else\'s', async () => {
		const result = await start();
		db.workspace.rows.get(WORK).deletedAt = new Date();
		const listed = await listOwnArchives(db, ME);
		assert.equal(listed.currentIdentity, false);
		assert.equal(listed.archives.length, 1);
		const [archive] = listed.archives;
		assert.equal(archive.id, result.body.archiveId);
		assert.equal(archive.recoveryGeneration, 2);
		assert.equal(bytesOf(archive.identityPublicKey).length, 32);
		assert.deepEqual(archive.workspaces.map((w) => w.workspaceId), [FAMILY], 'a deleted one is not listed');
		const recovery = [...db.e2eeWorkspaceKey.rows.values()].find((row) => row.workspaceId === FAMILY && row.userId === ME);
		assert.deepEqual(archive.workspaces[0].keys, [{ epoch: 0, wrapped: b64(recovery.wrapped) }]);
		assert.deepEqual(await listOwnArchives(db, SOMEONE), { currentIdentity: true, archives: [] });
	});

	it('leaves out an archive with nothing live left in it', async () => {
		await start();
		for (const id of [FAMILY, WORK]) db.workspace.rows.get(id).deletedAt = new Date();
		assert.deepEqual((await listOwnArchives(db, ME)).archives, []);
	});
});

async function restoreBody(archiveId, { identity = oldIdentity, userId = ME, signedArchiveId = archiveId } = {}) {
	return { signature: b64(await archiveSignatures.signArchiveRestore(identity, { userId, archiveId: signedArchiveId })) };
}

describe('finding the old phrase, with nothing set up since', () => {
	it('puts the identity back as it was, its devices too, and opens the workspaces', async () => {
		const original = { ...db.e2eeIdentity.rows.get(ME) };
		const { body } = await start();
		const result = await restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw: await restoreBody(body.archiveId) });
		assert.deepEqual([...result.workspaceIds].sort(), [FAMILY, WORK]);
		const identity = db.e2eeIdentity.rows.get(ME);
		for (const field of ['identityPublicKey', 'identityWrapped', 'recoveryKit']) assert.ok(Buffer.from(identity[field]).equals(Buffer.from(original[field])), field);
		assert.equal(identity.recoveryGeneration, 2, 'the same phrase, the same count');
		const devices = [...db.e2eeDevice.rows.values()].filter((row) => row.userId === ME);
		assert.deepEqual(devices.map((row) => row.keyId).sort(), [LAPTOP, PHONE, STOLEN].sort());
		assert.ok(devices.find((row) => row.keyId === STOLEN).revokedAt, 'the removed phone is still removed');
		assert.equal(devices.find((row) => row.keyId === PHONE).revokedAt, null);
		assert.equal(db.workspace.rows.get(FAMILY).e2eeLockedArchiveId, null);
		assert.equal(db.e2eeIdentityArchive.rows.size, 0);
	});

	it('refuses a signature by any other key, for another archive or for somebody else', async () => {
		const { body } = await start();
		const before = await snapshot();
		for (const raw of [
			await restoreBody(body.archiveId, { identity: newIdentity }),
			await restoreBody(body.archiveId, { identity: strangerIdentity }),
			await restoreBody(body.archiveId, { signedArchiveId: crypto.randomUUID() }),
			await restoreBody(body.archiveId, { userId: SOMEONE }),
			{ signature: blob(66) },
		]) {
			await rejectsWith(restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw }), 'E2EE_BAD_SIGNATURE');
		}
		await rejectsWith(restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw: {} }), 'E2EE_INVALID');
		assert.equal(await snapshot(), before);
	});

	it("is somebody else's archive: gone, as if it didn't exist", async () => {
		const { body } = await start();
		await rejectsWith(restoreArchive(db, { userId: SOMEONE, archiveId: body.archiveId, raw: await restoreBody(body.archiveId, { userId: SOMEONE }) }), 'E2EE_NO_ARCHIVE');
		await rejectsWith(restoreArchive(db, { userId: ME, archiveId: 'not-an-id', raw: await restoreBody(body.archiveId) }), 'E2EE_NO_ARCHIVE');
	});

	it('works once: the same request again finds nothing', async () => {
		const { body } = await start();
		const raw = await restoreBody(body.archiveId);
		await restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw });
		await rejectsWith(restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw }), 'E2EE_NO_ARCHIVE');
	});

	it('once encryption is set up afresh, is refused and changes nothing: that is a move', async () => {
		const { body } = await start();
		await db.e2eeIdentity.create({ data: { userId: ME, identityPublicKey: Buffer.from(newIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90) } });
		const before = await snapshot();
		await rejectsWith(restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw: await restoreBody(body.archiveId) }), 'E2EE_IDENTITY_EXISTS');
		assert.equal(await snapshot(), before);
	});

	it("doesn't bring back a device whose key id is in use, or an entry that isn't a device", async () => {
		const { body } = await start();
		const archive = db.e2eeIdentityArchive.rows.get(body.archiveId);
		archive.devices = [...archive.devices, { keyId: STOLEN, encodedPublicKeys: blob(1218), signature: blob(66) }, { keyId: 'nope' }, 'junk', null];
		await restoreArchive(db, { userId: ME, archiveId: body.archiveId, raw: await restoreBody(body.archiveId) });
		const devices = [...db.e2eeDevice.rows.values()].filter((row) => row.userId === ME);
		assert.deepEqual(devices.map((row) => row.keyId).sort(), [LAPTOP, PHONE, STOLEN].sort());
		assert.ok(devices.find((row) => row.keyId === STOLEN).revokedAt, 'an archived entry never un-removes a device');
	});
});

/** Set up afresh after a start over: the new identity, one device of it. */
async function setUpAfresh() {
	await db.e2eeIdentity.create({ data: { userId: ME, identityPublicKey: Buffer.from(newIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90), recoveryGeneration: 0 } });
	await addDevice(ME, NEW_PHONE);
}

function asMove(raw, archiveId, identityPublicKey, userId = ME) {
	return {
		userId,
		archiveId,
		generation: raw.generation,
		fromDeviceKeyId: raw.fromDeviceKeyId,
		identityPublicKey,
		workspaces: raw.workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, recoveryWrap: bytesOf(w.recoveryWrap), deviceWrap: bytesOf(w.deviceWrap) })),
	};
}

/** A move as the new phone sends it: signed by the old identity and the new one, over the new one. */
async function moveBody(archiveId, overrides = {}, { oldKey = oldIdentity, newKey = newIdentity, over = newIdentity.publicKey } = {}) {
	const raw = {
		generation: 0,
		fromDeviceKeyId: NEW_PHONE,
		workspaces: [
			{ workspaceId: FAMILY, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) },
			{ workspaceId: WORK, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) },
		],
		...overrides,
	};
	const move = asMove(raw, archiveId, over);
	raw.oldSignature = b64(await archiveSignatures.signArchiveMove(oldKey, move));
	raw.signature = b64(await archiveSignatures.signArchiveMove(newKey, move));
	return raw;
}

describe('finding the old phrase after setting up afresh', () => {
	it('moves every locked workspace to the new keys and opens them, in one go', async () => {
		const { body } = await start();
		await setUpAfresh();
		const raw = await moveBody(body.archiveId);
		const result = await moveArchive(db, { userId: ME, archiveId: body.archiveId, raw });
		assert.deepEqual([...result.workspaceIds].sort(), [FAMILY, WORK]);
		for (const sent of raw.workspaces) {
			const rows = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.workspaceId === sent.workspaceId && row.userId === ME);
			assert.equal(b64(rows.find((row) => row.recipient === 'recovery').wrapped), sent.recoveryWrap, 'the recovery copy is under the new key now');
			assert.equal(b64(rows.find((row) => row.recipient === NEW_PHONE).wrapped), sent.deviceWrap);
			assert.equal(db.workspace.rows.get(sent.workspaceId).e2eeLockedArchiveId, null);
		}
		assert.equal(db.e2eeIdentityArchive.rows.size, 0);
	});

	it('needs BOTH signatures: the old phrase alone, or the new keys alone, change nothing', async () => {
		const { body } = await start();
		await setUpAfresh();
		const before = await snapshot();
		const oldOnly = await moveBody(body.archiveId, {}, { newKey: strangerIdentity });
		const newOnly = await moveBody(body.archiveId, {}, { oldKey: newIdentity });
		const overAnother = await moveBody(body.archiveId, {}, { over: strangerIdentity.publicKey });
		for (const raw of [oldOnly, newOnly, overAnother]) await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw }), 'E2EE_BAD_SIGNATURE');
		// Changed after signing: a different recovery copy than the one signed.
		const tampered = await moveBody(body.archiveId);
		tampered.workspaces[0].recoveryWrap = blob(80);
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: tampered }), 'E2EE_BAD_SIGNATURE');
		assert.equal(await snapshot(), before);
	});

	it('takes every locked workspace or none: one left out, or one that isn\'t locked, is refused', async () => {
		const { body } = await start();
		await setUpAfresh();
		const before = await snapshot();
		const missing = await moveBody(body.archiveId, { workspaces: [{ workspaceId: FAMILY, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) }] });
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: missing }), 'E2EE_WORKSPACES_CHANGED');
		const extra = await moveBody(body.archiveId, {
			workspaces: [
				{ workspaceId: FAMILY, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) },
				{ workspaceId: WORK, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) },
				{ workspaceId: THEIRS, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) },
			],
		});
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: extra }), 'E2EE_WORKSPACES_CHANGED');
		assert.equal(await snapshot(), before);
	});

	it('refuses a stale recovery generation, a device that isn\'t one of mine, and no new identity at all', async () => {
		const { body } = await start();
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: await moveBody(body.archiveId) }), 'E2EE_NO_IDENTITY');
		await setUpAfresh();
		db.e2eeIdentity.rows.get(ME).recoveryGeneration = 1;
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: await moveBody(body.archiveId) }), 'E2EE_RECOVERY_CHANGED');
		db.e2eeIdentity.rows.get(ME).recoveryGeneration = 0;
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: await moveBody(body.archiveId, { fromDeviceKeyId: PHONE }) }), 'E2EE_NOT_YOUR_DEVICE');
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: await moveBody(body.archiveId, { fromDeviceKeyId: STOLEN }) }), 'E2EE_NOT_YOUR_DEVICE');
		assert.equal(db.workspace.rows.get(FAMILY).e2eeLockedArchiveId, body.archiveId, 'still locked');
	});

	it('refuses when the identity it was signed for is replaced between the check and the write', async () => {
		const { body } = await start();
		await setUpAfresh();
		const raw = await moveBody(body.archiveId);
		const recoveryBefore = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.userId === ME && row.recipient === 'recovery').map((row) => b64(row.wrapped)).sort();
		// The signatures are checked against the identity read first; another device replaces it (same
		// generation, same device row) just before the transaction takes the row's lock.
		const racing = {
			...db,
			async $transaction(work) {
				db.e2eeIdentity.rows.get(ME).identityPublicKey = Buffer.from(strangerIdentity.publicKey);
				return db.$transaction(work);
			},
		};
		await rejectsWith(moveArchive(racing, { userId: ME, archiveId: body.archiveId, raw }), 'E2EE_RECOVERY_CHANGED');
		assert.equal(db.workspace.rows.get(FAMILY).e2eeLockedArchiveId, body.archiveId, 'still locked');
		assert.equal(db.e2eeIdentityArchive.rows.size, 1);
		const recoveryAfter = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.userId === ME && row.recipient === 'recovery').map((row) => b64(row.wrapped)).sort();
		assert.deepEqual(recoveryAfter, recoveryBefore, 'no recovery copy was overwritten');
	});

	it('reads ids in their one spelling only, and refuses the same workspace twice', async () => {
		const { body } = await start();
		await setUpAfresh();
		const upper = await moveBody(body.archiveId, { workspaces: [{ workspaceId: FAMILY.replace(/-/g, ''), epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) }] });
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: upper }), 'E2EE_INVALID');
		const twice = await moveBody(body.archiveId, { workspaces: [{ workspaceId: FAMILY, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) }, { workspaceId: FAMILY, epoch: 0, recoveryWrap: blob(80), deviceWrap: blob(1250) }] });
		await rejectsWith(moveArchive(db, { userId: ME, archiveId: body.archiveId, raw: twice }), 'E2EE_INVALID');
	});
});

describe('a new recovery phrase while workspaces are locked', () => {
	/** The new identity's new phrase, as its one device sends it, covering what it's given. */
	async function newPhraseFor(workspaces) {
		const raw = { generation: 0, fromDeviceKeyId: NEW_PHONE, recoveryKit: blob(90), identityWrapped: blob(80), workspaces, deliveries: [] };
		const change = {
			userId: ME,
			generation: 0,
			fromDeviceKeyId: NEW_PHONE,
			recoveryKit: bytesOf(raw.recoveryKit),
			identityWrapped: bytesOf(raw.identityWrapped),
			workspaces: workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, wrapped: bytesOf(w.wrapped) })),
			deliveries: [],
			passkeyWrap: null,
		};
		raw.signature = b64(await recoverySignatures.signRecoveryChange(newIdentity, change));
		return raw;
	}

	it("isn't asked for the locked ones, and never touches their copies", async () => {
		await start();
		await setUpAfresh();
		const BOOKS = '77777777-7777-4777-8777-777777777777';
		await db.workspace.create({ data: { id: BOOKS, encrypted: true } });
		await db.e2eeWorkspaceKey.create({ data: { workspaceId: BOOKS, userId: ME, recipient: 'recovery', epoch: 0, wrapped: crypto.randomBytes(80), senderUserId: ME } });
		const lockedBefore = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => [FAMILY, WORK].includes(row.workspaceId)).map((row) => b64(row.wrapped)).sort();
		const raw = await newPhraseFor([{ workspaceId: BOOKS, epoch: 0, wrapped: blob(80) }]);
		await replaceRecovery(db, { userId: ME, raw });
		const lockedAfter = [...db.e2eeWorkspaceKey.rows.values()].filter((row) => [FAMILY, WORK].includes(row.workspaceId)).map((row) => b64(row.wrapped)).sort();
		assert.deepEqual(lockedAfter, lockedBefore, 'the old phrase still opens them');
		assert.equal(lockedAfter.length, 2, 'not deleted as if they were gone');
	});

	it('is refused if it tries to cover a locked one', async () => {
		await start();
		await setUpAfresh();
		const raw = await newPhraseFor([{ workspaceId: FAMILY, epoch: 0, wrapped: blob(80) }]);
		await rejectsWith(replaceRecovery(db, { userId: ME, raw }), 'E2EE_WORKSPACES_CHANGED');
	});
});

describe('deleting a locked workspace', () => {
	it('forgets the archive once nothing live points at it, and not before', async () => {
		const { body } = await start();
		db.workspace.rows.get(FAMILY).deletedAt = new Date();
		assert.equal(await forgetEmptyArchive(db, body.archiveId), false, 'Work still waits for it');
		assert.equal(db.e2eeIdentityArchive.rows.size, 1);
		db.workspace.rows.get(WORK).deletedAt = new Date();
		assert.equal(await forgetEmptyArchive(db, body.archiveId), true);
		assert.equal(db.e2eeIdentityArchive.rows.size, 0);
		assert.equal(await forgetEmptyArchive(db, null), false);
	});
});

describe('the routes', () => {
	const { Readable } = require('node:stream');
	const { createE2eeRouter } = require('../server/e2eeRouter');

	function routerWith(events) {
		const router = createE2eeRouter({
			prisma: db,
			onPairingChanged: (userId) => events.push(['nudge', userId]),
			onLockChanged: (userId, workspaceIds) => events.push(['lock', userId, [...workspaceIds].sort()]),
		});
		return (url, body, { method = 'POST', userId = ME } = {}) => new Promise((resolve) => {
			const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
			Object.assign(req, { method, url, headers: { host: 'notes.test', origin: 'http://notes.test' }, auth: userId ? { userId } : null });
			const res = {
				headersSent: false,
				extra: {},
				setHeader(name, value) { this.extra[name] = value; },
				writeHead(status, headers) { this.status = status; this.headers = headers; },
				end(text) { this.headersSent = true; resolve({ status: this.status, headers: { ...this.headers, ...this.extra }, body: text ? JSON.parse(text) : null }); },
			};
			assert.equal(router(req, res), true);
		});
	}

	it('Start over, the list and a restore, each re-admitting the workspaces they lock or open', async () => {
		const events = [];
		const call = routerWith(events);
		assert.equal((await call('/api/e2ee/start-over', { password: PASSWORD }, { userId: null })).status, 401);
		assert.equal((await call('/api/e2ee/start-over', undefined, { method: 'GET' })).status, 405);
		const started = await call('/api/e2ee/start-over', { password: PASSWORD });
		assert.equal(started.status, 200);
		assert.equal(started.headers['Cache-Control'], 'no-store');
		assert.deepEqual(events, [['nudge', ME], ['lock', ME, [FAMILY, WORK].sort()]]);

		const listed = await call('/api/e2ee/archives', undefined, { method: 'GET' });
		assert.equal(listed.status, 200);
		assert.equal(listed.body.archives[0].id, started.body.archiveId);

		events.length = 0;
		const restored = await call(`/api/e2ee/archives/${started.body.archiveId}/restore`, await restoreBody(started.body.archiveId));
		assert.equal(restored.status, 200);
		assert.deepEqual(events, [['nudge', ME], ['lock', ME, [FAMILY, WORK].sort()]]);
		assert.equal((await call(`/api/e2ee/archives/${started.body.archiveId}/restore`, await restoreBody(started.body.archiveId))).status, 404);
	});

	it('a wrong password locks nothing and tells nobody', async () => {
		const events = [];
		const call = routerWith(events);
		const wrong = await call('/api/e2ee/start-over', { password: 'nope' });
		assert.equal(wrong.status, 403);
		assert.deepEqual(events, []);
		assert.equal((await call('/api/e2ee/start-over', { password: 'x'.repeat(5000) })).status, 400, 'over the cap reads as no body');
	});

	it('counts Start over and the first-setup password against the same five tries', async () => {
		const call = routerWith([]);
		for (let i = 0; i < 3; i += 1) assert.equal((await call('/api/e2ee/setup-grant', { password: 'guess' })).status, 403);
		for (let i = 0; i < 2; i += 1) assert.equal((await call('/api/e2ee/start-over', { password: 'guess' })).status, 403);
		const blocked = await call('/api/e2ee/start-over', { password: PASSWORD });
		assert.equal(blocked.status, 429);
		assert.ok(db.e2eeIdentity.rows.has(ME), 'nothing happened');
	});

	it("won't take a device's copy of a locked workspace's key: those move all at once", async () => {
		const call = routerWith([]);
		await call('/api/e2ee/start-over', { password: PASSWORD });
		await setUpAfresh();
		const refused = await call(`/api/workspaces/${FAMILY}/e2ee-keys`, { deviceKeyId: NEW_PHONE, epoch: 0, wrapped: blob(1250) });
		assert.equal(refused.status, 409);
		assert.equal(refused.body.code, 'E2EE_WORKSPACE_LOCKED');
		assert.equal([...db.e2eeWorkspaceKey.rows.values()].filter((row) => row.recipient === NEW_PHONE).length, 0);
		// Reading its recovery copy still works: that's how the old phrase opens it.
		const read = await call(`/api/workspaces/${FAMILY}/e2ee-keys`, undefined, { method: 'GET' });
		assert.equal(read.status, 200);
		assert.equal(read.body.keys[0].recipient, 'recovery');
	});
});

describe('wired into the server', () => {
	const fs = require('node:fs');
	const path = require('node:path');
	const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

	it('the relay is told which workspaces are locked, and a lock change re-admits their sockets', () => {
		const server = read('server.js');
		assert.match(server, /isLockedWorkspace: \(workspaceId\) => isWorkspaceLocked\(prisma, workspaceId\)/);
		assert.match(server, /onLockChanged: \(userId, workspaceIds\) => \{[\s\S]{0,200}accessChanged\(userId, workspaceId\)/);
	});

	it('deleting a workspace forgets an archive left empty, and a create is never replayed into a locked one', () => {
		const router = read('server/workspaceRouter.js');
		assert.match(router, /if \(workspace\.e2eeLockedArchiveId\) await forgetEmptyArchive\(tx, workspace\.e2eeLockedArchiveId\)/);
		assert.match(router, /if \(existing\.e2eeLockedArchiveId\) \{\s*throw new E2eeRequestError\([^)]*'E2EE_WORKSPACE_LOCKED'\)/);
	});
});
