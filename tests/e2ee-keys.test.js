'use strict';

// Encrypted workspaces' keys on the server (server/e2eeKeys.js, server/e2eeRouter.js; plan decisions
// 30-37). The server keeps keys it can't open, but it does check two things itself: a device's key
// id, and the person's identity signature over the device's keys. Both mirror the app's crypto core,
// so these tests sign with THAT code (src/core/crypto) and check the server agrees: if either side's
// format ever changes, this fails instead of the server quietly refusing every device.
//
// Run individually:  node --test tests/e2ee-keys.test.js

require('ts-node/register/transpile-only');

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');
const { toHex } = require('../src/core/crypto/bytes.ts');
const e2ee = require('../server/e2eeKeys');
const { createE2eeRouter } = require('../server/e2eeRouter');

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

/** A person with an identity and one signed device, made by the app's own crypto code. */
async function makePerson() {
	const userId = randomUUID();
	const identity = await identityKeys.generateIdentityKey();
	const device = await deviceKeys.generateDeviceKeys();
	const signature = await identityKeys.signDeviceKeys(identity, userId, device.encoded);
	return { userId, identity, device, signature };
}

function setupPayload(person, overrides = {}) {
	return {
		setup: {
			identityPublicKey: b64(person.identity.publicKey),
			identityWrapped: b64(randomBytes(80)),
			recoveryKit: b64(randomBytes(96)),
			devicePublicKeys: b64(person.device.encoded),
			deviceSignature: b64(person.signature),
			appDeviceId: 'phone-1',
			...overrides,
		},
		workspaceKey: { forDevice: b64(randomBytes(1248)), forRecovery: b64(randomBytes(80)) },
	};
}

/** Just enough of Prisma for the key tables, keyed the way the schema's unique indexes are. */
function makeDb({ memberships = [], encryptedWorkspaces = [] } = {}) {
	const identities = new Map();
	const devices = new Map();
	const keys = new Map();
	const devKey = ({ userId, keyId }) => `${userId}|${keyId}`;
	const wkKey = ({ workspaceId, userId, recipient, epoch }) => `${workspaceId}|${userId}|${recipient}|${epoch}`;
	const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row ?? null);
	return {
		identities,
		devices,
		keys,
		e2eeIdentity: {
			findUnique: async ({ where, select }) => pick(identities.get(where.userId), select),
			create: async ({ data }) => {
				if (identities.has(data.userId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
				identities.set(data.userId, { ...data, createdAt: new Date() });
			},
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
			findMany: async ({ where }) => [...devices.values()].filter((row) => row.userId === where.userId),
			create: async ({ data }) => {
				devices.set(devKey(data), { revokedAt: null, createdAt: new Date(), ...data });
			},
		},
		e2eeWorkspaceKey: {
			findUnique: async ({ where, select }) => pick(keys.get(wkKey(where.workspaceId_userId_recipient_epoch)), select),
			findMany: async ({ where }) =>
				[...keys.values()].filter((row) => row.workspaceId === where.workspaceId && row.userId === where.userId && where.recipient.in.includes(row.recipient)),
			create: async ({ data }) => {
				keys.set(wkKey(data), { createdAt: new Date(), ...data });
			},
		},
		workspaceMember: {
			findFirst: async ({ where }) => {
				const hit = memberships.find(([userId, workspaceId]) => userId === where.userId && workspaceId === where.workspaceId);
				return hit ? { role: hit[2] } : null;
			},
		},
		workspace: {
			findUnique: async ({ where }) => ({ encrypted: encryptedWorkspaces.includes(where.id) }),
		},
	};
}

describe('the server checks device keys the way the app signs them', () => {
	let person;
	before(async () => {
		person = await makePerson();
	});

	it('works out the same device key id as the app', () => {
		assert.equal(e2ee.deviceKeyIdOf(person.device.encoded), toHex(person.device.keyId));
	});

	it("accepts the identity's signature over this person's device keys, and nothing else", async () => {
		const ok = (pub, userId, encoded, sig) => e2ee.verifyDeviceKeySignature(Buffer.from(pub), userId, Buffer.from(encoded), Buffer.from(sig));
		assert.equal(ok(person.identity.publicKey, person.userId, person.device.encoded, person.signature), true);
		// Moved under another person: the user id is signed too.
		assert.equal(ok(person.identity.publicKey, randomUUID(), person.device.encoded, person.signature), false);
		// Someone else's identity.
		const other = await makePerson();
		assert.equal(ok(other.identity.publicKey, person.userId, person.device.encoded, person.signature), false);
		// A changed key.
		const tampered = Buffer.from(person.device.encoded);
		tampered[100] ^= 1;
		assert.equal(ok(person.identity.publicKey, person.userId, tampered, person.signature), false);
		// A signature for another purpose by the right identity.
		const selfTest = await identityKeys.signAs(person.identity, 'self-test', person.device.encoded);
		assert.equal(ok(person.identity.publicKey, person.userId, person.device.encoded, selfTest), false);
		// Garbage of the right shape.
		assert.equal(ok(person.identity.publicKey, person.userId, person.device.encoded, Buffer.alloc(66)), false);
		assert.equal(ok(Buffer.alloc(31), person.userId, person.device.encoded, person.signature), false);
	});
});

describe('reading a request to make an encrypted workspace', () => {
	let person;
	before(async () => {
		person = await makePerson();
	});

	it('needs both wraps: no recovery copy, no workspace', () => {
		assert.throws(() => e2ee.parseCreatePayload(null), e2ee.E2eeRequestError);
		const payload = setupPayload(person);
		delete payload.workspaceKey.forRecovery;
		assert.throws(() => e2ee.parseCreatePayload(payload), /recovery/);
		const noDevice = setupPayload(person);
		delete noDevice.workspaceKey.forDevice;
		assert.throws(() => e2ee.parseCreatePayload(noDevice), /this device/);
	});

	it('checks sizes and refuses anything that is not plain base64url', () => {
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { identityPublicKey: b64(randomBytes(31)) })), /32 bytes/);
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { deviceSignature: b64(randomBytes(65)) })), /66 bytes/);
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { devicePublicKeys: b64(randomBytes(1218)) })), /unknown format/);
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { recoveryKit: b64(randomBytes(5000)) })), /too long/);
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { recoveryKit: `${b64(randomBytes(96))}=` })), /base64url/);
		assert.throws(() => e2ee.parseCreatePayload(setupPayload(person, { recoveryKit: Buffer.from(randomBytes(96)).toString('base64') + '+/' })), /base64url/);
		const bigWrap = setupPayload(person);
		bigWrap.workspaceKey.forDevice = b64(randomBytes(9000));
		assert.throws(() => e2ee.parseCreatePayload(bigWrap), /too long/);
	});

	it('without setup it names one device, by a well-formed key id', () => {
		const wraps = { forDevice: b64(randomBytes(1248)), forRecovery: b64(randomBytes(80)) };
		assert.throws(() => e2ee.parseCreatePayload({ workspaceKey: wraps, deviceKeyId: 'nope' }), /32 hex/);
		const parsed = e2ee.parseCreatePayload({ workspaceKey: wraps, deviceKeyId: toHex(person.device.keyId) });
		assert.equal(parsed.setup, null);
		assert.equal(parsed.deviceKeyId, toHex(person.device.keyId));
	});
});

