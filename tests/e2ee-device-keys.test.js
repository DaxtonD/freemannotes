'use strict';

// An encrypted workspace's keys on the device (src/core/e2ee/, plan decisions 30-38), checked
// against the server's own code (server/e2eeKeys.js) so the two can't drift: the app builds the
// request, the server's parser and writer take it, and everything the server keeps opens again,
// on this device with its own keys and anywhere with the phrase alone.
//
// Run individually:  node --test tests/e2ee-device-keys.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { RECOVERY_WORDS } = require('../src/core/e2ee/wordlist.ts');
const phrase = require('../src/core/e2ee/recoveryPhrase.ts');
const { toBase64Url, fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { openRecoveryKit } = require('../src/core/crypto/recovery.ts');
const { unwrapSecret, openSealedKey } = require('../src/core/crypto/contentKeys.ts');
const { importIdentityKey, verifyDeviceKeys } = require('../src/core/crypto/identityKeys.ts');
const { decodeDevicePublicKeys } = require('../src/core/crypto/deviceKeys.ts');
const { DecryptionError, UntrustedKeyError } = require('../src/core/crypto/errors.ts');
const { equalBytes, toHex } = require('../src/core/crypto/bytes.ts');
const serverKeys = require('../server/e2eeKeys');

const WORDS = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];

/** The key tables, keyed the way the schema's unique indexes are (as in e2ee-keys.test.js). */
function makeDb() {
	const identities = new Map();
	const devices = new Map();
	const wraps = new Map();
	const devKey = ({ userId, keyId }) => `${userId}|${keyId}`;
	const wkKey = ({ workspaceId, userId, recipient, epoch }) => `${workspaceId}|${userId}|${recipient}|${epoch}`;
	const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row ?? null);
	return {
		identities,
		devices,
		wraps,
		e2eeIdentity: {
			findUnique: async ({ where, select }) => pick(identities.get(where.userId), select),
			create: async ({ data }) => identities.set(data.userId, { ...data }),
			// The recovery generation's lock (e2eeKeys.js holdGeneration); the column defaults to 0.
			updateMany: async ({ where, data }) => {
				const row = identities.get(where.userId);
				if (!row || (row.recoveryGeneration ?? 0) !== where.recoveryGeneration) return { count: 0 };
				Object.assign(row, data);
				return { count: 1 };
			},
		},
		e2eeDevice: {
			findUnique: async ({ where, select }) => pick(devices.get(devKey(where.userId_keyId)), select),
			create: async ({ data }) => devices.set(devKey(data), { revokedAt: null, ...data }),
		},
		e2eeWorkspaceKey: {
			findUnique: async ({ where, select }) => pick(wraps.get(wkKey(where.workspaceId_userId_recipient_epoch)), select),
			create: async ({ data }) => wraps.set(wkKey(data), { ...data }),
		},
	};
}

/** What the server does with an encrypted create (workspaceRouter.js): parse, then write in the transaction. */
async function serverCreates(db, userId, workspaceId, payload) {
	// Through JSON, as it travels.
	const parsed = serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload)));
	return serverKeys.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: parsed });
}

function wrapOf(db, userId, workspaceId, recipient) {
	const row = db.wraps.get(`${workspaceId}|${userId}|${recipient}|0`);
	return row ? new Uint8Array(row.wrapped) : null;
}

