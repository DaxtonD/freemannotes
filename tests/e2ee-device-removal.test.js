'use strict';

// Removing a device needs the person's identity signature, and a device acts only on a removal it
// can verify (encrypted-workspaces-plan.md decision 55).
//
// Before this, a stolen session alone could mark every device removed, and each device wiped its
// keys on seeing that, leaving only the recovery phrase. These tests sign on the app's side and
// check on the server's side with the same bytes, run a phone and a laptop through the real routes,
// and tamper with the server's records the ways an attacker who can write to them would: a removal
// with no signature, one signed by somebody else, and a removed device quietly brought back before
// a new recovery phrase.
//
// Run individually:  node --test tests/e2ee-device-removal.test.js

require('ts-node/register/transpile-only');

// The remembered removals live in localStorage, which Node doesn't have.
{
	const data = new Map();
	globalThis.localStorage = {
		getItem: (key) => (data.has(key) ? data.get(key) : null),
		setItem: (key, value) => { data.set(key, String(value)); },
		removeItem: (key) => { data.delete(key); },
		clear: () => data.clear(),
	};
}

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { toHex } = require('../src/core/crypto/bytes.ts');
const { generateIdentityKey, signAs } = require('../src/core/crypto/identityKeys.ts');
const { deviceRemovalMessage, signDeviceRemoval } = require('../src/core/crypto/deviceRemovalSignature.ts');
const { becomeDeviceWithPhrase } = require('../src/core/e2ee/becomeDevice.ts');
const { createBecomeDeviceApi, createRecoveryChangeApi, readOwnDevices, revokeOwnDevice } = require('../src/core/e2ee/pairingApi.ts');
const { NoKeysHereError, readThisDeviceStanding, removeOwnDevice } = require('../src/core/e2ee/deviceRemoval.ts');
const { readRemovedDevices, rememberRemovedDevices } = require('../src/core/e2ee/removedDevicesHere.ts');
const recovery = require('../src/core/e2ee/recoveryChange.ts');

const OLD = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];
const NEW = ['cactus', 'ribbon', 'meadow', 'lantern', 'walnut', 'glacier'];

async function phoneAndLaptop() {
	const userId = randomUUID();
	bridge.signedIn = userId;
	const phoneStore = createMemoryKeyStore();
	const workspaceId = randomUUID();
	const payload = await keys.prepareEncryptedWorkspace({ store: phoneStore, userId, workspaceId, appDeviceId: 'phone', phraseWords: OLD });
	await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
	await keys.confirmSetup(phoneStore, userId);
	bridge.addEncryptedWorkspace(workspaceId, userId);
	const laptopStore = createMemoryKeyStore();
	await becomeDeviceWithPhrase({ store: laptopStore, api: createBecomeDeviceApi(), userId, appDeviceId: 'laptop', words: OLD, workspaceIds: [workspaceId] });
	const phoneKeyId = toHex((await phoneStore.getPerson(userId)).device.keyId);
	const laptopKeyId = toHex((await laptopStore.getPerson(userId)).device.keyId);
	return { userId, workspaceIds: [workspaceId], phoneStore, laptopStore, phoneKeyId, laptopKeyId };
}

const standingOf = (store, userId) => readThisDeviceStanding({ store, userId, listDevices: readOwnDevices });
const laptopRow = async (userId, keyId) => (await bridge.db.e2eeDevice.findMany({ where: { userId } })).find((row) => row.keyId === keyId);

beforeEach(() => {
	bridge.reset();
	localStorage.clear();
});

describe('the signed bytes', () => {
	it('are the same on both sides, and a signature made here checks out there', async () => {
		const identity = await generateIdentityKey();
		const removal = { userId: randomUUID(), deviceKeyId: 'a'.repeat(32) };
		assert.deepEqual(Buffer.from(deviceRemovalMessage(removal)), serverKeys.deviceRemovalMessage(removal.userId, removal.deviceKeyId));
		const signature = Buffer.from(await signDeviceRemoval(identity, removal));
		const check = (message, sig = signature) => serverKeys.verifyIdentitySignature(Buffer.from(identity.publicKey), 'device-removal', message, sig);
		assert.equal(check(serverKeys.deviceRemovalMessage(removal.userId, removal.deviceKeyId)), true);
		assert.equal(check(serverKeys.deviceRemovalMessage(removal.userId, 'b'.repeat(32))), false, 'another device');
		assert.equal(check(serverKeys.deviceRemovalMessage(randomUUID(), removal.deviceKeyId)), false, 'another person');
	});

	it('cannot be replayed from another kind of statement the identity signed', async () => {
		const identity = await generateIdentityKey();
		const removal = { userId: randomUUID(), deviceKeyId: 'a'.repeat(32) };
		// The same bytes, signed for a different purpose: the purpose is part of what's signed.
		const otherPurpose = Buffer.from(await signAs(identity, 'recovery-change', deviceRemovalMessage(removal)));
		assert.equal(serverKeys.verifyIdentitySignature(Buffer.from(identity.publicKey), 'device-removal', serverKeys.deviceRemovalMessage(removal.userId, removal.deviceKeyId), otherPurpose), false);
	});
});

