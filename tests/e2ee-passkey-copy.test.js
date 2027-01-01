'use strict';

// A passkey's sealed copy of the keys (src/core/e2ee/passkeyCopy.ts, plan decisions 52 and 53): made
// on a device holding the keys after a fingerprint check, stored by the server's own code on the
// stand-in database, and opened on a device with nothing (a cleared browser) by the same passkey's
// secret, which then becomes a device as the recovery phrase would.
//
// Also the fingerprint call itself (src/core/appLock.ts verifyFingerprintWithSecret) with a stand-in
// browser: the secret is asked for, and released only for an answer where the device checked who it was.
//
// Run individually:  node --test tests/e2ee-passkey-copy.test.js

require('ts-node/register/transpile-only');

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { equalBytes } = require('../src/core/crypto/bytes.ts');
const { DecryptionError } = require('../src/core/crypto/errors.ts');
const { signPasskeyWrap } = require('../src/core/crypto/recoverySignatures.ts');
const { createBecomeDeviceApi, createPasskeyCopyApi, PairingRequestError } = require('../src/core/e2ee/pairingApi.ts');
const copy = require('../src/core/e2ee/passkeyCopy.ts');
const lock = require('../src/core/appLock.ts');

const PHRASE = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];
const CREDENTIAL = 'cHJmLXBhc3NrZXktb25l';
const OTHER_CREDENTIAL = 'b3RoZXItcGFzc2tleS10d28';

const api = () => ({ ...createBecomeDeviceApi(), ...createPasskeyCopyApi() });
const secretOf = (seed) => new Uint8Array(32).fill(seed);

async function phoneWithWorkspace() {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const workspaceId = randomUUID();
	const phoneStore = createMemoryKeyStore();
	const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId, appDeviceId: 'phone', phraseWords: PHRASE });
	await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
	await keys.confirmSetup(phoneStore, userId);
	bridge.addEncryptedWorkspace(workspaceId, userId);
	await bridge.db.userPasskey.create({ data: { id: randomUUID(), userId, credentialId: CREDENTIAL, prfEnabled: true } });
	return { userId, workspaceId, phoneStore };
}

const copyRow = (userId, credentialId = CREDENTIAL) => bridge.db.e2eePasskeyWrap.rows.get(`${userId}|${credentialId}`) ?? null;

beforeEach(() => bridge.reset());

describe('the copy itself', () => {
	const rmk = new Uint8Array(32).fill(7);
	const base = { prfSecret: secretOf(1), userId: randomUUID(), credentialId: CREDENTIAL, generation: 0 };

	it('opens with the same passkey secret, person, passkey and generation', async () => {
		const wrapped = await copy.sealForPasskey({ ...base, recoveryMasterKey: rmk });
		assert.ok(equalBytes(await copy.openPasskeyCopy({ ...base, wrapped }), rmk));
	});

	it('opens with nothing else', async () => {
		const wrapped = await copy.sealForPasskey({ ...base, recoveryMasterKey: rmk });
		for (const change of [
			{ prfSecret: secretOf(2) },
			{ userId: randomUUID() },
			{ credentialId: OTHER_CREDENTIAL },
			// A copy of a replaced key can't be passed off as the current one's.
			{ generation: 1 },
		]) {
			await assert.rejects(copy.openPasskeyCopy({ ...base, ...change, wrapped }), DecryptionError, JSON.stringify(Object.keys(change)));
		}
		const changed = new Uint8Array(wrapped);
		changed[changed.length - 1] ^= 1;
		await assert.rejects(copy.openPasskeyCopy({ ...base, wrapped: changed }), DecryptionError);
	});

	it('handles a passkey id longer than HKDF would take as it is', async () => {
		const longId = 'A'.repeat(1400);
		const wrapped = await copy.sealForPasskey({ ...base, credentialId: longId, recoveryMasterKey: rmk });
		assert.ok(equalBytes(await copy.openPasskeyCopy({ ...base, credentialId: longId, wrapped }), rmk));
	});
});

