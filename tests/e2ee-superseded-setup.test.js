'use strict';

// Two devices set up encryption for the same person, one of them offline (attack review, 2026-12-28).
//
// The phone, offline, makes the person's first encrypted workspace ("Family"): its own identity, its
// own device keys, its own recovery phrase, and Family's key sealed to them, all here, the request
// queued. Notes get written in Family. Meanwhile the laptop, online, sets up first. When the phone's
// queued create finally goes, the server already holds the laptop's identity and answers
// E2EE_IDENTITY_EXISTS. The phone used to throw its keys away, and Family's notes with them.
//
// Now the phone keeps them, knows it's in this state (workspaceKeys.ts isSupersededSetup), and setting
// it up with the laptop or the real phrase carries Family over: its key opened before anything is sent,
// sealed again to the phone's new keys in the same write that stores them (KeyStore.replacePerson).
// Family then goes to the server with the SAME key, so its notes open everywhere.
//
// Against the server's own code (server/e2eeKeys.js) over a stand-in database, as the other key tests.
//
// Run individually:  node --test tests/e2ee-superseded-setup.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const { makeDb } = require('./helpers/e2eeDb');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { becomeDevice, hasSupersededSetupHere, AlreadyHasKeysError, WrongPhraseError } = require('../src/core/e2ee/becomeDevice.ts');
const { openWithPhrase } = require('../src/core/e2ee/openWithPhrase.ts');
const { fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { unwrapSecret } = require('../src/core/crypto/contentKeys.ts');
const { equalBytes } = require('../src/core/crypto/bytes.ts');

const LAPTOP_WORDS = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];
const PHONE_WORDS = ['meadow', 'copper', 'lantern', 'riddle', 'walnut', 'ember'];

const json = (value) => JSON.parse(JSON.stringify(value));

/** The server's code as the device's api, through JSON as it travels. */
function apiFor(db, userId) {
	const calls = [];
	return {
		calls,
		readOwnKeys: async () => json(await serverKeys.readOwnE2ee(db, userId)),
		registerDevice: async (body) => {
			calls.push('register');
			return json(await serverKeys.registerOwnDevice(db, { userId, raw: json(body) }));
		},
		readWorkspaceKeys: async (workspaceId, deviceKeyId) => json(await serverKeys.readOwnWorkspaceKeys(db, { userId, workspaceId, deviceKeyId })),
		addDeviceWrap: async (workspaceId, body) => {
			calls.push(`wrap ${workspaceId}`);
			await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: json(body) });
		},
	};
}

async function send(db, userId, workspaceId, payload) {
	await serverKeys.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(json(payload)) });
}

async function race() {
	const db = makeDb();
	const userId = randomUUID();
	// The laptop sets up first, online: its workspace reaches the server.
	const laptopStore = createMemoryKeyStore();
	const work = randomUUID();
	await send(db, userId, work, await keys.prepareEncryptedWorkspace({ store: laptopStore, userId, workspaceId: work, appDeviceId: 'laptop', phraseWords: LAPTOP_WORDS }));
	await keys.confirmSetup(laptopStore, userId);
	const laptop = await laptopStore.getPerson(userId);
	// The phone, offline throughout, made its own first workspace, and wrote notes under its key.
	const phoneStore = createMemoryKeyStore();
	const family = randomUUID();
	const phonePayload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId: family, appDeviceId: 'phone', phraseWords: PHONE_WORDS });
	const familyKey = new Uint8Array(await keys.openWorkspaceKey(phoneStore, userId, family));
	return { db, userId, laptopStore, laptop, work, phoneStore, family, familyKey, phonePayload };
}

/** What the laptop's other device would be handed in the check: the master key and the identity. */
function setUpFromLaptop(world, api, store = world.phoneStore) {
	return becomeDevice({
		store,
		api,
		userId: world.userId,
		appDeviceId: 'phone',
		recoveryMasterKey: world.laptop.recoveryMasterKey,
		expectedIdentityPublicKey: world.laptop.identityPublicKey,
		workspaceIds: [world.work, world.family],
	});
}

describe('the race itself', () => {
	it("the server refuses the phone's setup, because the laptop's came first", async () => {
		const world = await race();
		await assert.rejects(send(world.db, world.userId, world.family, world.phonePayload), (error) => error.code === 'E2EE_IDENTITY_EXISTS');
	});

	it('the phone knows its keys lost; the laptop, and a phone the server has nothing for, do not', async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		assert.equal(await hasSupersededSetupHere({ store: world.phoneStore, api, userId: world.userId }), true);
		assert.equal(await hasSupersededSetupHere({ store: world.laptopStore, api, userId: world.userId }), false);
		const alone = createMemoryKeyStore();
		const someone = randomUUID();
		await keys.prepareEncryptedWorkspace({ store: alone, userId: someone, workspaceId: randomUUID(), appDeviceId: 'p', phraseWords: PHONE_WORDS });
		assert.equal(await hasSupersededSetupHere({ store: alone, api: apiFor(world.db, someone), userId: someone }), false, 'just not sent yet');
	});
});