describe('removing a device, through the real routes', () => {
	it('the phone removes the laptop; the laptop sees a removal it can verify', async () => {
		const { userId, phoneStore, laptopStore, laptopKeyId } = await phoneAndLaptop();
		await removeOwnDevice({ store: phoneStore, userId, deviceKeyId: laptopKeyId, send: revokeOwnDevice });
		assert.ok(readRemovedDevices(userId).has(laptopKeyId), 'the phone remembers the removal it just made');
		const row = await laptopRow(userId, laptopKeyId);
		assert.ok(row.revokedAt && row.revocationSignature, 'removed, with the signature kept');
		assert.equal(await standingOf(laptopStore, userId), 'removed');
		assert.equal(await standingOf(phoneStore, userId), 'live');
	});

	it('a device that holds no keys has nothing to sign with, and sends nothing', async () => {
		const { userId, laptopKeyId } = await phoneAndLaptop();
		let sent = false;
		await assert.rejects(
			removeOwnDevice({ store: createMemoryKeyStore(), userId, deviceKeyId: laptopKeyId, send: async () => { sent = true; } }),
			(error) => error instanceof NoKeysHereError
		);
		assert.equal(sent, false);
		assert.equal((await laptopRow(userId, laptopKeyId)).revokedAt, null);
	});
});

describe('removing a device that had let people in, or been let in', () => {
	const wrapRow = (workspaceId, userId, recipient) => ({ workspaceId, userId, recipient, epoch: 0, wrapped: Buffer.alloc(8), senderUserId: userId });

	it("stops a check of someone else it was answering, and only that one", async () => {
		const { userId, workspaceIds, phoneStore, phoneKeyId, laptopKeyId } = await phoneAndLaptop();
		const session = (holderDeviceKeyId) => ({
			id: randomUUID(), purpose: 'person', userId: randomUUID(), holderUserId: userId, holderDeviceKeyId,
			workspaceId: workspaceIds[0], status: 'answering', expiresAt: new Date(Date.now() + 600_000),
		});
		const fromLaptop = await bridge.db.e2eePairingSession.create({ data: session(laptopKeyId) });
		const fromPhone = await bridge.db.e2eePairingSession.create({ data: session(phoneKeyId) });
		await removeOwnDevice({ store: phoneStore, userId, deviceKeyId: laptopKeyId, send: revokeOwnDevice });
		const after = async (id) => bridge.db.e2eePairingSession.findUnique({ where: { id } });
		assert.equal((await after(fromLaptop.id)).status, 'aborted');
		assert.equal((await after(fromLaptop.id)).abortReason, 'access-changed', 'both sides are told one of them dropped out');
		assert.equal((await after(fromPhone.id)).status, 'answering', 'a check answered on the phone carries on');
	});

	it('forgets an admission that has nothing left behind it, so they wait to be let in again', async () => {
		const { userId, workspaceIds, phoneStore, laptopKeyId } = await phoneAndLaptop();
		const stranded = randomUUID();
		const safe = randomUUID();
		for (const workspaceId of [stranded, safe]) {
			await bridge.db.e2eeAdmission.create({ data: { workspaceId, userId, identityKey: Buffer.alloc(32), admittedByUserId: randomUUID(), signature: Buffer.alloc(64) } });
			await bridge.db.e2eeWorkspaceKey.create({ data: wrapRow(workspaceId, userId, laptopKeyId) });
		}
		// In `safe` the laptop opened its copy and wrote the recovery one; in `stranded` it never did.
		await bridge.db.e2eeWorkspaceKey.create({ data: wrapRow(safe, userId, serverKeys.RECOVERY_RECIPIENT) });
		await removeOwnDevice({ store: phoneStore, userId, deviceKeyId: laptopKeyId, send: revokeOwnDevice });
		const admission = (workspaceId) => bridge.db.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
		assert.equal(await admission(stranded), null, 'nothing left to open it with: back to waiting');
		assert.ok(await admission(safe), 'the recovery copy still opens it');
		assert.ok(await bridge.db.e2eeWorkspaceKey.findFirst({ where: { workspaceId: workspaceIds[0], userId } }), 'their own workspace keeps its copies');
	});
});