describe('the recovery phrase', () => {
	it('comes from the standard English list, which has not changed', () => {
		assert.equal(RECOVERY_WORDS.length, 2048);
		const hash = createHash('sha256').update(RECOVERY_WORDS.join('\n') + '\n').digest('hex');
		assert.equal(hash, '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda');
	});

	it('is six words from that list, different each time', () => {
		const seen = new Set();
		for (let round = 0; round < 20; round += 1) {
			const words = phrase.generateRecoveryPhrase();
			assert.equal(words.length, 6);
			for (const word of words) assert.ok(RECOVERY_WORDS.includes(word), word);
			seen.add(words.join(' '));
		}
		assert.equal(seen.size, 20);
	});

	it('reads the same however it is typed or pasted', () => {
		const canonical = 'anchor velvet orbit harvest pigeon timber';
		assert.equal(phrase.phraseSecret(WORDS), canonical);
		for (const typed of [
			'Anchor Velvet Orbit Harvest Pigeon Timber',
			'  anchor,velvet , orbit\nharvest\tpigeon timber. ',
			'1 anchor 2 velvet 3 orbit 4 harvest 5 pigeon 6 timber',
			'ＡＮＣＨＯＲ velvet orbit harvest pigeon timber',
		]) {
			assert.equal(phrase.canonicalPhrase(typed), canonical, typed);
		}
	});

	it('asks for two different words, in order, and checks them loosely', () => {
		for (let round = 0; round < 50; round += 1) {
			const picked = phrase.pickWordsToCheck();
			assert.equal(picked.length, 2);
			assert.ok(picked[0] < picked[1]);
			assert.ok(picked.every((position) => position >= 0 && position < 6));
		}
		// Every pair is reachable.
		const pairs = new Set();
		for (let round = 0; round < 400; round += 1) pairs.add(phrase.pickWordsToCheck().join(','));
		assert.equal(pairs.size, 15);
		assert.equal(phrase.isWordAt(WORDS, 1, ' Velvet '), true);
		assert.equal(phrase.isWordAt(WORDS, 1, 'velvett'), false);
		assert.equal(phrase.isWordAt(WORDS, 9, 'velvet'), false);
		assert.equal(phrase.isPhraseWord('ORBIT'), true);
		assert.equal(phrase.isPhraseWord('orbitz'), false);
	});
});

describe('base64url', () => {
	it('round-trips, and refuses a second spelling of the same bytes', () => {
		for (const length of [0, 1, 2, 3, 31, 32, 33, 1218]) {
			const bytes = new Uint8Array(length).map((_, index) => (index * 37 + 11) & 0xff);
			const text = toBase64Url(bytes);
			assert.equal(text, Buffer.from(bytes).toString('base64url'));
			assert.ok(equalBytes(fromBase64Url(text), bytes));
		}
		assert.throws(() => fromBase64Url('AB='), /malformed/);
		assert.throws(() => fromBase64Url('A+B/'), /malformed/);
		assert.throws(() => fromBase64Url('A'), /malformed/);
		// 'AB' and 'AF' both decode to one byte 0x00 if stray bits are ignored.
		assert.throws(() => fromBase64Url('AF'), /canonical/);
	});
});

describe("a person's first encrypted workspace", () => {
	it('needs the phrase', async () => {
		const store = createMemoryKeyStore();
		await assert.rejects(
			keys.prepareEncryptedWorkspace({ store, userId: randomUUID(), workspaceId: randomUUID(), appDeviceId: 'phone' }),
			keys.PhraseRequiredError,
		);
		assert.equal(await keys.hasEncryptionKeysHere(store, randomUUID()), false);
	});

	it('is accepted by the server, and everything it keeps opens again', async () => {
		const store = createMemoryKeyStore();
		const db = makeDb();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		const payload = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'phone-1', phraseWords: WORDS });
		assert.ok(payload.setup, 'the first one carries the setup');
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), true);

		const { deviceKeyId } = await serverCreates(db, userId, workspaceId, payload);
		const person = await store.getPerson(userId);
		assert.equal(deviceKeyId, toHex(person.device.keyId), 'the server works out the same device id');
		assert.equal(db.devices.get(`${userId}|${deviceKeyId}`).appDeviceId, 'phone-1');

		// The server's copy for this device opens here, to the key this device uses.
		const here = await keys.openWorkspaceKey(store, userId, workspaceId);
		const sealed = wrapOf(db, userId, workspaceId, deviceKeyId);
		const device = { ...person.device, public: decodeDevicePublicKeys(person.device.encoded) };
		const fromServer = await openSealedKey({
			sealed,
			descriptor: { purpose: 'workspace-key', scopeId: workspaceId, epoch: 0 },
			recipient: device,
			senderIdentity: person.identityPublicKey,
		});
		assert.ok(equalBytes(fromServer, here));

		// With the phrase alone (a new device, phase 5): the kit opens to the master key, which
		// opens the identity and the workspace key.
		const identityRow = db.identities.get(userId);
		const masterKey = await openRecoveryKit({ kit: new Uint8Array(identityRow.recoveryKit), passphrase: phrase.phraseSecret(WORDS), userId });
		const workspaceKey = await unwrapSecret(masterKey, wrapOf(db, userId, workspaceId, 'recovery'), { purpose: 'workspace-key', scopeId: workspaceId, epoch: 0 });
		assert.ok(equalBytes(workspaceKey, here));
		const pkcs8 = await unwrapSecret(masterKey, new Uint8Array(identityRow.identityWrapped), { purpose: 'identity-key', scopeId: userId, epoch: 0 });
		const identity = await importIdentityKey(pkcs8, new Uint8Array(identityRow.identityPublicKey), false);
		assert.ok(equalBytes(identity.publicKey, person.identityPublicKey));
		// That identity signed this device.
		assert.equal(await verifyDeviceKeys(identity.publicKey, userId, person.device.encoded, person.device.signature), true);
	});

	it("can't be opened with the wrong phrase", async () => {
		const store = createMemoryKeyStore();
		const db = makeDb();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await serverCreates(db, userId, workspaceId, await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS }));
		const kit = new Uint8Array(db.identities.get(userId).recoveryKit);
		const wrong = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'tiger'];
		await assert.rejects(openRecoveryKit({ kit, passphrase: phrase.phraseSecret(wrong), userId }), DecryptionError);
		// Nor as someone else.
		await assert.rejects(openRecoveryKit({ kit, passphrase: phrase.phraseSecret(WORDS), userId: randomUUID() }), DecryptionError);
	});
});

