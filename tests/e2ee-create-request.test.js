'use strict';

// Making an encrypted workspace from the device (src/core/e2ee/encryptedWorkspaceApi.ts): what
// happens to the keys on this device for each answer the server can give. The keys are made before
// the request, so every answer has to leave the device in a state that's right: kept when the
// server has them or may still get them, gone when it never will.
//
// Run individually:  node --test tests/e2ee-create-request.test.js

require('ts-node/register/transpile-only');

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

// src/core/network.ts pulls in the debug logger, which only loads in a browser. Its fetch helper is
// stood in for by plain fetch (timeouts aren't what's being tested).
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = {
	id: networkPath,
	filename: networkPath,
	loaded: true,
	exports: { fetchWithTimeout: (input, init = {}) => globalThis.fetch(input, init) },
};

const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { requestSetupGrant, sendEncryptedCreate, SetupGrantError } = require('../src/core/e2ee/encryptedWorkspaceApi.ts');
const serverKeys = require('../server/e2eeKeys');

const WORDS = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];

let realFetch;
let sent;

function answer(status, body) {
	globalThis.fetch = async (url, init) => {
		sent.push({ url, body: JSON.parse(init.body) });
		return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
	};
}

beforeEach(() => {
	realFetch = globalThis.fetch;
	sent = [];
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

describe('sending an encrypted create', () => {
	it('sends the id, the name and keys the server accepts, and confirms the setup once made', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		answer(201, { workspace: { id: workspaceId, name: 'Family', encrypted: true } });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId, name: 'Family', appDeviceId: 'phone', phraseWords: WORDS });
		assert.equal(outcome.kind, 'created');
		assert.equal(sent.length, 1);
		assert.equal(sent[0].url, '/api/workspaces');
		assert.equal(sent[0].body.id, workspaceId);
		assert.equal(sent[0].body.name, 'Family');
		assert.equal(sent[0].body.encrypted, true);
		// The server's own parser takes it.
		const parsed = serverKeys.parseCreatePayload(sent[0].body.e2ee);
		assert.ok(parsed.setup);
		assert.equal((await store.getPerson(userId)).pendingSetup, null, 'confirmed');
	});

	// Plan decision 63: the account's first one is made on the server at Make, or not at all. The server
	// stores no first identity without the password's pass, and the password isn't kept to send later.
	it("the account's first one is never queued: can't reach the server, nothing is kept", async () => {
		const offline = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
		const ways = [
			['the request fails', () => { globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }; }],
			['a gateway error', () => answer(503, { error: 'Bad gateway' })],
			['the browser knows it is offline', () => { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } }); }],
		];
		try {
			for (const [how, make] of ways) {
				const store = createMemoryKeyStore();
				const userId = randomUUID();
				const workspaceId = randomUUID();
				make();
				assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', phraseWords: WORDS, setupGrant: 'g' })).kind, 'needs-connection', how);
				assert.equal(await store.getPerson(userId), null, `${how}: no setup left behind`);
				assert.equal(await keys.openWorkspaceKey(store, userId, workspaceId), null, `${how}: no key left behind`);
				if (offline) Object.defineProperty(globalThis, 'navigator', offline);
				else delete globalThis.navigator;
			}
		} finally {
			if (offline) Object.defineProperty(globalThis, 'navigator', offline);
			else delete globalThis.navigator;
		}
	});

	it('the first one carries the pass, which never reaches the key store; Make again after a failure works from the same words', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'F', appDeviceId: 'p', phraseWords: WORDS, setupGrant: 'pass-1' })).kind, 'needs-connection');
		const workspaceId = randomUUID();
		answer(201, { workspace: { id: workspaceId, name: 'F', encrypted: true } });
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', phraseWords: WORDS, setupGrant: 'pass-2' })).kind, 'created');
		assert.equal(sent.at(-1).body.e2ee.setup.grant, 'pass-2');
		assert.equal(serverKeys.parseCreatePayload(sent.at(-1).body.e2ee).setup.grant, 'pass-2', "the server's parser reads it");
		const person = await store.getPerson(userId);
		assert.equal(person.pendingSetup, null, 'confirmed');
		assert.equal(JSON.stringify(person).includes('pass-2'), false, 'the pass is not stored');
	});

	it('the first one answered "password needed" (the pass ran out): nothing kept, and the screen asks again', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		answer(403, { error: 'type your password', code: 'E2EE_PASSWORD_NEEDED' });
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', phraseWords: WORDS, setupGrant: 'old' })).kind, 'password-needed');
		assert.equal(await store.getPerson(userId), null);
		assert.equal(await keys.openWorkspaceKey(store, userId, workspaceId), null);
	});

	it("a later one still waits in the queue when the server can't be reached, keeping its key", async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		answer(201, { workspace: { id: randomUUID(), name: 'First', encrypted: true } });
		await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'First', appDeviceId: 'p', phraseWords: WORDS, setupGrant: 'g' });
		const workspaceId = randomUUID();
		globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'Second', appDeviceId: 'p' })).kind, 'unreachable');
		assert.ok(await keys.openWorkspaceKey(store, userId, workspaceId));
		for (const status of [502, 503, 504]) {
			answer(status, { error: 'Bad gateway' });
			assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'Second', appDeviceId: 'p', queued: true })).kind, 'unreachable');
		}
	});

	it('a queued first one from before this rule keeps the old handling: it waits, with its keys', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS });
		globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', queued: true })).kind, 'unreachable');
		assert.ok((await store.getPerson(userId)).pendingSetup);
		assert.ok(await keys.openWorkspaceKey(store, userId, workspaceId));
	});

	it('throws away an identity the server already has a different one of', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		answer(409, { error: 'you already have an encrypted-workspaces identity', code: 'E2EE_IDENTITY_EXISTS' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'F', appDeviceId: 'p', phraseWords: WORDS });
		assert.deepEqual(outcome, { kind: 'identity-exists', kept: false });
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), false);
	});

	// Another device set up first while this one was offline (attack review, 2026-12-28). The workspace
	// made here offline has notes under its key: throwing the keys away left them unreadable for good.
	it('a queued create answered "identity exists" keeps every key: its notes are under them', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const family = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: family, appDeviceId: 'p', phraseWords: WORDS });
		answer(409, { error: 'you already have an encrypted-workspaces identity', code: 'E2EE_IDENTITY_EXISTS' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId: family, name: 'Family', appDeviceId: 'p', queued: true });
		assert.deepEqual(outcome, { kind: 'identity-exists', kept: true });
		assert.ok(await keys.openWorkspaceKey(store, userId, family), 'Family still opens here');
		assert.ok((await store.getPerson(userId)).pendingSetup, 'the setup stays, to be carried over');
	});

	it('a new create answered "identity exists" drops its own key, but not a setup a queued workspace uses', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const family = randomUUID();
		const trip = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: family, appDeviceId: 'p', phraseWords: WORDS });
		answer(409, { error: 'you already have an encrypted-workspaces identity', code: 'E2EE_IDENTITY_EXISTS' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId: trip, name: 'Trip', appDeviceId: 'p' });
		assert.deepEqual(outcome, { kind: 'identity-exists', kept: true });
		assert.equal(await keys.openWorkspaceKey(store, userId, trip), null, 'made just now and never used');
		assert.ok(await keys.openWorkspaceKey(store, userId, family), 'Family, made offline, still opens');
	});

	it("drops a refused workspace's key, but keeps the person", async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		answer(409, { error: 'Workspace name already exists' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId, name: 'Taken', appDeviceId: 'p', phraseWords: WORDS });
		assert.deepEqual(outcome, { kind: 'refused', status: 409, message: 'Workspace name already exists' });
		assert.equal(await keys.openWorkspaceKey(store, userId, workspaceId), null);
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), true);
	});

	it('a queued create the server refuses keeps its key, and every note written under it', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		answer(400, { error: 'no' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', phraseWords: WORDS, queued: true });
		assert.equal(outcome.kind, 'refused');
		assert.ok(await keys.openWorkspaceKey(store, userId, workspaceId));
	});

	// The server stopped making encrypted workspaces (ENCRYPTED_WORKSPACES off) since this device asked.
	it('"switched off" says so by its code; a new one drops its key, a queued one keeps it and waits', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const fresh = randomUUID();
		const queued = randomUUID();
		const OFF = { error: 'encrypted workspaces are switched off on this server', code: 'ENCRYPTION_OFF' };
		answer(409, OFF);
		const made = await sendEncryptedCreate({ store, userId, workspaceId: fresh, name: 'Family', appDeviceId: 'p', phraseWords: WORDS });
		assert.deepEqual(made, { kind: 'refused', status: 409, message: OFF.error, code: 'ENCRYPTION_OFF' });
		assert.equal(await keys.openWorkspaceKey(store, userId, fresh), null);
		answer(409, OFF);
		const waiting = await sendEncryptedCreate({ store, userId, workspaceId: queued, name: 'Trip', appDeviceId: 'p', phraseWords: WORDS, queued: true });
		assert.equal(waiting.kind, 'refused');
		assert.equal(waiting.code, 'ENCRYPTION_OFF');
		assert.ok(await keys.openWorkspaceKey(store, userId, queued), 'its notes are under this key');
	});

	it('says which recovery phrase the recovery copy is under', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		answer(201, { workspace: { id: 'x' } });
		await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'F', appDeviceId: 'p', phraseWords: WORDS });
		assert.equal(sent[0].body.e2ee.recoveryGeneration, 0);
		const person = await store.getPerson(userId);
		await store.putPerson({ ...person, recoveryGeneration: 3 });
		await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'G', appDeviceId: 'p' });
		assert.equal(sent[1].body.e2ee.recoveryGeneration, 3);
		assert.equal(serverKeys.parseCreatePayload(sent[1].body.e2ee).recoveryGeneration, 3);
	});

	describe('a new phrase made on another device meanwhile', () => {
		const { sealKeyForDevice, unwrapSecret } = require('../src/core/crypto/contentKeys.ts');
		const { recoveryDeliveryDescriptor } = require('../src/core/e2ee/recoveryChange.ts');
		const { toBase64Url, fromBase64Url } = require('../src/core/e2ee/base64url.ts');
		const { equalBytes } = require('../src/core/crypto/bytes.ts');

		async function personWithDelivery(store, userId, newRmk) {
			const person = await store.getPerson(userId);
			const sealed = await sealKeyForDevice({
				secret: newRmk,
				descriptor: recoveryDeliveryDescriptor(userId, 1),
				recipient: { userId, identityPublicKey: person.identityPublicKey, encodedDeviceKeys: person.device.encoded, deviceSignature: person.device.signature },
				sender: { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey },
			});
			return {
				readDelivery: async () => ({ generation: 1, delivery: { generation: 1, sealed: toBase64Url(sealed) } }),
				readOwnKeysAndDevices: async () => ({ identity: null, devices: [] }),
			};
		}

		function answers(...replies) {
			globalThis.fetch = async (url, init) => {
				sent.push({ url, body: JSON.parse(init.body) });
				const [status, body] = replies.shift();
				return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
			};
		}

		async function confirmedPerson() {
			const store = createMemoryKeyStore();
			const userId = randomUUID();
			answer(201, { workspace: { id: 'first' } });
			await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'First', appDeviceId: 'p', phraseWords: WORDS });
			sent = [];
			return { store, userId };
		}

		it('picks up the new key and sends again, the same workspace key under the new recovery copy', async () => {
			const { store, userId } = await confirmedPerson();
			const workspaceId = randomUUID();
			const newRmk = new Uint8Array(32).fill(9);
			const recoveryApi = await personWithDelivery(store, userId, newRmk);
			answers([409, { error: 'changed', code: 'E2EE_RECOVERY_CHANGED' }], [201, { workspace: { id: workspaceId } }]);
			const outcome = await sendEncryptedCreate({ store, userId, workspaceId, name: 'Second', appDeviceId: 'p', recoveryApi });
			assert.equal(outcome.kind, 'created');
			assert.equal(sent.length, 2);
			assert.equal(sent[0].body.e2ee.recoveryGeneration, 0);
			assert.equal(sent[1].body.e2ee.recoveryGeneration, 1);
			assert.equal(sent[1].body.e2ee.workspaceKey.forDevice, sent[0].body.e2ee.workspaceKey.forDevice);
			const recoveryCopy = await unwrapSecret(newRmk, fromBase64Url(sent[1].body.e2ee.workspaceKey.forRecovery), { purpose: 'workspace-key', scopeId: workspaceId, epoch: 0 });
			assert.ok(equalBytes(recoveryCopy, await keys.openWorkspaceKey(store, userId, workspaceId)));
		});

		it('with nothing waiting for this device: nothing made, and only a queued workspace keeps its key', async () => {
			const { store, userId } = await confirmedPerson();
			const recoveryApi = { readDelivery: async () => ({ generation: 1, delivery: null }), readOwnKeysAndDevices: async () => ({ identity: null, devices: [] }) };
			const fresh = randomUUID();
			answer(409, { error: 'changed', code: 'E2EE_RECOVERY_CHANGED' });
			assert.deepEqual(await sendEncryptedCreate({ store, userId, workspaceId: fresh, name: 'New', appDeviceId: 'p', recoveryApi }), { kind: 'recovery-changed' });
			assert.equal(await keys.openWorkspaceKey(store, userId, fresh), null);
			const queued = randomUUID();
			assert.deepEqual(await sendEncryptedCreate({ store, userId, workspaceId: queued, name: 'Queued', appDeviceId: 'p', recoveryApi, queued: true }), { kind: 'recovery-changed' });
			assert.ok(await keys.openWorkspaceKey(store, userId, queued));
		});
	});

	it('says so when this device has no keys for a queued create any more', async () => {
		const store = createMemoryKeyStore();
		globalThis.fetch = async () => {
			throw new Error('should not be called');
		};
		const outcome = await sendEncryptedCreate({ store, userId: randomUUID(), workspaceId: randomUUID(), name: 'F', appDeviceId: 'p' });
		assert.equal(outcome.kind, 'no-keys');
	});
});

