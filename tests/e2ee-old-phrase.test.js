'use strict';

// "I found my old phrase", device side (src/core/e2ee/oldPhrase.ts), with real crypto against the
// server's own Start over code (server/e2eeStartOver.js) through the e2ee router on the stand-in
// database. Start over keeps every encrypted workspace locked under an archive; the old phrase opens
// it again, two ways:
//   - nothing set up since: the old keys come back, and the device typing the words becomes one of
//     their devices (or, holding them already, simply carries on);
//   - set up afresh since: the locked workspaces move into the current keys, from one of their
//     devices, and the current phrase opens them from then on.
// Then what goes wrong: wrong words, the wrong device, an older phrase, a server that swaps things,
// an answer that never arrives, and keys left from a second start over.
//
// Run individually:  node --test tests/e2ee-old-phrase.test.js

require('ts-node/register/transpile-only');

const { installRouterBridge } = require('./helpers/e2eeRouterBridge');
const bridge = installRouterBridge();

const { describe, it, beforeEach, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const serverKeys = require('../server/e2eeKeys');
const keys = require('../src/core/e2ee/workspaceKeys.ts');
const { createMemoryKeyStore } = require('../src/core/e2ee/keyStore.ts');
const { equalBytes, toHex } = require('../src/core/crypto/bytes.ts');
const { becomeDeviceWithPhrase, WrongPhraseError } = require('../src/core/e2ee/becomeDevice.ts');
const { createArchiveApi, createBecomeDeviceApi, createRecoveryChangeApi, postStartOver, PairingRequestError } = require('../src/core/e2ee/pairingApi.ts');
const recovery = require('../src/core/e2ee/recoveryChange.ts');
const { toBase64Url, fromBase64Url } = require('../src/core/e2ee/base64url.ts');
const { generateIdentityKey } = require('../src/core/crypto/identityKeys.ts');
const { openSealedKey } = require('../src/core/crypto/contentKeys.ts');
const { decodeDevicePublicKeys } = require('../src/core/crypto/deviceKeys.ts');
const {
	NothingLockedError,
	openLockedWithPhrase,
	OtherKeysHereError,
	RecoveryNotCurrentError,
	SetUpThisDeviceFirstError,
	lockedWorkspaceIdsOf,
} = require('../src/core/e2ee/oldPhrase.ts');

const OLD = ['anchor', 'velvet', 'orbit', 'harvest', 'pigeon', 'timber'];
const NEW = ['cactus', 'ribbon', 'meadow', 'lantern', 'walnut', 'glacier'];
const THIRD = ['falcon', 'meadow', 'copper', 'thistle', 'harbor', 'violet'];
const PASSWORD = 'correct horse battery staple';
let passwordHash;

before(() => {
	passwordHash = bcrypt.hashSync(PASSWORD, 4);
});
beforeEach(() => bridge.reset());

const api = (overrides = {}) => ({ ...createBecomeDeviceApi(), ...createArchiveApi(), ...overrides });

/** Encrypted workspaces made on `store`, the first making the person's keys with `words`. */
async function makeWorkspaces(store, userId, count, words, appDeviceId) {
	const ids = [];
	for (let i = 0; i < count; i += 1) {
		const workspaceId = randomUUID();
		const payload = await keys.prepareEncryptedWorkspace({ store, userId, workspaceId, appDeviceId, phraseWords: words });
		await serverKeys.writeWorkspaceKeys(bridge.db, { mayCreateIdentity: async () => true, userId, workspaceId, payload: serverKeys.parseCreatePayload(JSON.parse(JSON.stringify(payload))) });
		await keys.confirmSetup(store, userId);
		bridge.addEncryptedWorkspace(workspaceId, userId);
		ids.push(workspaceId);
	}
	return ids;
}

/** A person whose phone made `count` encrypted workspaces with the OLD phrase, then started over. */
async function startedOver({ count = 2 } = {}) {
	const userId = randomUUID();
	bridge.signedIn = userId;
	await bridge.db.user.create({ data: { id: userId, passwordHash } });
	const phone = createMemoryKeyStore();
	const workspaceIds = await makeWorkspaces(phone, userId, count, OLD, 'phone');
	const phoneKeys = new Map();
	for (const id of workspaceIds) phoneKeys.set(id, await openFromStore(phone, userId, id));
	const started = await postStartOver(PASSWORD);
	assert.deepEqual([...started.lockedWorkspaceIds].sort(), [...workspaceIds].sort());
	return { userId, phone, workspaceIds, phoneKeys, archiveId: started.archiveId };
}

/**
 * A device's own copy of a workspace key, opened from its store each time. Not workspaceKeys.ts
 * openWorkspaceKey: that keeps opened keys for the page's life by person, not by device, so in one
 * test process the phone's key would answer for the tablet's.
 */
async function openFromStore(store, userId, workspaceId, epoch = 0) {
	const person = await store.getPerson(userId);
	const row = person && (await store.getWorkspaceKeys(userId, workspaceId)).find((key) => key.epoch === epoch);
	if (!row) return null;
	return openSealedKey({
		sealed: row.sealed,
		descriptor: { purpose: 'workspace-key', scopeId: workspaceId, epoch },
		recipient: { public: decodeDevicePublicKeys(person.device.encoded), encoded: person.device.encoded, keyId: person.device.keyId, x25519Private: person.device.x25519Private, mlkemSecret: person.device.mlkemSecret },
		senderIdentity: person.identityPublicKey,
	});
}

const lockedIds = () => [...bridge.db.workspace.rows.values()].filter((row) => row.e2eeLockedArchiveId).map((row) => row.id).sort();
const serverIdentity = async (userId) => bridge.db.e2eeIdentity.findUnique({ where: { userId } });

describe('the old phrase, nothing set up since', () => {
	it('brings the old keys back, and a new device that typed the words opens every workspace', async () => {
		const { userId, phone, workspaceIds, phoneKeys } = await startedOver();
		assert.equal(await serverIdentity(userId), null);
		const tablet = createMemoryKeyStore();
		const result = await openLockedWithPhrase({ store: tablet, api: api(), userId, appDeviceId: 'tablet', words: OLD });
		assert.equal(result.way, 'restored');
		assert.deepEqual([...result.workspaceIds].sort(), [...workspaceIds].sort());
		assert.deepEqual(lockedIds(), [], 'nothing is locked any more');
		assert.equal(bridge.db.e2eeIdentityArchive.rows.size, 0, 'the archive went with the restore');
		assert.ok(equalBytes((await serverIdentity(userId)).identityPublicKey, (await phone.getPerson(userId)).identityPublicKey), 'the old identity is the current one again');
		for (const id of workspaceIds) assert.ok(equalBytes(await openFromStore(tablet, userId, id), phoneKeys.get(id)));
		assert.deepEqual((await createArchiveApi().listArchives()).archives, []);
	});

	it('on a device that kept the old keys, carries on with them: its own device record is back', async () => {
		const { userId, phone, workspaceIds, phoneKeys } = await startedOver();
		const before = await phone.getPerson(userId);
		const keyId = toHex(before.device.keyId);
		assert.equal(bridge.db.e2eeDevice.rows.get(`${userId}|${keyId}`), undefined, 'Start over took the live device rows');
		const result = await openLockedWithPhrase({ store: phone, api: api(), userId, appDeviceId: 'phone', words: OLD });
		assert.equal(result.way, 'restored');
		const after = await phone.getPerson(userId);
		assert.ok(equalBytes(after.device.keyId, before.device.keyId), 'the phone is still the same device');
		assert.equal(bridge.db.e2eeDevice.rows.get(`${userId}|${keyId}`).revokedAt, null);
		for (const id of workspaceIds) assert.ok(equalBytes(await openFromStore(phone, userId, id), phoneKeys.get(id)));
	});

	it('wrong words open nothing and change nothing', async () => {
		const { userId, workspaceIds } = await startedOver();
		await assert.rejects(openLockedWithPhrase({ store: createMemoryKeyStore(), api: api(), userId, appDeviceId: 'tablet', words: NEW }), WrongPhraseError);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
		assert.equal(bridge.db.e2eeIdentityArchive.rows.size, 1);
		assert.equal(await serverIdentity(userId), null);
	});

	it('nothing locked: the words have nothing to open', async () => {
		const userId = randomUUID();
		bridge.signedIn = userId;
		await makeWorkspaces(createMemoryKeyStore(), userId, 1, OLD, 'phone');
		await assert.rejects(openLockedWithPhrase({ store: createMemoryKeyStore(), api: api(), userId, appDeviceId: 'tablet', words: OLD }), NothingLockedError);
	});

	it('an identity the server swapped into the archive is caught before anything is sent', async () => {
		const { userId, workspaceIds } = await startedOver();
		const stranger = await generateIdentityKey();
		const real = createArchiveApi();
		let restoreCalled = false;
		const tampered = api({
			async listArchives() {
				const listing = await real.listArchives();
				listing.archives[0].identityPublicKey = toBase64Url(stranger.publicKey);
				return listing;
			},
			async restoreArchive(...args) {
				restoreCalled = true;
				return real.restoreArchive(...args);
			},
		});
		await assert.rejects(openLockedWithPhrase({ store: createMemoryKeyStore(), api: tampered, userId, appDeviceId: 'tablet', words: OLD }));
		assert.equal(restoreCalled, false);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
	});
});

describe('the old phrase, set up afresh since', () => {
	/** After Start over, the laptop sets encryption up again with the NEW phrase and one workspace. */
	async function setUpAfresh() {
		const world = await startedOver();
		const laptop = createMemoryKeyStore();
		const fresh = await makeWorkspaces(laptop, world.userId, 1, NEW, 'laptop');
		return { ...world, laptop, fresh };
	}

	it('moves the locked workspaces into the current keys: the current phrase opens them from then on', async () => {
		const { userId, workspaceIds, phoneKeys, laptop, fresh } = await setUpAfresh();
		const identityBefore = (await serverIdentity(userId)).identityPublicKey;
		const result = await openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD });
		assert.equal(result.way, 'moved');
		assert.deepEqual([...result.workspaceIds].sort(), [...workspaceIds].sort());
		assert.deepEqual(lockedIds(), []);
		assert.equal(bridge.db.e2eeIdentityArchive.rows.size, 0);
		assert.ok(equalBytes((await serverIdentity(userId)).identityPublicKey, identityBefore), 'the current keys stay current');
		for (const id of workspaceIds) assert.ok(equalBytes(await openFromStore(laptop, userId, id), phoneKeys.get(id)));

		// A tablet set up with the current phrase opens the moved workspaces with the rest.
		const tablet = createMemoryKeyStore();
		const opened = await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: NEW, workspaceIds: [...fresh, ...workspaceIds] });
		assert.deepEqual([...opened.opened].sort(), [...fresh, ...workspaceIds].sort());
		for (const id of workspaceIds) assert.ok(equalBytes(await openFromStore(tablet, userId, id), phoneKeys.get(id)));
		// And the old words open nothing now.
		await assert.rejects(openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD }), NothingLockedError);
	});

	it('a device that isn\'t one of the current keys\' devices is told to set up first, before the words are stretched', async () => {
		const { userId, workspaceIds } = await setUpAfresh();
		let stretched = false;
		await assert.rejects(
			openLockedWithPhrase({ store: createMemoryKeyStore(), api: api(), userId, appDeviceId: 'tablet', words: OLD, onProgress: () => { stretched = true; } }),
			SetUpThisDeviceFirstError,
		);
		assert.equal(stretched, false);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
	});

	it('the old phone, still holding the old keys, is told to set up first too', async () => {
		const { userId, phone, workspaceIds } = await setUpAfresh();
		await assert.rejects(openLockedWithPhrase({ store: phone, api: api(), userId, appDeviceId: 'phone', words: OLD }), SetUpThisDeviceFirstError);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
		assert.ok(await phone.getPerson(userId), 'and nothing on it was thrown away');
	});

	it('a device that missed a newer phrase types that one first', async () => {
		const { userId, workspaceIds, laptop } = await setUpAfresh();
		const row = bridge.db.e2eeIdentity.rows.get(userId);
		row.recoveryGeneration += 1;
		await assert.rejects(openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD }), RecoveryNotCurrentError);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
	});

	it('copies the server swapped between two workspaces open nothing, and nothing moves', async () => {
		const { userId, workspaceIds, laptop } = await setUpAfresh();
		const real = createArchiveApi();
		let moveCalled = false;
		const swapped = api({
			async listArchives() {
				const listing = await real.listArchives();
				const [a, b] = listing.archives[0].workspaces;
				[a.keys, b.keys] = [b.keys, a.keys];
				return listing;
			},
			async moveArchive(...args) {
				moveCalled = true;
				return real.moveArchive(...args);
			},
		});
		await assert.rejects(openLockedWithPhrase({ store: laptop, api: swapped, userId, appDeviceId: 'laptop', words: OLD }));
		assert.equal(moveCalled, false);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
		for (const id of workspaceIds) assert.equal(await openFromStore(laptop, userId, id), null);
	});

	it('a new phrase made meanwhile leaves the locked workspaces to the old one, which still opens them', async () => {
		const { userId, workspaceIds, phoneKeys, laptop, fresh } = await setUpAfresh();
		const lockedRows = () => [...bridge.db.e2eeWorkspaceKey.rows.values()].filter((row) => workspaceIds.includes(row.workspaceId)).map((row) => Buffer.from(row.wrapped).toString('hex')).sort();
		const rowsBefore = lockedRows();
		// The app's list has every workspace in it, the locked ones too.
		const made = await recovery.makeNewRecoveryPhrase({ store: laptop, api: createRecoveryChangeApi(), userId, words: THIRD, workspaceIds: [...fresh, ...workspaceIds] });
		assert.equal(made.generation, 1);
		assert.deepEqual(lockedRows(), rowsBefore, 'not one locked copy touched');
		assert.equal((await openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD })).way, 'moved');
		// And the phrase made meanwhile opens them now.
		const tablet = createMemoryKeyStore();
		await becomeDeviceWithPhrase({ store: tablet, api: createBecomeDeviceApi(), userId, appDeviceId: 'tablet', words: THIRD, workspaceIds: [...fresh, ...workspaceIds] });
		for (const id of workspaceIds) assert.ok(equalBytes(await openFromStore(tablet, userId, id), phoneKeys.get(id)));
	});

	it('keeps nothing here when the move never gets through: the workspaces stay locked', async () => {
		const { userId, workspaceIds, laptop } = await setUpAfresh();
		const lost = api({
			async moveArchive() {
				throw new PairingRequestError(500, null, 'lost on the way');
			},
		});
		await assert.rejects(openLockedWithPhrase({ store: laptop, api: lost, userId, appDeviceId: 'laptop', words: OLD }), PairingRequestError);
		for (const id of workspaceIds) assert.equal(await openFromStore(laptop, userId, id), null);
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
		// And trying again works.
		const result = await openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD });
		assert.equal(result.way, 'moved');
	});
});

