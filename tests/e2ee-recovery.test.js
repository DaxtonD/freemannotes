'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Getting back in, server side (server/e2eeRecovery.js, plan decision 52): each passkey's sealed
// copy of the recovery master key, a new recovery phrase replacing that key everywhere at once, and
// the new key waiting for the person's other devices. Bytes the server can't open, so what's tested
// is who may write what (signed by the person's identity, the app's own signing code against the
// server's check), that a new phrase leaves nothing under the old key, and that a refusal changes
// nothing. tests/e2ee-recovery-postgres.test.js runs the races on a real database.
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { makeDb } = require('./helpers/e2eeDb');
const { listOwnPasskeyWraps, putOwnPasskeyWrap, readOwnDelivery, replaceRecovery } = require('../server/e2eeRecovery');
const { parseCreatePayload, readOwnE2ee, revokeOwnDevice, writeWorkspaceKeys } = require('../server/e2eeKeys');
const { createE2eeRouter } = require('../server/e2eeRouter');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const signatures = require('../src/core/crypto/recoverySignatures.ts');

const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE = '22222222-2222-4222-8222-222222222222';
const FAMILY = '33333333-3333-4333-8333-333333333333';
const WORK = '44444444-4444-4444-8444-444444444444';
const PHONE = 'a'.repeat(32);
const LAPTOP = 'b'.repeat(32);
const TABLET = 'c'.repeat(32);
const MY_PASSKEY = 'bXktcGFzc2tleS0xMjM0NTY';
const THEIR_PASSKEY = 'dGhlaXItcGFzc2tleS05ODc2';

const blob = (n = 80) => crypto.randomBytes(n).toString('base64url');
const bytesOf = (b64) => Buffer.from(b64, 'base64url');
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

async function rejectsWith(promise, code) {
	await assert.rejects(promise, (error) => {
		assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
		return true;
	});
}

let myIdentity;
let theirIdentity;
let db;

/** A removal signed by this person's identity, as a device sends it (decision 55). */
async function signedRemoval(deviceKeyId) {
	const { signDeviceRemoval } = require('../src/core/crypto/deviceRemovalSignature.ts');
	return { signature: Buffer.from(await signDeviceRemoval(myIdentity, { userId: ME, deviceKeyId })).toString('base64url') };
}

before(async () => {
	myIdentity = await identityKeys.generateIdentityKey();
	theirIdentity = await identityKeys.generateIdentityKey();
});

beforeEach(async () => {
	db = makeDb();
	await db.e2eeIdentity.create({ data: { userId: ME, identityPublicKey: Buffer.from(myIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90) } });
	await db.e2eeIdentity.create({ data: { userId: SOMEONE, identityPublicKey: Buffer.from(theirIdentity.publicKey), identityWrapped: crypto.randomBytes(80), recoveryKit: crypto.randomBytes(90) } });
	for (const keyId of [PHONE, LAPTOP]) {
		await db.e2eeDevice.create({ data: { userId: ME, keyId, appDeviceId: keyId, encodedPublicKeys: crypto.randomBytes(1218), signature: crypto.randomBytes(66) } });
	}
	await db.e2eeDevice.create({ data: { userId: SOMEONE, keyId: TABLET, appDeviceId: 't', encodedPublicKeys: crypto.randomBytes(1218), signature: crypto.randomBytes(66) } });
	for (const workspaceId of [FAMILY, WORK]) {
		await db.workspace.create({ data: { id: workspaceId } });
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId: ME, recipient: 'recovery', epoch: 0, wrapped: crypto.randomBytes(80), senderUserId: ME } });
		await db.e2eeWorkspaceKey.create({ data: { workspaceId, userId: ME, recipient: PHONE, epoch: 0, wrapped: crypto.randomBytes(1250), senderUserId: ME } });
	}
	await db.userPasskey.create({ data: { userId: ME, credentialId: MY_PASSKEY, prfEnabled: true } });
	await db.userPasskey.create({ data: { userId: SOMEONE, credentialId: THEIR_PASSKEY, prfEnabled: true } });
});