describe('the workspaces after that', () => {
	async function setUp() {
		const store = createMemoryKeyStore();
		const db = makeDb();
		const userId = randomUUID();
		const first = randomUUID();
		await serverCreates(db, userId, first, await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: first, appDeviceId: 'p', phraseWords: WORDS }));
		return { store, db, userId, first };
	}

	it('carry the setup until the server has confirmed it, then name this device', async () => {
		const { store, db, userId, first } = await setUp();
		// Not confirmed yet (the first answer could still be in the offline queue): send it again.
		const second = randomUUID();
		const again = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: second, appDeviceId: 'p' });
		assert.ok(again.setup);
		await serverCreates(db, userId, second, again);

		await keys.confirmSetup(store, userId);
		const third = randomUUID();
		const later = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: third, appDeviceId: 'p' });
		assert.equal(later.setup, undefined);
		assert.equal(later.deviceKeyId, toHex((await store.getPerson(userId)).device.keyId));
		await serverCreates(db, userId, third, later);

		// One recovery covers them all, and every workspace has its own key.
		const opened = await Promise.all([first, second, third].map((id) => keys.openWorkspaceKey(store, userId, id)));
		assert.equal(new Set(opened.map((key) => toHex(key))).size, 3);
		const masterKey = await openRecoveryKit({ kit: new Uint8Array(db.identities.get(userId).recoveryKit), passphrase: phrase.phraseSecret(WORDS), userId });
		for (const [index, id] of [first, second, third].entries()) {
			const viaRecovery = await unwrapSecret(masterKey, wrapOf(db, userId, id, 'recovery'), { purpose: 'workspace-key', scopeId: id, epoch: 0 });
			assert.ok(equalBytes(viaRecovery, opened[index]));
		}
	});

	it('give the same key when the same workspace is prepared twice', async () => {
		const { store, userId } = await setUp();
		const workspaceId = randomUUID();
		const one = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p' });
		const two = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p' });
		assert.equal(one.workspaceKey.forDevice, two.workspaceKey.forDevice);
		const person = await store.getPerson(userId);
		const descriptor = { purpose: 'workspace-key', scopeId: workspaceId, epoch: 0 };
		const a = await unwrapSecret(person.recoveryMasterKey, fromBase64Url(one.workspaceKey.forRecovery), descriptor);
		const b = await unwrapSecret(person.recoveryMasterKey, fromBase64Url(two.workspaceKey.forRecovery), descriptor);
		assert.ok(equalBytes(a, b));
	});

	it("won't name a workspace by anything but a plain id", async () => {
		const { store, userId } = await setUp();
		for (const workspaceId of ['', 'not-a-uuid', '{' + randomUUID() + '}', randomUUID().replace(/-/g, '')]) {
			await assert.rejects(keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p' }), /canonical uuid/);
		}
		// Capitals are the same id, written the standard way.
		const upper = randomUUID().toUpperCase();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: upper, appDeviceId: 'p' });
		assert.ok(await keys.openWorkspaceKey(store, userId, upper.toLowerCase()));
	});
});

