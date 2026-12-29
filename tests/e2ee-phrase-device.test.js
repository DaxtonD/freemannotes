'use strict';

// Setting up a device with the recovery phrase instead of another device (becomeDevice.ts,
// becomeDeviceWithPhrase): the right six words make it one of the person's devices holding the very
// workspace key the phone made; wrong words keep nothing here and register nothing on the server.
//
// Run individually:  node --test tests/e2ee-phrase-device.test.js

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
const { becomeDeviceWithPhrase, WrongPhraseError } = require('../src/core/e2ee/becomeDevice.ts');
const { createBecomeDeviceApi } = require('../src/core/e2ee/pairingApi.ts');

const PHRASE = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];

async function phoneWithWorkspace() {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const workspaceId = randomUUID();
	const phoneStore = createMemoryKeyStore();
	const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId, appDeviceId: 'phone', phraseWords: PHRASE });
	await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
	await keys.confirmSetup(phoneStore, userId);
	bridge.addEncryptedWorkspace(workspaceId, userId);
	return { userId, workspaceId, phoneStore };
}

beforeEach(() => bridge.reset());

it('the right words make this a device that opens the workspace', async () => {
	const { userId, workspaceId, phoneStore } = await phoneWithWorkspace();
	const laptopStore = createMemoryKeyStore();
	const result = await becomeDeviceWithPhrase({
		store: laptopStore,
		api: createBecomeDeviceApi(),
		userId,
		appDeviceId: 'laptop',
		// Typed loosely: capitals and spaces don't matter, the order does.
		words: ['Anchor ', 'velvet', ' ORBIT', 'harvest', 'pigeon', 'timber'],
		workspaceIds: [workspaceId],
	});
	assert.deepEqual(result.opened, [workspaceId]);
	const onLaptop = await keys.openWorkspaceKey(laptopStore, userId, workspaceId);
	const onPhone = await keys.openWorkspaceKey(phoneStore, userId, workspaceId);
	assert.ok(equalBytes(onLaptop, onPhone));
});

it('wrong words keep nothing and register nothing', async () => {
	const { userId, workspaceId } = await phoneWithWorkspace();
	const before = (await bridge.db.e2eeDevice.findMany({ where: { userId } })).length;
	const laptopStore = createMemoryKeyStore();
	await assert.rejects(
		becomeDeviceWithPhrase({
			store: laptopStore,
			api: createBecomeDeviceApi(),
			userId,
			appDeviceId: 'laptop',
			words: ['velvet', 'anchor', 'orbit', 'harvest', 'pigeon', 'timber'],
			workspaceIds: [workspaceId],
		}),
		WrongPhraseError,
	);
	assert.equal(await laptopStore.getPerson(userId), null);
	assert.equal((await bridge.db.e2eeDevice.findMany({ where: { userId } })).length, before);
});