/** The request body's fields as bytes, the way the device signs them. */
function asChange(raw, userId) {
	return {
		userId,
		generation: raw.generation,
		fromDeviceKeyId: raw.fromDeviceKeyId,
		recoveryKit: bytesOf(raw.recoveryKit),
		identityWrapped: bytesOf(raw.identityWrapped),
		workspaces: raw.workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, wrapped: bytesOf(w.wrapped) })),
		deliveries: raw.deliveries.map((d) => ({ deviceKeyId: d.deviceKeyId, sealed: bytesOf(d.sealed) })),
		passkeyWrap: raw.passkeyWrap ? { credentialId: raw.passkeyWrap.credentialId, wrapped: bytesOf(raw.passkeyWrap.wrapped) } : null,
	};
}

/** A new phrase as a device of mine sends it: signed with my identity. */
async function newPhrase(overrides = {}, { identity = myIdentity, userId = ME } = {}) {
	const raw = {
		generation: 0,
		fromDeviceKeyId: PHONE,
		recoveryKit: blob(90),
		identityWrapped: blob(80),
		workspaces: [
			{ workspaceId: FAMILY, epoch: 0, wrapped: blob(80) },
			{ workspaceId: WORK, epoch: 0, wrapped: blob(80) },
		],
		deliveries: [{ deviceKeyId: LAPTOP, sealed: blob(1250) }],
		...overrides,
	};
	raw.signature = b64(await signatures.signRecoveryChange(identity, asChange(raw, userId)));
	return raw;
}

/** A passkey's copy as a device of mine sends it. */
async function passkeyCopy(generation, { credentialId = MY_PASSKEY, identity = myIdentity, userId = ME, wrapped = blob(80) } = {}) {
	const signature = await signatures.signPasskeyWrap(identity, { userId, credentialId, generation, wrapped: bytesOf(wrapped) });
	return { generation, wrapped, signature: b64(signature) };
}

const putCopy = async (generation, options = {}) =>
	putOwnPasskeyWrap(db, { userId: options.userId ?? ME, credentialId: options.credentialId ?? MY_PASSKEY, raw: await passkeyCopy(generation, options) });

/** Everything a new phrase could touch, to show a refusal touched none of it. */
async function snapshot() {
	return {
		identity: await db.e2eeIdentity.findUnique({ where: { userId: ME } }),
		recovery: await db.e2eeWorkspaceKey.findMany({ where: { userId: ME, recipient: 'recovery' }, orderBy: { workspaceId: 'asc' } }),
		deliveries: await db.e2eeRecoveryDelivery.findMany({ where: { userId: ME } }),
		wraps: await db.e2eePasskeyWrap.findMany({ where: { userId: ME } }),
	};
}

describe("a passkey's sealed copy of your keys", () => {
	it('is stored for one of your passkeys at the current generation, and listed back', async () => {
		const raw = await passkeyCopy(0);
		await putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw });
		const listed = await listOwnPasskeyWraps(db, ME);
		assert.equal(listed.generation, 0);
		assert.deepEqual(listed.wraps.map((w) => [w.credentialId, w.wrapped]), [[MY_PASSKEY, raw.wrapped]]);
	});

	it('replaces what that passkey had', async () => {
		await putCopy(0);
		const second = blob(80);
		await putCopy(0, { wrapped: second });
		assert.deepEqual((await listOwnPasskeyWraps(db, ME)).wraps.map((w) => w.wrapped), [second]);
	});

	it("is refused for someone else's passkey", async () => {
		await rejectsWith(putCopy(0, { credentialId: THEIR_PASSKEY }), 'E2EE_NOT_YOUR_PASSKEY');
		assert.equal(db.e2eePasskeyWrap.rows.size, 0);
	});

	it('is refused unless signed by your identity: a stolen session alone has none', async () => {
		const raw = await passkeyCopy(0);
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw: { ...raw, signature: undefined } }), 'E2EE_INVALID');
		await rejectsWith(putCopy(0, { identity: theirIdentity }), 'E2EE_BAD_SIGNATURE');
		// Signed, then the sealed copy swapped for another.
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw: { ...raw, wrapped: blob(80) } }), 'E2EE_BAD_SIGNATURE');
		// Signed for one generation, sent for another.
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw: { ...raw, generation: 1 } }), 'E2EE_BAD_SIGNATURE');
		assert.equal(db.e2eePasskeyWrap.rows.size, 0);
	});

	it('is refused when sealed under a key a new phrase already replaced', async () => {
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		await rejectsWith(putCopy(0), 'E2EE_RECOVERY_CHANGED');
		assert.equal(db.e2eePasskeyWrap.rows.size, 0);
	});

	it('is refused before encrypted workspaces are set up, and for nonsense', async () => {
		db.e2eeIdentity.rows.delete(ME);
		await rejectsWith(putCopy(0), 'E2EE_NO_IDENTITY');
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: 'not a passkey', raw: await passkeyCopy(0) }), 'E2EE_INVALID');
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw: { ...(await passkeyCopy(0)), generation: -1 } }), 'E2EE_INVALID');
		await rejectsWith(putOwnPasskeyWrap(db, { userId: ME, credentialId: MY_PASSKEY, raw: { ...(await passkeyCopy(0)), wrapped: blob(8) } }), 'E2EE_INVALID');
	});

	it('goes when the passkey is removed from the lock', async () => {
		await putCopy(0);
		await db.userPasskey.deleteMany({ where: { userId: ME, credentialId: MY_PASSKEY } });
		assert.deepEqual((await listOwnPasskeyWraps(db, ME)).wraps, []);
		assert.equal(db.e2eePasskeyWrap.rows.size, 0);
	});
});