describe('a removal the server claims, without a signature to show for it', () => {
	it('is not acted on: marked removed with no signature reads as removed-unsigned', async () => {
		const { userId, laptopStore, laptopKeyId } = await phoneAndLaptop();
		// What a stolen session could do before, or anyone who can write to the database now.
		await bridge.db.e2eeDevice.update({ where: { userId_keyId: { userId, keyId: laptopKeyId } }, data: { revokedAt: new Date() } });
		assert.equal(await standingOf(laptopStore, userId), 'removed-unsigned');
		assert.ok(await laptopStore.getPerson(userId), 'the keys are still there');
	});

	it('is not acted on when the signature is somebody else\'s', async () => {
		const { userId, laptopStore, laptopKeyId } = await phoneAndLaptop();
		const stranger = await generateIdentityKey();
		const forged = Buffer.from(await signDeviceRemoval(stranger, { userId, deviceKeyId: laptopKeyId }));
		await bridge.db.e2eeDevice.update({ where: { userId_keyId: { userId, keyId: laptopKeyId } }, data: { revokedAt: new Date(), revocationSignature: forged } });
		assert.equal(await standingOf(laptopStore, userId), 'removed-unsigned');
	});

	it('is not acted on when the signature was for a different device', async () => {
		const { userId, phoneStore, laptopStore, phoneKeyId, laptopKeyId } = await phoneAndLaptop();
		const phone = await phoneStore.getPerson(userId);
		const forPhone = Buffer.from(await signDeviceRemoval({ privateKey: phone.identityPrivateKey, publicKey: phone.identityPublicKey }, { userId, deviceKeyId: phoneKeyId }));
		await bridge.db.e2eeDevice.update({ where: { userId_keyId: { userId, keyId: laptopKeyId } }, data: { revokedAt: new Date(), revocationSignature: forPhone } });
		assert.equal(await standingOf(laptopStore, userId), 'removed-unsigned');
	});
});

describe('a removed device brought back by the server', () => {
	it('is never sent a new recovery phrase by a device that saw it removed', async () => {
		const { userId, workspaceIds, phoneStore, laptopKeyId } = await phoneAndLaptop();
		await removeOwnDevice({ store: phoneStore, userId, deviceKeyId: laptopKeyId, send: revokeOwnDevice });
		// The server "un-removes" it.
		await bridge.db.e2eeDevice.update({ where: { userId_keyId: { userId, keyId: laptopKeyId } }, data: { revokedAt: null, revocationSignature: null } });
		const generationBefore = (await bridge.db.e2eeIdentity.findUnique({ where: { userId } })).recoveryGeneration;
		await assert.rejects(
			recovery.makeNewRecoveryPhrase({ store: phoneStore, api: createRecoveryChangeApi(), userId, words: NEW, workspaceIds }),
			(error) => error instanceof recovery.RemovedDeviceListedError
		);
		assert.equal((await bridge.db.e2eeIdentity.findUnique({ where: { userId } })).recoveryGeneration, generationBefore, 'nothing changed');
	});

	it('is recognised even when this device learns of the removal from the list itself', async () => {
		const { userId, workspaceIds, phoneStore, laptopStore, laptopKeyId } = await phoneAndLaptop();
		// The laptop's removal was signed elsewhere (by the laptop itself, say); the phone hasn't seen it yet.
		await removeOwnDevice({ store: laptopStore, userId, deviceKeyId: laptopKeyId, send: revokeOwnDevice });
		localStorage.clear();
		// A new phrase from the phone sees the signed removal in the list and leaves the laptop out.
		await recovery.makeNewRecoveryPhrase({ store: phoneStore, api: createRecoveryChangeApi(), userId, words: NEW, workspaceIds });
		assert.ok(readRemovedDevices(userId).has(laptopKeyId), 'remembered on the way');
	});
});

describe('the device check acts on the verdict', () => {
	// The hook runs in an effect, which these tests can't render (no DOM library here), so its one
	// decision is pinned in the source: keys are wiped only after a 'removed' verdict, never on
	// 'removed-unsigned', and the standing comes from the signature-checking reader.
	const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'components', 'Encryption', 'useDeviceChecks.tsx'), 'utf8');

	it('wipes keys only for a verified removal', () => {
		assert.match(source, /readThisDeviceStanding\(\{ store: deviceKeyStore\(\), userId, listDevices: readOwnDevices \}\)/);
		const wipe = source.indexOf('removeEncryptionKeysHere(deviceKeyStore(), userId)');
		const unsignedReturn = source.indexOf("if (standing === 'removed-unsigned') {");
		const onlyRemoved = source.indexOf("if (standing !== 'removed') return;");
		assert.ok(wipe > 0 && unsignedReturn > 0 && onlyRemoved > 0, 'all three are there');
		assert.ok(unsignedReturn < wipe && onlyRemoved < wipe, 'both guards come before the wipe');
		assert.equal(source.split('removeEncryptionKeysHere(').length - 1, 1, 'and nothing else in the hook wipes keys');
		assert.doesNotMatch(source, /readOwnDeviceStanding/, 'the old reader, which trusted the date alone, is gone');
	});
});

describe('what a device remembers', () => {
	it('only grows, and only takes proper device key ids', () => {
		const userId = randomUUID();
		rememberRemovedDevices(userId, ['A'.repeat(32), 'not-a-key', '']);
		rememberRemovedDevices(userId, ['b'.repeat(32)]);
		assert.deepEqual([...readRemovedDevices(userId)].sort(), ['a'.repeat(32), 'b'.repeat(32)]);
		rememberRemovedDevices(userId, []);
		assert.equal(readRemovedDevices(userId).size, 2, 'nothing taken off');
		assert.equal(readRemovedDevices(randomUUID()).size, 0, 'per person');
	});
});
