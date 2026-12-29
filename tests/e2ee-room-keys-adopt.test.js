'use strict';

// A device set up from your phone opens encrypted workspaces you make on the phone LATER, with no new
// check: the first room it connects in one picks up that workspace's recovery copy with the master
// key and seals it to itself (src/core/e2ee/roomKeys.ts, becomeDevice.ts adoptWorkspaceKeys). Real
// client calls, real routes, the stand-in database.
//
// Run individually:  node --test tests/e2ee-room-keys-adopt.test.js

require('ts-node/register/transpile-only');

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { equalBytes } = require('../src/core/crypto/bytes.ts');
const { becomeDevice } = require('../src/core/e2ee/becomeDevice.ts');
const { createBecomeDeviceApi } = require('../src/core/e2ee/pairingApi.ts');
const { createRoomKeyResolver } = require('../src/core/e2ee/roomKeys.ts');

async function makeWorkspace(store, userId, phraseWords) {
	const workspaceId = randomUUID();
	const payload = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'phone', phraseWords });
	const parsed = serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload)));
	await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: parsed });
	await keys.confirmSetup(store, userId);
	bridge.addEncryptedWorkspace(workspaceId, userId);
	return workspaceId;
}

beforeEach(() => bridge.reset());

it('opens a workspace made on the phone after the laptop was set up', async () => {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const first = await makeWorkspace(phoneStore, userId, ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber']);

	// The laptop becomes one of the person's devices, as the check's hand-over does.
	const phone = await phoneStore.getPerson(userId);
	const laptopStore = createMemoryKeyStore();
	const joined = await becomeDevice({
		store: laptopStore,
		api: createBecomeDeviceApi(),
		userId,
		appDeviceId: 'laptop',
		recoveryMasterKey: phone.recoveryMasterKey,
		expectedIdentityPublicKey: phone.identityPublicKey,
		workspaceIds: [first],
	});
	assert.deepEqual(joined.opened, [first]);

	// Later, on the phone: a second encrypted workspace. The laptop has never heard of its key.
	const second = await makeWorkspace(phoneStore, userId, undefined);
	const room = `${second}:${randomUUID()}`;
	assert.equal(await createRoomKeyResolver(laptopStore, userId)(room), null, 'without the server it waits, as before');

	const resolve = createRoomKeyResolver(laptopStore, userId, createBecomeDeviceApi());
	const [onLaptop, again] = await Promise.all([resolve(room), resolve(`${second}:${randomUUID()}`)]);
	assert.ok(onLaptop && again, 'the laptop opens rooms in the new workspace');
	const onPhone = await createRoomKeyResolver(phoneStore, userId)(room);
	assert.ok(equalBytes(onLaptop.roomKey, onPhone.roomKey), 'and with the same key the phone uses');
	assert.equal((await laptopStore.getWorkspaceKeys(userId, second)).length, 1, 'kept here once');
});

it('a device records the browser it was set up in, from the session, and removing it signs that browser out', async () => {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const first = await makeWorkspace(phoneStore, userId, ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber']);
	const phone = await phoneStore.getPerson(userId);
	bridge.browser = 'laptop-browser-id';
	const joined = await becomeDevice({ store: createMemoryKeyStore(), api: createBecomeDeviceApi(), userId, appDeviceId: 'laptop', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: phone.identityPublicKey, workspaceIds: [first] });
	bridge.browser = undefined;
	const row = (await bridge.db.e2eeDevice.findMany({ where: { userId } })).find((device) => device.keyId === joined.deviceKeyId);
	assert.equal(row.knownDeviceId, 'laptop-browser-id');

	// The phone removes the laptop, signed with the phone's keys (decision 55), through the real route.
	const { revokeOwnDevice } = require('../src/core/e2ee/pairingApi.ts');
	const { removeOwnDevice } = require('../src/core/e2ee/deviceRemoval.ts');
	await removeOwnDevice({ store: phoneStore, userId, deviceKeyId: joined.deviceKeyId, send: revokeOwnDevice });
	const signedOut = await bridge.db.browserSignOut.findMany({ where: { userId } });
	assert.deepEqual(signedOut.map((entry) => entry.knownDeviceId), ['laptop-browser-id']);
});

it('a device with no keys for this person is never handed any', async () => {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const workspaceId = await makeWorkspace(phoneStore, userId, ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber']);
	const resolve = createRoomKeyResolver(createMemoryKeyStore(), userId, createBecomeDeviceApi());
	assert.equal(await resolve(`${workspaceId}:${randomUUID()}`), null);
});

it('a server it can reach later still gets the room open', async () => {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const first = await makeWorkspace(phoneStore, userId, ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber']);
	const phone = await phoneStore.getPerson(userId);
	const laptopStore = createMemoryKeyStore();
	await becomeDevice({ store: laptopStore, api: createBecomeDeviceApi(), userId, appDeviceId: 'laptop', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: phone.identityPublicKey, workspaceIds: [first] });
	const second = await makeWorkspace(phoneStore, userId, undefined);
	const resolve = createRoomKeyResolver(laptopStore, userId, createBecomeDeviceApi());
	const room = `${second}:${randomUUID()}`;

	bridge.serverDown = true;
	assert.equal(await resolve(room), null, 'offline: the room waits');
	bridge.serverDown = false;
	assert.ok(await resolve(room), 'back online: the next connect opens it');
});
