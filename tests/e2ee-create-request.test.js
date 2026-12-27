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
const { sendEncryptedCreate } = require('../src/core/e2ee/encryptedWorkspaceApi.ts');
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

	it("keeps everything when the server can't be reached, so the queue can send the same key later", async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		globalThis.fetch = async () => {
			throw new TypeError('Failed to fetch');
		};
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p', phraseWords: WORDS })).kind, 'unreachable');
		const before = await keys.openWorkspaceKey(store, userId, workspaceId);
		assert.ok(before);
		assert.ok((await store.getPerson(userId)).pendingSetup, 'still to be confirmed');

		for (const status of [502, 503, 504]) {
			answer(status, { error: 'Bad gateway' });
			assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p' })).kind, 'unreachable');
		}
		// The replay: no phrase needed, the same key, the setup sent again.
		answer(201, { workspace: { id: workspaceId, name: 'F', encrypted: true } });
		assert.equal((await sendEncryptedCreate({ store, userId, workspaceId, name: 'F', appDeviceId: 'p' })).kind, 'created');
		const last = sent[sent.length - 1].body.e2ee;
		assert.ok(last.setup);
		assert.deepEqual(await keys.openWorkspaceKey(store, userId, workspaceId), before);
	});

	it('throws away an identity the server already has a different one of', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		answer(409, { error: 'you already have an encrypted-workspaces identity', code: 'E2EE_IDENTITY_EXISTS' });
		const outcome = await sendEncryptedCreate({ store, userId, workspaceId: randomUUID(), name: 'F', appDeviceId: 'p', phraseWords: WORDS });
		assert.equal(outcome.kind, 'identity-exists');
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), false);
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

	it('says so when this device has no keys for a queued create any more', async () => {
		const store = createMemoryKeyStore();
		globalThis.fetch = async () => {
			throw new Error('should not be called');
		};
		const outcome = await sendEncryptedCreate({ store, userId: randomUUID(), workspaceId: randomUUID(), name: 'F', appDeviceId: 'p' });
		assert.equal(outcome.kind, 'no-keys');
	});
});