describe('making the copy after an unlock', () => {
	it('makes one the server accepts, and it opens to the phone\u2019s key', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		const outcome = await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) });
		assert.equal(outcome, 'made');
		const row = copyRow(userId);
		assert.equal(row.generation, 0);
		const person = await phoneStore.getPerson(userId);
		const opened = await copy.openPasskeyCopy({ wrapped: new Uint8Array(row.wrapped), prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 0 });
		assert.ok(equalBytes(opened, person.recoveryMasterKey));
	});

	it('leaves a copy that already opens alone', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) });
		let puts = 0;
		const counting = { ...createPasskeyCopyApi() };
		const realPut = counting.putCopy;
		counting.putCopy = async (...args) => { puts += 1; return realPut(...args); };
		assert.equal(await copy.keepPasskeyCopy({ store: phoneStore, api: counting, userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'kept');
		assert.equal(puts, 0);
	});

	it('replaces a copy that doesn\u2019t open', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		await bridge.db.e2eePasskeyWrap.create({ data: { userId, credentialId: CREDENTIAL, generation: 0, wrapped: randomBytes(60) } });
		assert.equal(await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'made');
		const person = await phoneStore.getPerson(userId);
		const opened = await copy.openPasskeyCopy({ wrapped: new Uint8Array(copyRow(userId).wrapped), prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 0 });
		assert.ok(equalBytes(opened, person.recoveryMasterKey));
	});

	it('replaces a copy that opens, but to a different key', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		const someOtherKey = new Uint8Array(32).fill(42);
		const wrong = await copy.sealForPasskey({ recoveryMasterKey: someOtherKey, prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 0 });
		await bridge.db.e2eePasskeyWrap.create({ data: { userId, credentialId: CREDENTIAL, generation: 0, wrapped: Buffer.from(wrong) } });
		assert.equal(await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'made');
		const person = await phoneStore.getPerson(userId);
		const opened = await copy.openPasskeyCopy({ wrapped: new Uint8Array(copyRow(userId).wrapped), prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 0 });
		assert.ok(equalBytes(opened, person.recoveryMasterKey));
	});

	it('makes nothing from a key older than the server\u2019s phrase', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		await bridge.db.e2eeIdentity.update({ where: { userId }, data: { recoveryGeneration: 1 } });
		assert.equal(await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'stale');
		assert.equal(copyRow(userId), null);
	});

	it('does nothing on a device without the keys, or before the server has an identity', async () => {
		const { userId } = await phoneWithWorkspace();
		assert.equal(await copy.keepPasskeyCopy({ store: createMemoryKeyStore(), api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'no-keys');

		// Made offline, not sent yet: the server has no identity for this person.
		const loner = randomUUID();
		bridge.signedIn = loner;
		const store = createMemoryKeyStore();
		await keys.prepareEncryptedWorkspace({ store, userId: loner, workspaceId: randomUUID(), appDeviceId: 'phone', phraseWords: PHRASE });
		assert.equal(await copy.keepPasskeyCopy({ store, api: createPasskeyCopyApi(), userId: loner, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'none');
	});

	it('the server refuses a copy for a passkey that isn\u2019t the person\u2019s', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		await assert.rejects(
			copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: OTHER_CREDENTIAL, prfSecret: secretOf(1) }),
			(error) => error instanceof PairingRequestError && error.code === 'E2EE_NOT_YOUR_PASSKEY',
		);
	});
});

describe('unlocking with the fingerprint on a device with nothing', () => {
	it('the passkey\u2019s copy makes this a device that opens the workspace', async () => {
		const { userId, workspaceId, phoneStore } = await phoneWithWorkspace();
		await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) });
		const laptopStore = createMemoryKeyStore();
		const result = await copy.becomeDeviceWithPasskey({ store: laptopStore, api: api(), userId, appDeviceId: 'laptop', credentialId: CREDENTIAL, prfSecret: secretOf(1), workspaceIds: [workspaceId] });
		assert.deepEqual(result.opened, [workspaceId]);
		assert.ok(equalBytes(await keys.openWorkspaceKey(laptopStore, userId, workspaceId), await keys.openWorkspaceKey(phoneStore, userId, workspaceId)));
		assert.equal((await laptopStore.getPerson(userId)).recoveryGeneration, 0);
	});

	it('another secret keeps nothing and registers nothing', async () => {
		const { userId, workspaceId, phoneStore } = await phoneWithWorkspace();
		await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) });
		const devicesBefore = (await bridge.db.e2eeDevice.findMany({ where: { userId } })).length;
		const laptopStore = createMemoryKeyStore();
		await assert.rejects(
			copy.becomeDeviceWithPasskey({ store: laptopStore, api: api(), userId, appDeviceId: 'laptop', credentialId: CREDENTIAL, prfSecret: secretOf(9), workspaceIds: [workspaceId] }),
			copy.PasskeyCopyWontOpenError,
		);
		assert.equal(await laptopStore.getPerson(userId), null);
		assert.equal((await bridge.db.e2eeDevice.findMany({ where: { userId } })).length, devicesBefore);
	});

	it('a passkey without a copy is told so', async () => {
		const { userId, workspaceId } = await phoneWithWorkspace();
		await assert.rejects(
			copy.becomeDeviceWithPasskey({ store: createMemoryKeyStore(), api: api(), userId, appDeviceId: 'laptop', credentialId: CREDENTIAL, prfSecret: secretOf(1), workspaceIds: [workspaceId] }),
			copy.NoPasskeyCopyError,
		);
	});

	it('the device keeps the generation its key belongs to', async () => {
		const { userId, workspaceId, phoneStore } = await phoneWithWorkspace();
		// As if two new phrases had been made: the same master key, counted as generation 2.
		await bridge.db.e2eeIdentity.update({ where: { userId }, data: { recoveryGeneration: 2 } });
		const person = await phoneStore.getPerson(userId);
		await phoneStore.putPerson({ ...person, recoveryGeneration: 2 });
		assert.equal(await copy.keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'made');
		assert.equal(copyRow(userId).generation, 2);
		const laptopStore = createMemoryKeyStore();
		await copy.becomeDeviceWithPasskey({ store: laptopStore, api: api(), userId, appDeviceId: 'laptop', credentialId: CREDENTIAL, prfSecret: secretOf(1), workspaceIds: [workspaceId] });
		assert.equal((await laptopStore.getPerson(userId)).recoveryGeneration, 2);
	});

	it('a copy signed for one generation can\u2019t be stored as another', async () => {
		const { userId, phoneStore } = await phoneWithWorkspace();
		const person = await phoneStore.getPerson(userId);
		const wrapped = await copy.sealForPasskey({ recoveryMasterKey: person.recoveryMasterKey, prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 0 });
		const signature = await signPasskeyWrap({ privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey }, { userId, credentialId: CREDENTIAL, generation: 1, wrapped });
		const { toBase64Url } = require('../src/core/e2ee/base64url.ts');
		await assert.rejects(
			createPasskeyCopyApi().putCopy(CREDENTIAL, { generation: 0, wrapped: toBase64Url(wrapped), signature: toBase64Url(signature) }),
			(error) => error instanceof PairingRequestError && error.code === 'E2EE_BAD_SIGNATURE',
		);
		assert.equal(copyRow(userId), null);
	});
});