describe('writing the keys with the workspace', () => {
	it("sets up a person's identity, device and both wraps, and a replay changes nothing", async () => {
		const person = await makePerson();
		const db = makeDb();
		const workspaceId = randomUUID();
		const payload = e2ee.parseCreatePayload(setupPayload(person));
		const { deviceKeyId } = await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId, payload });
		assert.equal(deviceKeyId, toHex(person.device.keyId));
		assert.equal(db.identities.size, 1);
		assert.equal(db.devices.size, 1);
		assert.deepEqual([...db.keys.values()].map((row) => row.recipient).sort(), [deviceKeyId, 'recovery'].sort());

		// The same request again (an offline create replayed after its answer got lost).
		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId, payload });
		assert.equal(db.identities.size, 1);
		assert.equal(db.devices.size, 1);
		assert.equal(db.keys.size, 2);
	});

	it('refuses a second, different identity for the same person', async () => {
		const person = await makePerson();
		const db = makeDb();
		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload: e2ee.parseCreatePayload(setupPayload(person)) });
		const impostor = await makePerson();
		const signedForPerson = await identityKeys.signDeviceKeys(impostor.identity, person.userId, impostor.device.encoded);
		const payload = e2ee.parseCreatePayload(setupPayload({ ...impostor, userId: person.userId, signature: signedForPerson }));
		await assert.rejects(e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload }), { code: 'E2EE_IDENTITY_EXISTS', status: 409 });
	});

	it("refuses device keys the person's identity didn't sign", async () => {
		const person = await makePerson();
		const stranger = await makePerson();
		const db = makeDb();
		// The stranger's device, signed by the stranger, presented with the person's identity.
		const payload = e2ee.parseCreatePayload(setupPayload(person, { devicePublicKeys: b64(stranger.device.encoded), deviceSignature: b64(stranger.signature) }));
		await assert.rejects(e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload }), { code: 'E2EE_BAD_SIGNATURE' });
	});

	it('without setup: only for someone set up already, and only with a device of their own', async () => {
		const person = await makePerson();
		const db = makeDb();
		const wraps = { forDevice: b64(randomBytes(1248)), forRecovery: b64(randomBytes(80)) };
		const byKeyId = (keyId) => e2ee.parseCreatePayload({ workspaceKey: wraps, deviceKeyId: keyId });

		await assert.rejects(e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload: byKeyId(toHex(person.device.keyId)) }), { code: 'E2EE_NO_IDENTITY' });

		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload: e2ee.parseCreatePayload(setupPayload(person)) });
		const second = randomUUID();
		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: second, payload: byKeyId(toHex(person.device.keyId)) });
		assert.equal([...db.keys.values()].filter((row) => row.workspaceId === second).length, 2);

		// Somebody else's device: an id from the request proves nothing.
		const other = await makePerson();
		await assert.rejects(e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload: byKeyId(toHex(other.device.keyId)) }), { code: 'E2EE_NOT_YOUR_DEVICE', status: 403 });

		// A device that was removed.
		db.devices.get(`${person.userId}|${toHex(person.device.keyId)}`).revokedAt = new Date();
		await assert.rejects(e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: randomUUID(), payload: byKeyId(toHex(person.device.keyId)) }), { code: 'E2EE_NOT_YOUR_DEVICE' });
	});
});

