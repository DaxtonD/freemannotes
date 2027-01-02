'use strict';

// Becoming another device of a person (src/core/e2ee/becomeDevice.ts, plan decision 46): from the
// recovery master key, which the check between two devices hands over (phase 4) and the phrase gives
// back (phase 5). Run against the server's own code (server/e2eeKeys.js) over a stand-in database, so
// what the device sends is what the server takes. What's pinned down: the device ends up opening the
// same workspace keys, a server that lies about the identity is caught, nothing is kept or registered
// on a wrong key, and a workspace made later on another device can be adopted too.
//
// Run individually:  node --test tests/e2ee-become-device.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const { makeDb } = require('./helpers/e2eeDb');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { becomeDevice, adoptWorkspaceKeys, AlreadyHasKeysError, NoIdentityError } = require('../src/core/e2ee/becomeDevice.ts');
const { phraseSecret } = require('../src/core/e2ee/recoveryPhrase.ts');
const { fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { openRecoveryKit } = require('../src/core/crypto/recovery.ts');
const { generateIdentityKey } = require('../src/core/crypto/identityKeys.ts');
const { DecryptionError, UntrustedKeyError } = require('../src/core/crypto/errors.ts');
const { equalBytes, randomBytes } = require('../src/core/crypto/bytes.ts');

const WORDS = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];

/** The server's code as the device's api, through JSON as it travels. */
function apiFor(db, userId, { failUploads = false } = {}) {
	const json = (value) => JSON.parse(JSON.stringify(value));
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
			if (failUploads) throw new Error('offline');
			await serverKeys.addOwnDeviceWrap(db, { userId, workspaceId, raw: json(body) });
		},
	};
}

/** The phone makes encrypted workspaces, as phase 3 does, and the server keeps what it keeps. */
async function phoneMakes(db, phoneStore, userId, workspaceIds) {
	for (const [index, workspaceId] of workspaceIds.entries()) {
		const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId, appDeviceId: 'phone', phraseWords: index === 0 ? WORDS : null });
		const parsed = serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload)));
		// The workspace itself, as the create route makes it in the same transaction.
		await db.workspace.create({ data: { id: workspaceId, ownerUserId: userId } });
		await serverKeys.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: parsed });
		await keys.confirmSetup(phoneStore, userId);
	}
	return phoneStore.getPerson(userId);
}

async function world(workspaceCount = 2) {
	const db = makeDb();
	const userId = randomUUID();
	const phoneStore = createMemoryKeyStore();
	const workspaceIds = Array.from({ length: workspaceCount }, () => randomUUID());
	const phone = await phoneMakes(db, phoneStore, userId, workspaceIds);
	return { db, userId, phoneStore, workspaceIds, phone };
}