describe('setting the phone up carries Family over', () => {
	it('from the laptop: Family comes along, under the real keys, and opens here', async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		const result = await setUpFromLaptop(world, api);
		assert.deepEqual(result.carriedOver, [world.family]);
		assert.deepEqual([...result.opened].sort(), [world.family, world.work].sort());
		assert.deepEqual(result.failed, []);
		const phone = await world.phoneStore.getPerson(world.userId);
		assert.ok(equalBytes(phone.identityPublicKey, world.laptop.identityPublicKey), "the phone has the person's identity now");
		assert.equal(phone.pendingSetup, null);
		assert.equal(await hasSupersededSetupHere({ store: world.phoneStore, api, userId: world.userId }), false);
		assert.deepEqual(await world.phoneStore.listWorkspaceIds(world.userId), [world.family, world.work].sort());
	});

	it('then Family goes to the server with the same key its notes are under, readable with the real phrase', async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		await setUpFromLaptop(world, api);
		// The queue's replay: the same call, now naming this device rather than carrying a setup. It
		// opens Family's row with the phone's new keys, so a bad re-seal would throw here.
		const payload = await keys.prepareEncryptedWorkspace({ store: world.phoneStore, userId: world.userId, workspaceId: world.family, appDeviceId: 'phone' });
		assert.equal(payload.setup, undefined);
		assert.ok(payload.deviceKeyId);
		await send(world.db, world.userId, world.family, payload);
		// The recovery copy the server now holds, under the laptop's master key: Family's own key.
		const sentKey = await unwrapSecret(world.laptop.recoveryMasterKey, fromBase64Url(payload.workspaceKey.forRecovery), { purpose: 'workspace-key', scopeId: world.family, epoch: 0 });
		assert.ok(equalBytes(sentKey, world.familyKey), 'the key the notes were written under');
	});

	it("with the real phrase: the same, and the phrase the phone showed is void", async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		const recoveryApi = new Proxy({}, { get: () => () => { throw new Error('a lost setup is not a device catching up on a new phrase'); } });
		await assert.rejects(
			openWithPhrase({ store: world.phoneStore, becomeApi: api, recoveryApi, userId: world.userId, appDeviceId: 'phone', words: PHONE_WORDS, workspaceIds: [world.work, world.family] }),
			WrongPhraseError,
		);
		assert.equal(api.calls.length, 0, 'nothing sent on the wrong words');
		assert.ok((await world.phoneStore.getPerson(world.userId)).pendingSetup, 'and nothing changed');
		const result = await openWithPhrase({ store: world.phoneStore, becomeApi: api, recoveryApi, userId: world.userId, appDeviceId: 'phone', words: LAPTOP_WORDS, workspaceIds: [world.work, world.family] });
		assert.deepEqual(result.carriedOver, [world.family]);
		assert.equal(result.caughtUp, false);
	});
});

describe('nothing is lost when it goes wrong', () => {
	it('a key that will not open stops the set-up before anything is sent, and changes nothing', async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		const [row] = await world.phoneStore.getWorkspaceKeys(world.userId, world.family);
		const damaged = new Uint8Array(row.sealed);
		damaged[damaged.length - 1] ^= 1;
		await world.phoneStore.putWorkspaceKey({ ...row, sealed: damaged });
		const before = await world.phoneStore.getPerson(world.userId);
		await assert.rejects(setUpFromLaptop(world, api));
		assert.deepEqual(api.calls, [], 'no device registered');
		assert.equal(await world.phoneStore.getPerson(world.userId), before, 'the old keys stay');
	});

	it('a failed write keeps the old keys and the workspace opening with them', async () => {
		const world = await race();
		const api = apiFor(world.db, world.userId);
		const before = await world.phoneStore.getPerson(world.userId);
		const stuck = { ...world.phoneStore, replacePerson: async () => { throw new Error('the key store is held open'); } };
		await assert.rejects(setUpFromLaptop(world, api, stuck), /held open/);
		assert.equal(await world.phoneStore.getPerson(world.userId), before);
		const [row] = await world.phoneStore.getWorkspaceKeys(world.userId, world.family);
		assert.ok(row, "Family's key is still here, sealed to the keys still here");
	});
});

describe('what is still refused', () => {
	it('a device holding the confirmed keys', async () => {
		const world = await race();
		await assert.rejects(setUpFromLaptop(world, apiFor(world.db, world.userId), world.laptopStore), AlreadyHasKeysError);
	});

	it("a phone whose setup the server took (the answer got lost): those are the person's keys", async () => {
		const db = makeDb();
		const userId = randomUUID();
		const store = createMemoryKeyStore();
		const family = randomUUID();
		await send(db, userId, family, await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: family, appDeviceId: 'phone', phraseWords: PHONE_WORDS }));
		const person = await store.getPerson(userId);
		assert.ok(person.pendingSetup, 'never confirmed here');
		const api = apiFor(db, userId);
		assert.equal(await hasSupersededSetupHere({ store, api, userId }), false);
		await assert.rejects(
			becomeDevice({ store, api, userId, appDeviceId: 'phone', recoveryMasterKey: person.recoveryMasterKey, expectedIdentityPublicKey: person.identityPublicKey, workspaceIds: [family] }),
			AlreadyHasKeysError,
		);
	});
});