describe('opening keys on this device', () => {
	it('opens only what is there and sealed by the person themselves', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS });
		assert.equal(await keys.openWorkspaceKey(store, userId, randomUUID()), null);
		assert.equal(await keys.openWorkspaceKey(store, userId, workspaceId, 1), null);
		assert.equal(await keys.openWorkspaceKey(store, randomUUID(), workspaceId), null);

		// A row claiming to come from somebody else: not trusted in phase 3.
		const other = randomUUID();
		const [row] = await store.getWorkspaceKeys(userId, workspaceId);
		await store.putWorkspaceKey({ ...row, workspaceId: other, senderUserId: randomUUID() });
		await assert.rejects(keys.openWorkspaceKey(store, userId, other), UntrustedKeyError);

		// A row moved to another workspace's slot doesn't open there: the workspace is bound in.
		const moved = randomUUID();
		await store.putWorkspaceKey({ ...row, workspaceId: moved });
		await assert.rejects(keys.openWorkspaceKey(store, userId, moved), DecryptionError);
	});

	it('derives one key per room and epoch, only for rooms in that workspace', async () => {
		const workspaceId = randomUUID();
		const workspaceKey = new Uint8Array(32).fill(7);
		const a = await keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}:note-a`);
		assert.equal(a.length, 32);
		assert.ok(equalBytes(a, await keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}:note-a`)));
		assert.ok(!equalBytes(a, await keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}:note-b`)));
		assert.ok(!equalBytes(a, await keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}:note-a`, 1)));
		assert.ok(!equalBytes(a, await keys.deriveRoomKey(new Uint8Array(32).fill(8), workspaceId, `${workspaceId}:note-a`)));
		await assert.rejects(keys.deriveRoomKey(workspaceKey, workspaceId, `${randomUUID()}:note-a`), /not in this workspace/);
		await assert.rejects(keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}:`), /not in this workspace/);
		await assert.rejects(keys.deriveRoomKey(workspaceKey, workspaceId, `${workspaceId}x:note`), /not in this workspace/);
	});
});

describe('throwing keys away', () => {
	it('drops a setup the server never accepted, and never one it did', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS });
		// The refused workspace's own key goes first (sendEncryptedCreate does), then the setup can.
		await store.deleteWorkspaceKeys(userId, workspaceId);
		assert.equal(await keys.discardUnconfirmedSetup(store, userId), true);
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), false);

		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId: randomUUID(), appDeviceId: 'p', phraseWords: WORDS });
		await keys.confirmSetup(store, userId);
		assert.equal(await keys.discardUnconfirmedSetup(store, userId), false);
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), true);
	});

	it('never drops a setup a workspace made here still uses: its notes are under that key', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const workspaceId = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS });
		assert.equal(await keys.discardUnconfirmedSetup(store, userId), false);
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), true);
		assert.ok(await keys.openWorkspaceKey(store, userId, workspaceId), 'its notes still open here');
	});

	it('removes everything of one person on signing out, opened keys included', async () => {
		const store = createMemoryKeyStore();
		const userId = randomUUID();
		const someoneElse = randomUUID();
		const workspaceId = randomUUID();
		const theirs = randomUUID();
		await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId: 'p', phraseWords: WORDS });
		await keys.prepareEncryptedWorkspace({ store, userId: someoneElse, workspaceId: theirs, appDeviceId: 'p', phraseWords: WORDS });
		assert.ok(await keys.openWorkspaceKey(store, userId, workspaceId));

		await keys.removeEncryptionKeysHere(store, userId);
		assert.equal(await keys.hasEncryptionKeysHere(store, userId), false);
		assert.deepEqual(await store.getWorkspaceKeys(userId, workspaceId), []);
		assert.equal(await keys.openWorkspaceKey(store, userId, workspaceId), null, 'not served from memory either');
		// The other person signed in on this device keeps theirs.
		assert.ok(await keys.openWorkspaceKey(store, someoneElse, theirs));
	});
});
