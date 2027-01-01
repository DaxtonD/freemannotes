'use strict';

// A new recovery phrase, device side (src/core/e2ee/recoveryChange.ts), against the server's own
// code on the stand-in database. The phone makes it; the laptop, set up from the old phrase, picks
// up its new key; the old phrase opens nothing on the server any more and the new one opens
// everything. Then the awkward cases: an answer lost on the way back, another device's phrase
// winning, a refusal, a device the server slipped into the list, and a laptop that missed its key.
//
// Run individually:  node --test tests/e2ee-recovery-change.test.js

require('ts-node/register/transpile-only');

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { equalBytes } = require('../src/core/crypto/bytes.ts');
const { becomeDeviceWithPhrase, WrongPhraseError } = require('../src/core/e2ee/becomeDevice.ts');
const { createBecomeDeviceApi, createPasskeyCopyApi, createRecoveryChangeApi, PairingRequestError, PairingUnreachableError } = require('../src/core/e2ee/pairingApi.ts');
const { openPasskeyCopy, keepPasskeyCopy } = require('../src/core/e2ee/passkeyCopy.ts');
const recovery = require('../src/core/e2ee/recoveryChange.ts');
const { createRecoveryMasterKey, wrapRecoveryMasterKey } = require('../src/core/crypto/recovery.ts');
const { wrapSecret } = require('../src/core/crypto/contentKeys.ts');
const { exportIdentityPrivateKey, generateIdentityKey } = require('../src/core/crypto/identityKeys.ts');
const { phraseSecret } = require('../src/core/e2ee/recoveryPhrase.ts');

const OLD = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];
const NEW = ['cactus', 'ribbon', 'meadow', 'lantern', 'walnut', 'glacier'];
const CREDENTIAL = 'cHJmLXBhc3NrZXktb25l';
const secretOf = (seed) => new Uint8Array(32).fill(seed);

async function phoneAndLaptop({ workspaces = 2 } = {}) {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const workspaceIds = [];
	for (let i = 0; i < workspaces; i += 1) {
		const workspaceId = randomUUID();
		const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId, appDeviceId: 'phone', phraseWords: OLD });
		await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
		await keys.confirmSetup(phoneStore, userId);
		bridge.addEncryptedWorkspace(workspaceId, userId);
		workspaceIds.push(workspaceId);
	}
	const laptopStore = createMemoryKeyStore();
	await becomeDeviceWithPhrase({ store: laptopStore, api: createBecomeDeviceApi(), userId, appDeviceId: 'laptop', words: OLD, workspaceIds });
	await bridge.db.userPasskey.create({ data: { id: randomUUID(), userId, credentialId: CREDENTIAL, prfEnabled: true } });
	return { userId, workspaceIds, phoneStore, laptopStore };
}

const api = () => createRecoveryChangeApi();
const serverGeneration = async (userId) => (await bridge.db.e2eeIdentity.findUnique({ where: { userId } })).recoveryGeneration;

beforeEach(() => bridge.reset());