describe('two start overs', () => {
	it('keys left from the second are never thrown away, and the archives open in order', async () => {
		const { userId, workspaceIds: first, phoneKeys } = await startedOver();
		const laptop = createMemoryKeyStore();
		const second = await makeWorkspaces(laptop, userId, 1, NEW, 'laptop');
		await postStartOver(PASSWORD);
		assert.deepEqual(lockedIds(), [...first, ...second].sort());
		assert.equal(bridge.db.e2eeIdentityArchive.rows.size, 2);

		// The laptop holds the second keys: the first phrase can't restore over them.
		const laptopPerson = await laptop.getPerson(userId);
		await assert.rejects(openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD }), OtherKeysHereError);
		assert.equal(bridge.db.e2eeIdentityArchive.rows.size, 2, 'nothing restored');
		assert.ok(equalBytes((await laptop.getPerson(userId)).identityPublicKey, laptopPerson.identityPublicKey));

		// Its own phrase restores the second keys; then the first phrase moves the first workspaces in.
		assert.equal((await openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: NEW })).way, 'restored');
		assert.equal((await openLockedWithPhrase({ store: laptop, api: api(), userId, appDeviceId: 'laptop', words: OLD })).way, 'moved');
		assert.deepEqual(lockedIds(), []);
		for (const id of first) assert.ok(equalBytes(await openFromStore(laptop, userId, id), phoneKeys.get(id)));
	});
});