describe('reading your own keys', () => {
	it("returns the named device's wraps only if it's yours, and always your recovery copy", async () => {
		const person = await makePerson();
		const db = makeDb();
		const workspaceId = randomUUID();
		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId, payload: e2ee.parseCreatePayload(setupPayload(person)) });

		const mine = await e2ee.readOwnWorkspaceKeys(db, { userId: person.userId, workspaceId, deviceKeyId: toHex(person.device.keyId) });
		assert.deepEqual(mine.map((row) => row.recipient).sort(), [toHex(person.device.keyId), 'recovery'].sort());

		const other = await makePerson();
		const asOther = await e2ee.readOwnWorkspaceKeys(db, { userId: other.userId, workspaceId, deviceKeyId: toHex(person.device.keyId) });
		assert.deepEqual(asOther, []);
	});

	it('the router answers members of encrypted workspaces only, with no-store', async () => {
		const person = await makePerson();
		const plain = randomUUID();
		const secret = randomUUID();
		const db = makeDb({ memberships: [[person.userId, plain, 'OWNER'], [person.userId, secret, 'OWNER']], encryptedWorkspaces: [secret] });
		await e2ee.writeWorkspaceKeys(db, { mayCreateIdentity: async () => true, userId: person.userId, workspaceId: secret, payload: e2ee.parseCreatePayload(setupPayload(person)) });
		const router = createE2eeRouter({ prisma: db });

		const ask = (path, userId) =>
			new Promise((resolve) => {
				const res = {
					headersSent: false,
					writeHead(status, headers) {
						this.status = status;
						this.headers = headers;
					},
					end(body) {
						resolve({ status: this.status, headers: this.headers, body: JSON.parse(body) });
					},
					setHeader() {},
				};
				const handled = router({ method: 'GET', url: path, headers: { host: 'localhost' }, auth: userId ? { userId } : null }, res);
				assert.equal(handled, true);
			});

		const keyId = toHex(person.device.keyId);
		const ok = await ask(`/api/workspaces/${secret}/e2ee-keys?device=${keyId}`, person.userId);
		assert.equal(ok.status, 200);
		assert.equal(ok.headers['Cache-Control'], 'no-store');
		assert.equal(ok.body.keys.length, 2);

		assert.equal((await ask(`/api/workspaces/${plain}/e2ee-keys`, person.userId)).status, 409);
		assert.equal((await ask(`/api/workspaces/${randomUUID()}/e2ee-keys`, person.userId)).status, 403);
		assert.equal((await ask(`/api/workspaces/${secret}/e2ee-keys`, null)).status, 401);
		assert.equal((await ask(`/api/workspaces/not-a-uuid/e2ee-keys`, person.userId)).status, 400);
		assert.equal((await ask(`/api/workspaces/${secret}/e2ee-keys?device=zz`, person.userId)).status, 400);

		const me = await ask('/api/e2ee/me', person.userId);
		assert.equal(me.status, 200);
		assert.equal(me.body.identity.identityPublicKey, b64(person.identity.publicKey));
		assert.equal(me.body.devices.length, 1);
		const stranger = await ask('/api/e2ee/me', randomUUID());
		assert.deepEqual(stranger.body, { identity: null, devices: [] });

		assert.equal(router({ method: 'GET', url: '/api/workspaces', headers: {} }, {}), false);
	});
});