describe('a new recovery phrase', () => {
	it('replaces the key: the old phrase opens nothing, the new one everything', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		const result = await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		assert.equal(result.generation, 1);
		assert.equal(await serverGeneration(userId), 1);
		const phone = await phoneStore.getPerson(userId);
		assert.equal(phone.recoveryGeneration, 1);
		assert.equal(phone.pendingRecovery, null);

		await assert.rejects(
			becomeDeviceWithPhrase({ store: createMemoryKeyStore(), api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: OLD, workspaceIds }),
			WrongPhraseError,
		);
		const tablet = createMemoryKeyStore();
		const opened = await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: NEW, workspaceIds });
		assert.deepEqual(opened.opened.sort(), [...workspaceIds].sort());
		for (const workspaceId of workspaceIds) {
			assert.ok(equalBytes(await keys.openWorkspaceKey(tablet, userId, workspaceId), await keys.openWorkspaceKey(phoneStore, userId, workspaceId)));
		}
		assert.equal((await tablet.getPerson(userId)).recoveryGeneration, 1);
	});

	it('the laptop picks up its new key, once', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: laptopStore, api: api(), userId }), 'picked-up');
		const laptop = await laptopStore.getPerson(userId);
		assert.equal(laptop.recoveryGeneration, 1);
		assert.ok(equalBytes(laptop.recoveryMasterKey, (await phoneStore.getPerson(userId)).recoveryMasterKey));
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: laptopStore, api: api(), userId }), 'current');
		// And the laptop's next passkey copy is of the new key.
		assert.equal(await keepPasskeyCopy({ store: laptopStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) }), 'made');
	});

	it('every passkey copy of the old key goes, and the fingerprint asked first gets one of the new', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		await keepPasskeyCopy({ store: phoneStore, api: createPasskeyCopyApi(), userId, credentialId: CREDENTIAL, prfSecret: secretOf(1) });
		assert.equal(bridge.db.e2eePasskeyWrap.rows.size, 1);
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds, passkey: { credentialId: CREDENTIAL, prfSecret: secretOf(1) } });
		const row = bridge.db.e2eePasskeyWrap.rows.get(`${userId}|${CREDENTIAL}`);
		assert.equal(row.generation, 1);
		const opened = await openPasskeyCopy({ wrapped: new Uint8Array(row.wrapped), prfSecret: secretOf(1), userId, credentialId: CREDENTIAL, generation: 1 });
		assert.ok(equalBytes(opened, (await phoneStore.getPerson(userId)).recoveryMasterKey));
	});

	it('a workspace deleted a moment ago, still waiting for the cleanup, is no reason to refuse', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		bridge.db.workspaces.get(workspaceIds[1]).deletedAt = new Date();
		// The app's list no longer has it, and the server won't hand its keys out.
		const result = await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds: [workspaceIds[0]] });
		assert.equal(result.generation, 1);
		const left = await bridge.db.e2eeWorkspaceKey.findMany({ where: { userId, recipient: 'recovery' } });
		assert.deepEqual(left.map((row) => row.workspaceId), [workspaceIds[0]], "the deleted one's copy under the old key went");
	});

	it('a stale device picks up first, then makes the next phrase', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		const result = await recovery.makeNewRecoveryPhrase({ store: laptopStore, api: api(), userId, words: OLD, workspaceIds });
		assert.equal(result.generation, 2);
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: phoneStore, api: api(), userId }), 'picked-up');
		assert.ok(equalBytes((await phoneStore.getPerson(userId)).recoveryMasterKey, (await laptopStore.getPerson(userId)).recoveryMasterKey));
	});
});