describe('the archive calls', () => {
	it('leave out an archive the server answered in some other shape', async () => {
		const { userId, workspaceIds } = await startedOver();
		const good = (await createArchiveApi().listArchives()).archives[0];
		const route = bridge.handle;
		bridge.handle = (req, res) => {
			if (req.method === 'GET' && req.url === '/api/e2ee/archives') {
				res.writeHead(200);
				res.end(JSON.stringify({
					currentIdentity: 'yes',
					archives: [good, { ...good, recoveryGeneration: '0' }, { ...good, workspaces: [{ workspaceId: 1, keys: [] }] }, null, 'archive'],
				}));
				return true;
			}
			return route(req, res);
		};
		try {
			const listing = await createArchiveApi().listArchives();
			assert.equal(listing.currentIdentity, false, 'only a real true counts');
			assert.equal(listing.archives.length, 1);
			assert.deepEqual(lockedWorkspaceIdsOf(listing).sort(), [...workspaceIds].sort());
		} finally {
			bridge.handle = route;
		}
		assert.ok(userId);
	});

	it('a wrong password starts nothing over', async () => {
		const userId = randomUUID();
		bridge.signedIn = userId;
		await bridge.db.user.create({ data: { id: userId, passwordHash } });
		const ids = await makeWorkspaces(createMemoryKeyStore(), userId, 1, OLD, 'phone');
		await assert.rejects(postStartOver('not it'), (error) => error instanceof PairingRequestError && error.code === 'PASSWORD_WRONG');
		assert.deepEqual(lockedIds(), []);
		assert.ok(await serverIdentity(userId));
		assert.ok(ids.length === 1);
	});

	it('a restore signed by some other key is refused and changes nothing', async () => {
		const { userId, archiveId, workspaceIds } = await startedOver();
		const stranger = await generateIdentityKey();
		const { signArchiveRestore } = require('../src/core/crypto/archiveSignatures.ts');
		const signature = await signArchiveRestore(stranger, { userId, archiveId });
		await assert.rejects(createArchiveApi().restoreArchive(archiveId, { signature: toBase64Url(signature) }), (error) => error.code === 'E2EE_BAD_SIGNATURE');
		assert.deepEqual(lockedIds(), [...workspaceIds].sort());
		assert.ok(fromBase64Url);
	});
});