describe('a new recovery phrase', () => {
	it('replaces the key everywhere at once and moves the generation on', async () => {
		await putCopy(0);
		const raw = await newPhrase();
		const result = await replaceRecovery(db, { userId: ME, raw });
		assert.deepEqual(result, { generation: 1 });

		const identity = await db.e2eeIdentity.findUnique({ where: { userId: ME } });
		assert.equal(identity.recoveryGeneration, 1);
		assert.ok(identity.recoveryKit.equals(bytesOf(raw.recoveryKit)));
		assert.ok(identity.identityWrapped.equals(bytesOf(raw.identityWrapped)));

		for (const { workspaceId, wrapped } of raw.workspaces) {
			const row = await db.e2eeWorkspaceKey.findUnique({ where: { workspaceId_userId_recipient_epoch: { workspaceId, userId: ME, recipient: 'recovery', epoch: 0 } } });
			assert.ok(row.wrapped.equals(bytesOf(wrapped)), 'every recovery copy is under the new key');
		}
		// The devices' own copies of the workspace keys aren't touched: they never depended on the phrase.
		assert.equal((await db.e2eeWorkspaceKey.findMany({ where: { userId: ME, recipient: PHONE } })).length, 2);

		const laptop = await readOwnDelivery(db, { userId: ME, deviceKeyId: LAPTOP });
		assert.equal(laptop.generation, 1);
		assert.equal(laptop.delivery.generation, 1);
		assert.equal(laptop.delivery.sealed, raw.deliveries[0].sealed);
		assert.deepEqual((await listOwnPasskeyWraps(db, ME)).wraps, []);
		// Gone from the table, not just filtered out of the list: they hold the old key.
		assert.equal(db.e2eePasskeyWrap.rows.size, 0, 'copies under the old key are deleted');
		assert.equal((await readOwnE2ee(db, ME)).identity.recoveryGeneration, 1);
	});

	it("keeps the asking device's passkey working with the new key", async () => {
		const wrapped = blob(80);
		await replaceRecovery(db, { userId: ME, raw: await newPhrase({ passkeyWrap: { credentialId: MY_PASSKEY, wrapped } }) });
		const listed = await listOwnPasskeyWraps(db, ME);
		assert.equal(listed.generation, 1);
		assert.deepEqual(listed.wraps.map((w) => [w.credentialId, w.wrapped]), [[MY_PASSKEY, wrapped]]);
	});

	it('is refused, changing nothing, unless signed by your identity: a stolen session alone has none', async () => {
		const before = await snapshot();
		// Junk with no signature at all, the most a session thief can send.
		const junk = await newPhrase();
		delete junk.signature;
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: junk }), 'E2EE_INVALID');
		// Signed by someone else's identity.
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({}, { identity: theirIdentity }) }), 'E2EE_BAD_SIGNATURE');
		// My own signature, made for someone else's account.
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({}, { userId: SOMEONE }) }), 'E2EE_BAD_SIGNATURE');
		// Signed, then one recovery copy swapped.
		const swapped = await newPhrase();
		swapped.workspaces[1] = { ...swapped.workspaces[1], wrapped: blob(80) };
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: swapped }), 'E2EE_BAD_SIGNATURE');
		// Signed, then a passkey copy added.
		const added = await newPhrase();
		added.passkeyWrap = { credentialId: MY_PASSKEY, wrapped: blob(80) };
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: added }), 'E2EE_BAD_SIGNATURE');
		assert.deepEqual(await snapshot(), before);
	});

	it('takes the lists in any order: the signature covers them sorted', async () => {
		const raw = await newPhrase();
		raw.workspaces.reverse();
		await replaceRecovery(db, { userId: ME, raw });
		assert.equal((await db.e2eeIdentity.findUnique({ where: { userId: ME } })).recoveryGeneration, 1);
	});

	it('wants workspace ids in their one spelling', async () => {
		// The same workspace without its hyphens: Prisma would find the row, the signature wouldn't match.
		const raw = await newPhrase({ workspaces: [{ workspaceId: FAMILY.replace(/-/g, ''), epoch: 0, wrapped: blob(80) }, { workspaceId: WORK, epoch: 0, wrapped: blob(80) }] });
		await rejectsWith(replaceRecovery(db, { userId: ME, raw }), 'E2EE_INVALID');
	});

	it('is refused, changing nothing, when another device made a new phrase first', async () => {
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		const before = await snapshot();
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase() }), 'E2EE_RECOVERY_CHANGED');
		assert.deepEqual(await snapshot(), before);
	});

	it("doesn't wait for a deleted workspace's cleanup, and removes its copy under the old key", async () => {
		// Deleted a moment ago: its rows stay until the cleanup, but no device can fetch them now.
		await db.workspace.update({ where: { id: WORK }, data: { deletedAt: new Date() } });
		const raw = await newPhrase({ workspaces: [{ workspaceId: FAMILY, epoch: 0, wrapped: blob(80) }] });
		assert.deepEqual(await replaceRecovery(db, { userId: ME, raw }), { generation: 1 });
		assert.deepEqual((await db.e2eeWorkspaceKey.findMany({ where: { userId: ME, recipient: 'recovery' } })).map((row) => row.workspaceId), [FAMILY]);
		// This device's own copy of it isn't under the phrase, so it's the cleanup's to remove.
		assert.equal((await db.e2eeWorkspaceKey.findMany({ where: { workspaceId: WORK, userId: ME, recipient: PHONE } })).length, 1);
	});

	it('is refused, changing nothing, when it names a deleted workspace', async () => {
		await db.workspace.update({ where: { id: WORK }, data: { deletedAt: new Date() } });
		const before = await snapshot();
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase() }), 'E2EE_WORKSPACES_CHANGED');
		assert.deepEqual(await snapshot(), before, 'the deleted copy stays too: all or nothing');
	});

	it('is refused, changing nothing, when it leaves a workspace under the old key', async () => {
		const before = await snapshot();
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ workspaces: [{ workspaceId: FAMILY, epoch: 0, wrapped: blob(80) }] }) }), 'E2EE_WORKSPACES_CHANGED');
		assert.deepEqual(await snapshot(), before);
	});

	it('is refused for a workspace that is not one of yours', async () => {
		const workspaces = [
			{ workspaceId: FAMILY, epoch: 0, wrapped: blob(80) },
			{ workspaceId: WORK, epoch: 0, wrapped: blob(80) },
			{ workspaceId: '55555555-5555-4555-8555-555555555555', epoch: 0, wrapped: blob(80) },
		];
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ workspaces }) }), 'E2EE_WORKSPACES_CHANGED');
	});

	it('is refused, changing nothing, when one of your devices would keep the old key', async () => {
		const before = await snapshot();
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ deliveries: [] }) }), 'E2EE_DEVICES_CHANGED');
		assert.deepEqual(await snapshot(), before);
	});

	it("is refused when it would send the key to someone else's device", async () => {
		const deliveries = [{ deviceKeyId: LAPTOP, sealed: blob(1250) }, { deviceKeyId: TABLET, sealed: blob(1250) }];
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ deliveries }) }), 'E2EE_DEVICES_CHANGED');
	});

	it('leaves out a removed device, and is refused if it names one', async () => {
		await revokeOwnDevice(db, { userId: ME, keyId: LAPTOP, raw: await signedRemoval(LAPTOP) });
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase() }), 'E2EE_DEVICES_CHANGED');
		await replaceRecovery(db, { userId: ME, raw: await newPhrase({ deliveries: [] }) });
	});

	it('is refused from a device that is not yours, or sent to itself', async () => {
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ fromDeviceKeyId: TABLET }) }), 'E2EE_NOT_YOUR_DEVICE');
		const deliveries = [{ deviceKeyId: PHONE, sealed: blob(1250) }, { deviceKeyId: LAPTOP, sealed: blob(1250) }];
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ deliveries }) }), 'E2EE_INVALID');
	});

	it("is refused with someone else's passkey", async () => {
		await rejectsWith(replaceRecovery(db, { userId: ME, raw: await newPhrase({ passkeyWrap: { credentialId: THEIR_PASSKEY, wrapped: blob(80) } }) }), 'E2EE_NOT_YOUR_PASSKEY');
		assert.equal((await db.e2eeIdentity.findUnique({ where: { userId: ME } })).recoveryGeneration, 0);
	});

	it("never touches anyone else's rows", async () => {
		const theirs = await db.e2eeIdentity.findUnique({ where: { userId: SOMEONE } });
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		assert.deepEqual(await db.e2eeIdentity.findUnique({ where: { userId: SOMEONE } }), theirs);
	});
});