describe('becoming another device of yours', () => {
	it('after the check: opens the same workspace keys as the phone, and the server knows the new device', async () => {
		const { db, userId, phoneStore, workspaceIds, phone } = await world(2);
		const laptopStore = createMemoryKeyStore();
		const api = apiFor(db, userId);
		const result = await becomeDevice({
			store: laptopStore,
			api,
			userId,
			appDeviceId: 'laptop',
			recoveryMasterKey: phone.recoveryMasterKey,
			expectedIdentityPublicKey: phone.identityPublicKey,
			workspaceIds,
		});
		assert.deepEqual(result.opened.sort(), [...workspaceIds].sort());
		assert.deepEqual(result.failed, []);
		for (const workspaceId of workspaceIds) {
			const onPhone = await keys.openWorkspaceKey(phoneStore, userId, workspaceId);
			const onLaptop = await keys.openWorkspaceKey(laptopStore, userId, workspaceId);
			assert.ok(equalBytes(onPhone, onLaptop), workspaceId);
		}
		// The server has the laptop as a device, with its own copy of each key.
		const me = await serverKeys.readOwnE2ee(db, userId);
		assert.deepEqual(me.devices.map((d) => d.appDeviceId).sort(), ['laptop', 'phone']);
		for (const workspaceId of workspaceIds) {
			const rows = await serverKeys.readOwnWorkspaceKeys(db, { userId, workspaceId, deviceKeyId: result.deviceKeyId });
			assert.ok(rows.some((row) => row.recipient === result.deviceKeyId), workspaceId);
		}
		// And the laptop can make the next encrypted workspace without being asked for the phrase.
		const next = randomUUID();
		const payload = await keys.prepareEncryptedWorkspace({ store: laptopStore, userId, workspaceId: next, appDeviceId: 'laptop' });
		assert.equal(payload.deviceKeyId, result.deviceKeyId);
		assert.equal(payload.setup, undefined);
	});

	it('after recovery: the phrase alone gets there', async () => {
		const { db, userId, phoneStore, workspaceIds } = await world(1);
		const me = await serverKeys.readOwnE2ee(db, userId);
		const recoveryMasterKey = await openRecoveryKit({ kit: fromBase64Url(me.identity.recoveryKit), passphrase: phraseSecret(WORDS), userId });
		const laptopStore = createMemoryKeyStore();
		const result = await becomeDevice({ store: laptopStore, api: apiFor(db, userId), userId, appDeviceId: 'laptop', recoveryMasterKey, expectedIdentityPublicKey: null, workspaceIds });
		assert.deepEqual(result.opened, workspaceIds);
		assert.ok(equalBytes(await keys.openWorkspaceKey(phoneStore, userId, workspaceIds[0]), await keys.openWorkspaceKey(laptopStore, userId, workspaceIds[0])));
	});

	it('catches a server that hands over a different identity than the other device sent, before keeping anything', async () => {
		const { db, userId, workspaceIds, phone } = await world(1);
		const laptopStore = createMemoryKeyStore();
		const api = apiFor(db, userId);
		const someoneElse = await generateIdentityKey();
		await assert.rejects(
			becomeDevice({ store: laptopStore, api, userId, appDeviceId: 'laptop', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: someoneElse.publicKey, workspaceIds }),
			UntrustedKeyError
		);
		assert.equal(await laptopStore.getPerson(userId), null);
		assert.deepEqual(api.calls, []);
	});

	it('also catches a server that swaps the public key under the right wrapped private key', async () => {
		const { db, userId, workspaceIds, phone } = await world(1);
		const someoneElse = await generateIdentityKey();
		db.e2eeIdentity.rows.get(userId).identityPublicKey = Buffer.from(someoneElse.publicKey);
		const laptopStore = createMemoryKeyStore();
		const api = apiFor(db, userId);
		// Recovery path, where nothing was sent to compare with: the halves don't match.
		await assert.rejects(becomeDevice({ store: laptopStore, api, userId, appDeviceId: 'laptop', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: null, workspaceIds }), /do not match/);
		assert.deepEqual(api.calls, []);
	});

	it('keeps and registers nothing on a wrong master key', async () => {
		const { db, userId, workspaceIds } = await world(1);
		const laptopStore = createMemoryKeyStore();
		const api = apiFor(db, userId);
		await assert.rejects(becomeDevice({ store: laptopStore, api, userId, appDeviceId: 'laptop', recoveryMasterKey: randomBytes(32), expectedIdentityPublicKey: null, workspaceIds }), DecryptionError);
		assert.equal(await laptopStore.getPerson(userId), null);
		assert.deepEqual(api.calls, []);
	});

	it('refuses on a device that already has keys, and when there is nothing to join', async () => {
		const { db, userId, phoneStore, workspaceIds, phone } = await world(1);
		await assert.rejects(
			becomeDevice({ store: phoneStore, api: apiFor(db, userId), userId, appDeviceId: 'phone', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: null, workspaceIds }),
			AlreadyHasKeysError
		);
		const newcomer = randomUUID();
		await assert.rejects(
			becomeDevice({ store: createMemoryKeyStore(), api: apiFor(db, newcomer), userId: newcomer, appDeviceId: 'x', recoveryMasterKey: randomBytes(32), expectedIdentityPublicKey: null, workspaceIds: [] }),
			NoIdentityError
		);
	});

	it('adopts a workspace the phone makes later, and opens a key whose upload failed', async () => {
		const { db, userId, phoneStore, workspaceIds, phone } = await world(1);
		const laptopStore = createMemoryKeyStore();
		await becomeDevice({ store: laptopStore, api: apiFor(db, userId), userId, appDeviceId: 'laptop', recoveryMasterKey: phone.recoveryMasterKey, expectedIdentityPublicKey: phone.identityPublicKey, workspaceIds });

		// The phone makes another one afterwards; the laptop has no copy of its key yet.
		const later = randomUUID();
		await phoneMakes(db, phoneStore, userId, [later]);
		assert.equal(await keys.openWorkspaceKey(laptopStore, userId, later), null);

		const offline = apiFor(db, userId, { failUploads: true });
		const adopted = await adoptWorkspaceKeys({ store: laptopStore, api: offline, userId, workspaceIds: [...workspaceIds, later, 'not-a-workspace'] });
		assert.deepEqual(adopted.opened.sort(), [...workspaceIds, later].sort());
		assert.deepEqual(adopted.failed, ['not-a-workspace']);
		// Only the new one needed work: the first was already here.
		assert.deepEqual(offline.calls, [`wrap ${later}`]);
		assert.ok(equalBytes(await keys.openWorkspaceKey(phoneStore, userId, later), await keys.openWorkspaceKey(laptopStore, userId, later)));
	});
});