describe('the fingerprint call', () => {
	const saved = {};
	let lastOptions = null;
	let nextAnswer = null;

	beforeEach(() => {
		for (const name of ['window', 'navigator']) saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
		Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: { location: { hostname: 'localhost' }, dispatchEvent() {}, addEventListener() {}, removeEventListener() {} } });
		Object.defineProperty(globalThis, 'navigator', {
			configurable: true,
			writable: true,
			value: { credentials: { get: async (options) => { lastOptions = options; return nextAnswer; } } },
		});
	});

	afterEach(() => {
		for (const name of ['window', 'navigator']) {
			if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
			else delete globalThis[name];
		}
	});

	function answer({ verified = true, secret = secretOf(5) } = {}) {
		const data = new Uint8Array(37);
		data[32] = verified ? 0x05 : 0x01;
		return {
			rawId: Buffer.from(CREDENTIAL, 'base64url'),
			response: { authenticatorData: data.buffer },
			getClientExtensionResults: () => (secret ? { prf: { results: { first: new Uint8Array(secret).buffer } } } : {}),
		};
	}

	const passkeys = [{ credentialId: CREDENTIAL, transports: ['internal'] }];

	it('asks every passkey for its secret with the fixed input, verified', async () => {
		nextAnswer = answer();
		await lock.verifyFingerprintWithSecret(passkeys);
		assert.equal(Buffer.from(lastOptions.publicKey.extensions.prf.eval.first).toString(), 'freeman/e2ee/v1/passkey-prf');
		assert.equal(lastOptions.publicKey.userVerification, 'required');
	});

	it('hands the secret back and to the listener, each its own copy', async () => {
		nextAnswer = answer();
		const heard = [];
		const stop = lock.setFingerprintSecretListener((credentialId, secret) => heard.push({ credentialId, secret }));
		try {
			const result = await lock.verifyFingerprintWithSecret(passkeys);
			assert.equal(result.credentialId, CREDENTIAL);
			assert.ok(equalBytes(result.prfSecret, secretOf(5)));
			assert.equal(heard.length, 1);
			assert.equal(heard[0].credentialId, CREDENTIAL);
			assert.notEqual(heard[0].secret, result.prfSecret);
			result.prfSecret.fill(0);
			assert.ok(equalBytes(heard[0].secret, secretOf(5)));
		} finally {
			stop();
		}
	});

	it('releases nothing when the device didn\u2019t check who it was', async () => {
		nextAnswer = answer({ verified: false });
		const heard = [];
		const stop = lock.setFingerprintSecretListener((...args) => heard.push(args));
		try {
			assert.equal(await lock.verifyFingerprintWithSecret(passkeys), null);
			assert.equal(heard.length, 0);
		} finally {
			stop();
		}
	});

	it('a passkey without a secret, or with the wrong size of one, still unlocks the app', async () => {
		const heard = [];
		const stop = lock.setFingerprintSecretListener((...args) => heard.push(args));
		try {
			nextAnswer = answer({ secret: null });
			assert.deepEqual(await lock.verifyFingerprintWithSecret(passkeys), { credentialId: CREDENTIAL, prfSecret: null });
			nextAnswer = answer({ secret: new Uint8Array(16).fill(3) });
			assert.deepEqual(await lock.verifyFingerprintWithSecret(passkeys), { credentialId: CREDENTIAL, prfSecret: null });
			assert.equal(await lock.verifyFingerprint(passkeys), CREDENTIAL);
			assert.equal(heard.length, 0);
		} finally {
			stop();
		}
	});

	it('stopping one listener leaves a later one alone', async () => {
		const first = [];
		const second = [];
		const stopFirst = lock.setFingerprintSecretListener((...args) => first.push(args));
		const stopSecond = lock.setFingerprintSecretListener((...args) => second.push(args));
		stopFirst();
		nextAnswer = answer();
		await lock.verifyFingerprintWithSecret(passkeys);
		assert.equal(first.length, 0);
		assert.equal(second.length, 1);
		stopSecond();
	});
});