describe('the new key waiting for your other devices', () => {
	it('is only for your own devices that are not removed', async () => {
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		await rejectsWith(readOwnDelivery(db, { userId: ME, deviceKeyId: TABLET }), 'E2EE_NOT_YOUR_DEVICE');
		await revokeOwnDevice(db, { userId: ME, keyId: LAPTOP, raw: await signedRemoval(LAPTOP) });
		await rejectsWith(readOwnDelivery(db, { userId: ME, deviceKeyId: LAPTOP }), 'E2EE_NOT_YOUR_DEVICE');
		assert.equal(db.e2eeRecoveryDelivery.rows.size, 0, 'removing the device deleted what was waiting for it');
	});

	it('is the latest only', async () => {
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		const second = blob(1250);
		await replaceRecovery(db, { userId: ME, raw: await newPhrase({ generation: 1, deliveries: [{ deviceKeyId: LAPTOP, sealed: second }] }) });
		const laptop = await readOwnDelivery(db, { userId: ME, deviceKeyId: LAPTOP });
		assert.deepEqual(laptop, { generation: 2, delivery: { generation: 2, sealed: second } });
	});

	it('says there is nothing when nothing changed', async () => {
		assert.deepEqual(await readOwnDelivery(db, { userId: ME, deviceKeyId: LAPTOP }), { generation: 0, delivery: null });
	});
});