describe('when things go wrong', () => {
	it('an answer lost on the way back: the next pick-up finds the change was ours', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		const before = (await phoneStore.getPerson(userId)).recoveryMasterKey;
		const losing = { ...api() };
		const realPost = losing.postRecoveryChange;
		losing.postRecoveryChange = async (body) => {
			await realPost(body);
			throw new PairingUnreachableError('e2ee-recovery-change');
		};
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: phoneStore, api: losing, userId, words: NEW, workspaceIds }), PairingUnreachableError);
		const waiting = await phoneStore.getPerson(userId);
		assert.equal(waiting.recoveryGeneration, 0);
		assert.equal(waiting.pendingRecovery.generation, 1);
		assert.ok(equalBytes(waiting.recoveryMasterKey, before));

		assert.equal(await recovery.pickUpRecoveryDelivery({ store: phoneStore, api: api(), userId }), 'picked-up');
		const settled = await phoneStore.getPerson(userId);
		assert.equal(settled.recoveryGeneration, 1);
		assert.equal(settled.pendingRecovery, null);
		assert.ok(!equalBytes(settled.recoveryMasterKey, before));
		// The key it settled on is the one the new phrase opens.
		const tablet = createMemoryKeyStore();
		await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: NEW, workspaceIds });
		assert.ok(equalBytes((await tablet.getPerson(userId)).recoveryMasterKey, settled.recoveryMasterKey));
	});

	function losingAnswers() {
		const losing = { ...api() };
		const realPost = losing.postRecoveryChange;
		losing.postRecoveryChange = async (body) => {
			await realPost(body);
			throw new PairingUnreachableError('e2ee-recovery-change');
		};
		return losing;
	}

	it('trying again with the same words after a lost answer finds it already went through', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: phoneStore, api: losingAnswers(), userId, words: NEW, workspaceIds }), PairingUnreachableError);
		const pending = (await phoneStore.getPerson(userId)).pendingRecovery.recoveryMasterKey;
		const result = await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		assert.equal(result.generation, 1);
		assert.equal(await serverGeneration(userId), 1);
		assert.ok(equalBytes((await phoneStore.getPerson(userId)).recoveryMasterKey, pending));
	});

	it('trying again with other words after a lost answer makes those the phrase', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: phoneStore, api: losingAnswers(), userId, words: NEW, workspaceIds }), PairingUnreachableError);
		const result = await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: OLD, workspaceIds });
		assert.equal(result.generation, 2);
		const tablet = createMemoryKeyStore();
		await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: OLD, workspaceIds });
		assert.ok(equalBytes((await tablet.getPerson(userId)).recoveryMasterKey, (await phoneStore.getPerson(userId)).recoveryMasterKey));
	});

	it('a slow first attempt landing after the retry was sent still leaves this device with the key', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		// The first request is stuck on a bad connection: the device gives up waiting, the server hasn't seen it yet.
		let stuck = null;
		const slow = { ...api(), postRecoveryChange: async (body) => { stuck = body; throw new PairingUnreachableError('e2ee-recovery-change'); } };
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: phoneStore, api: slow, userId, words: NEW, workspaceIds }), PairingUnreachableError);
		// The retry goes, and the stuck one arrives just before it.
		const retry = { ...api() };
		const realPost = retry.postRecoveryChange;
		retry.postRecoveryChange = async (body) => {
			await realPost(stuck);
			return realPost(body);
		};
		const result = await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: retry, userId, words: NEW, workspaceIds });
		assert.equal(result.generation, 1);
		const phone = await phoneStore.getPerson(userId);
		assert.equal(phone.recoveryGeneration, 1);
		const tablet = createMemoryKeyStore();
		await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: NEW, workspaceIds });
		assert.ok(equalBytes((await tablet.getPerson(userId)).recoveryMasterKey, phone.recoveryMasterKey));
	});

	function expectChangedElsewhere(laptopStore, phoneStore, userId) {
		return async () => {
			const laptop = await laptopStore.getPerson(userId);
			// It took the phone's key instead, and holds no leftover of its own attempt.
			assert.equal(laptop.recoveryGeneration, 1);
			assert.equal(laptop.pendingRecovery, null);
			assert.ok(equalBytes(laptop.recoveryMasterKey, (await phoneStore.getPerson(userId)).recoveryMasterKey));
		};
	}

	it('another device\u2019s phrase landing just before this one is sent is not mistaken for it', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		const racing = { ...api() };
		const realPost = racing.postRecoveryChange;
		racing.postRecoveryChange = async (body) => {
			await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
			return realPost(body);
		};
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: laptopStore, api: racing, userId, words: OLD, workspaceIds }), recovery.RecoveryChangedElsewhereError);
		await expectChangedElsewhere(laptopStore, phoneStore, userId)();
		assert.equal(await serverGeneration(userId), 1);
	});

	it('another device\u2019s phrase landing while this one gathers the keys is caught too', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		const racing = { ...api() };
		const realRead = racing.readOwnKeysAndDevices;
		racing.readOwnKeysAndDevices = async () => {
			const seen = await realRead();
			racing.readOwnKeysAndDevices = realRead;
			await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
			return seen;
		};
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: laptopStore, api: racing, userId, words: OLD, workspaceIds }), recovery.RecoveryChangedElsewhereError);
		await expectChangedElsewhere(laptopStore, phoneStore, userId)();
	});

	it('a refusal drops the new key and keeps the old', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		const before = (await phoneStore.getPerson(userId)).recoveryMasterKey;
		// One workspace missing from the list: the server refuses the whole change.
		await assert.rejects(
			recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds: workspaceIds.slice(1) }),
			(error) => error instanceof PairingRequestError && error.code === 'E2EE_WORKSPACES_CHANGED',
		);
		const after = await phoneStore.getPerson(userId);
		assert.equal(after.pendingRecovery, null);
		assert.equal(after.recoveryGeneration, 0);
		assert.ok(equalBytes(after.recoveryMasterKey, before));
		assert.equal(await serverGeneration(userId), 0);
	});

	it('a device the server slipped into the list stops the change before anything is sent', async () => {
		const { userId, workspaceIds, phoneStore } = await phoneAndLaptop();
		const laptopRow = (await bridge.db.e2eeDevice.findMany({ where: { userId } })).find((row) => row.appDeviceId === 'laptop');
		await bridge.db.e2eeDevice.create({ data: { ...laptopRow, keyId: randomBytes(16).toString('hex'), signature: randomBytes(laptopRow.signature.length), createdAt: new Date() } });
		let posted = false;
		const watching = { ...api(), postRecoveryChange: async () => { posted = true; return { generation: 1 }; } };
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: phoneStore, api: watching, userId, words: NEW, workspaceIds }), /not signed by the person/);
		assert.equal(posted, false);
		assert.equal(await serverGeneration(userId), 0);
	});

	it('a laptop that missed its new key is told, and makes no phrase', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		await bridge.db.e2eeRecoveryDelivery.deleteMany({ where: { userId } });
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: laptopStore, api: api(), userId }), 'no-delivery');
		await assert.rejects(recovery.makeNewRecoveryPhrase({ store: laptopStore, api: api(), userId, words: OLD, workspaceIds }), recovery.RecoveryOutOfDateError);
		assert.equal(await serverGeneration(userId), 1);
	});

	it('a delivery sealed for another generation does not open', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		// The server says 2 and hands over the generation-1 delivery as if it were 2's.
		await bridge.db.e2eeIdentity.update({ where: { userId }, data: { recoveryGeneration: 2 } });
		for (const row of bridge.db.e2eeRecoveryDelivery.rows.values()) row.generation = 2;
		await assert.rejects(recovery.pickUpRecoveryDelivery({ store: laptopStore, api: api(), userId }));
		assert.equal((await laptopStore.getPerson(userId)).recoveryGeneration, 0);
	});
});