describe('asking for the first-setup pass', () => {
	it('sends the password, and hands back the pass', async () => {
		answer(200, { grant: '123.abc', expiresAt: '2026-12-28T12:30:00.000Z' });
		assert.deepEqual(await requestSetupGrant('hunter2!'), { grant: '123.abc', expiresAt: '2026-12-28T12:30:00.000Z' });
		assert.equal(sent[0].url, '/api/e2ee/setup-grant');
		assert.deepEqual(sent[0].body, { password: 'hunter2!' });
	});

	it('each way it can be refused has its own code', async () => {
		const cases = [
			[() => answer(403, { code: 'PASSWORD_WRONG' }), 'PASSWORD_WRONG'],
			[() => answer(429, { code: 'TOO_MANY_REQUESTS' }), 'TOO_MANY_REQUESTS'],
			[() => answer(409, { code: 'E2EE_IDENTITY_EXISTS' }), 'E2EE_IDENTITY_EXISTS'],
			[() => answer(503, { error: 'down' }), 'UNREACHABLE'],
			[() => { globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }; }, 'UNREACHABLE'],
			[() => answer(500, { error: 'boom' }), 'FAILED'],
			[() => answer(200, { nothing: true }), 'FAILED'],
		];
		for (const [make, code] of cases) {
			make();
			await assert.rejects(requestSetupGrant('x'), (error) => error instanceof SetupGrantError && error.code === code, code);
		}
	});
});