// ── The routes ──────────────────────────────────────────────────────────────

function request(handle, { method = 'GET', url, body, userId, origin = 'http://localhost' }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin }, auth: userId ? { userId } : null });
		const sent = {};
		const res = {
			headersSent: false,
			setHeader(name, value) { sent[name.toLowerCase()] = value; },
			writeHead(status, extra = {}) {
				this.statusCode = status;
				this.headersSent = true;
				for (const [name, value] of Object.entries(extra)) sent[name.toLowerCase()] = value;
			},
			end(data) { resolve({ status: this.statusCode, headers: sent, body: data ? JSON.parse(String(data)) : null }); },
		};
		if (!handle(req, res)) reject(new Error(`not ours: ${method} ${url}`));
	});
}

describe('the recovery routes', () => {
	it('want a session, never cache, and wake your other devices after a new phrase', async () => {
		const woken = [];
		const handle = createE2eeRouter({ prisma: db, onPairingChanged: (userId) => woken.push(userId) });
		for (const [method, url] of [['GET', '/api/e2ee/passkey-wraps'], ['PUT', `/api/e2ee/passkey-wraps/${MY_PASSKEY}`], ['GET', `/api/e2ee/recovery?device=${LAPTOP}`], ['POST', '/api/e2ee/recovery']]) {
			assert.equal((await request(handle, { method, url, body: {} })).status, 401, `${method} ${url} without a session`);
		}
		const put = await request(handle, { method: 'PUT', url: `/api/e2ee/passkey-wraps/${MY_PASSKEY}`, userId: ME, body: await passkeyCopy(0) });
		assert.equal(put.status, 200);
		assert.equal(put.headers['cache-control'], 'no-store');
		const listed = await request(handle, { url: '/api/e2ee/passkey-wraps', userId: ME });
		assert.deepEqual(listed.body.wraps.map((w) => w.credentialId), [MY_PASSKEY]);
		const replaced = await request(handle, { method: 'POST', url: '/api/e2ee/recovery', userId: ME, body: await newPhrase() });
		assert.deepEqual([replaced.status, replaced.body], [200, { generation: 1 }]);
		assert.deepEqual(woken, [ME]);
		const waiting = await request(handle, { url: `/api/e2ee/recovery?device=${LAPTOP}`, userId: ME });
		assert.equal(waiting.body.delivery.generation, 1);
	});

	it("refuse someone else's passkey, a forged new phrase, another site, and the wrong method", async () => {
		const handle = createE2eeRouter({ prisma: db });
		const theirs = await request(handle, { method: 'PUT', url: `/api/e2ee/passkey-wraps/${THEIR_PASSKEY}`, userId: ME, body: await passkeyCopy(0, { credentialId: THEIR_PASSKEY }) });
		assert.deepEqual([theirs.status, theirs.body.code], [403, 'E2EE_NOT_YOUR_PASSKEY']);
		const forged = await request(handle, { method: 'POST', url: '/api/e2ee/recovery', userId: ME, body: await newPhrase({}, { identity: theirIdentity }) });
		assert.deepEqual([forged.status, forged.body.code], [400, 'E2EE_BAD_SIGNATURE']);
		const elsewhere = await request(handle, { method: 'POST', url: '/api/e2ee/recovery', userId: ME, origin: 'https://evil.example', body: await newPhrase() });
		assert.equal(elsewhere.status, 403);
		assert.equal((await db.e2eeIdentity.findUnique({ where: { userId: ME } })).recoveryGeneration, 0);
		assert.equal((await request(handle, { method: 'DELETE', url: '/api/e2ee/recovery', userId: ME })).status, 405);
		assert.equal((await request(handle, { method: 'GET', url: `/api/e2ee/passkey-wraps/${MY_PASSKEY}`, userId: ME })).status, 405);
	});
});