describe('a device that missed a new phrase takes it from the words, typed once', () => {
	async function laptopLeftBehind() {
		const world = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: world.phoneStore, api: api(), userId: world.userId, words: NEW, workspaceIds: world.workspaceIds });
		await bridge.db.e2eeRecoveryDelivery.deleteMany({ where: { userId: world.userId } });
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: world.laptopStore, api: api(), userId: world.userId }), 'no-delivery');
		return world;
	}

	it('the new words give it the new key, and it can make the next phrase itself', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await laptopLeftBehind();
		assert.equal(await recovery.adoptNewPhrase({ store: laptopStore, api: api(), userId, words: NEW }), 'adopted');
		const laptop = await laptopStore.getPerson(userId);
		assert.equal(laptop.recoveryGeneration, 1);
		assert.ok(equalBytes(laptop.recoveryMasterKey, (await phoneStore.getPerson(userId)).recoveryMasterKey));
		assert.equal(await recovery.pickUpRecoveryDelivery({ store: laptopStore, api: api(), userId }), 'current');
		assert.equal((await recovery.makeNewRecoveryPhrase({ store: laptopStore, api: api(), userId, words: OLD, workspaceIds })).generation, 2);
	});

	it('the old words, or wrong ones, change nothing', async () => {
		const { userId, laptopStore } = await laptopLeftBehind();
		const before = await laptopStore.getPerson(userId);
		await assert.rejects(recovery.adoptNewPhrase({ store: laptopStore, api: api(), userId, words: OLD }), WrongPhraseError);
		const after = await laptopStore.getPerson(userId);
		assert.equal(after.recoveryGeneration, 0);
		assert.ok(equalBytes(after.recoveryMasterKey, before.recoveryMasterKey));
	});

	it('a device already up to date has nothing to take', async () => {
		const { userId, phoneStore } = await laptopLeftBehind();
		assert.equal(await recovery.adoptNewPhrase({ store: phoneStore, api: api(), userId, words: NEW }), 'current');
	});

	it('a kit and identity the server made up between them do not pass, even with the right words', async () => {
		const { userId, laptopStore } = await laptopLeftBehind();
		// Say the server (or a mixed-up row) holds a kit for these very words, around an identity that
		// isn't this person's: the words open it, but it must unlock the identity this device holds.
		const fakeRmk = createRecoveryMasterKey();
		const fakeIdentity = await generateIdentityKey();
		const pkcs8 = await exportIdentityPrivateKey(fakeIdentity);
		await bridge.db.e2eeIdentity.update({
			where: { userId },
			data: {
				recoveryKit: Buffer.from(await wrapRecoveryMasterKey({ masterKey: fakeRmk, passphrase: phraseSecret(NEW), userId })),
				identityWrapped: Buffer.from(await wrapSecret(fakeRmk, pkcs8, { purpose: 'identity-key', scopeId: userId, epoch: 0 })),
			},
		});
		await assert.rejects(recovery.adoptNewPhrase({ store: laptopStore, api: api(), userId, words: NEW }));
		assert.equal((await laptopStore.getPerson(userId)).recoveryGeneration, 0);
	});
});