describe('making an encrypted workspace after a new phrase', () => {
	const create = (generation) => parseCreatePayload({
		workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) },
		deviceKeyId: PHONE,
		...(generation === undefined ? {} : { recoveryGeneration: generation }),
	});

	it('is refused when its recovery copy is under the key the phrase replaced', async () => {
		await replaceRecovery(db, { userId: ME, raw: await newPhrase() });
		const workspaceId = '66666666-6666-4666-8666-666666666666';
		await rejectsWith(db.$transaction((tx) => writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: ME, workspaceId, payload: create(0) })), 'E2EE_RECOVERY_CHANGED');
		await rejectsWith(db.$transaction((tx) => writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: ME, workspaceId, payload: create(undefined) })), 'E2EE_RECOVERY_CHANGED');
		assert.equal((await db.e2eeWorkspaceKey.findMany({ where: { workspaceId } })).length, 0);
		await db.$transaction((tx) => writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: ME, workspaceId, payload: create(1) }));
		assert.equal((await db.e2eeWorkspaceKey.findMany({ where: { workspaceId } })).length, 2);
	});

	it('still works as before for anyone who never made a new phrase', async () => {
		const workspaceId = '77777777-7777-4777-8777-777777777777';
		await db.$transaction((tx) => writeWorkspaceKeys(tx, { mayCreateIdentity: async () => true, userId: ME, workspaceId, payload: create(undefined) }));
		assert.equal((await db.e2eeWorkspaceKey.findMany({ where: { workspaceId } })).length, 2);
	});
});