describe('typing the phrase on a device, whatever it holds', () => {
	const { openWithPhrase } = require('../src/core/e2ee/openWithPhrase.ts');
	const run = (store, userId, words, workspaceIds) =>
		openWithPhrase({ store, becomeApi: createBecomeDeviceApi(), recoveryApi: api(), userId, appDeviceId: 'laptop', words, workspaceIds });

	it('a device that missed the new phrase opens a workspace made since, and says so truthfully', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore } = await phoneAndLaptop();
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: api(), userId, words: NEW, workspaceIds });
		await bridge.db.e2eeRecoveryDelivery.deleteMany({ where: { userId } });
		// Made on the phone after the change: its recovery copy is under the new key only.
		const garden = randomUUID();
		const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId: garden, appDeviceId: 'phone', phraseWords: NEW });
		await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId: garden, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
		bridge.addEncryptedWorkspace(garden, userId);
		const all = [...workspaceIds, garden];

		const result = await run(laptopStore, userId, NEW, all);
		assert.equal(result.caughtUp, true);
		assert.deepEqual([...result.opened].sort(), [...all].sort());
		assert.deepEqual(result.failed, []);
		assert.ok(equalBytes(await keys.openWorkspaceKey(laptopStore, userId, garden), await keys.openWorkspaceKey(phoneStore, userId, garden)));
	});

	it('an up-to-date device still checks the words: wrong ones are not taken as right', async () => {
		const { userId, workspaceIds, laptopStore } = await phoneAndLaptop();
		await assert.rejects(run(laptopStore, userId, NEW, workspaceIds), WrongPhraseError);
		const result = await run(laptopStore, userId, OLD, workspaceIds);
		assert.equal(result.caughtUp, false);
		assert.deepEqual([...result.opened].sort(), [...workspaceIds].sort());
	});

	it('a device with no keys becomes one of your devices', async () => {
		const { userId, workspaceIds } = await phoneAndLaptop();
		const tablet = createMemoryKeyStore();
		const result = await run(tablet, userId, OLD, workspaceIds);
		assert.equal(result.caughtUp, false);
		assert.deepEqual([...result.opened].sort(), [...workspaceIds].sort());
		assert.ok(await tablet.getPerson(userId));
	});
});
