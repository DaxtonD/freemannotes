'use strict';

// Encrypted workspaces' keys, server side (encrypted-workspaces-plan.md, decisions 30-37).
//
// The server keeps keys it can't use: a person's identity key wrapped under their recovery master
// key, the recovery kit (that master key wrapped under their phrase), their devices' PUBLIC keys, and
// each workspace's key wrapped for each of their devices and for their recovery. None of it opens
// anything without a device or the phrase.
//
// What the server does check, as defence in depth (devices check everything themselves):
//   - sizes, against what the formats can actually be;
//   - a device's key id, worked out here from its keys, never taken from the request;
//   - the person's identity signature over a device's keys, so a stolen session alone can't put
//     a device the person never signed into their list.
// The signature check mirrors src/core/crypto/identityKeys.ts exactly; tests/e2ee-keys.test.js
// signs with that code and verifies with this, so the two can't drift apart quietly.

const crypto = require('node:crypto');
const { NOT_CHECKED_IN, mayHoldOwnKey } = require('./e2eePeople');

const FORMAT_VERSION = 1;
const ALG_SIG_ED25519 = 0x05;
const ALG_DEVICE_KEYS = 0x07;
const IDENTITY_PUBLIC_LENGTH = 32;
const SIGNATURE_LENGTH = 66;
const ENCODED_DEVICE_KEYS_LENGTH = 1218;
const DEVICE_KEY_ID_LENGTH = 16;
const RECOVERY_RECIPIENT = 'recovery';
// Generous: the real sizes are about 80 bytes (wrapped identity, kit, recovery wrap) and 1250 (a
// sealed key). The database has the same bounds.
const SMALL_BLOB = { min: 32, max: 4096 };
const SEALED_BLOB = { min: 32, max: 8192 };

// DER prefix that turns a raw 32-byte Ed25519 public key into the SPKI form node:crypto imports.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

class E2eeRequestError extends Error {
	constructor(message, status = 400, code = 'E2EE_INVALID') {
		super(message);
		this.name = 'E2eeRequestError';
		this.status = status;
		this.code = code;
	}
}

function label(purpose) {
	return Buffer.from(`freeman/e2ee/v1/${purpose}`, 'utf8');
}

/** bytes.ts's encodeFields: each label and value preceded by its length, big-endian. */
function encodeFields(fields) {
	const parts = [];
	for (const [name, value] of fields) {
		const nameBytes = Buffer.from(name, 'utf8');
		const lengths = Buffer.alloc(4);
		lengths.writeUInt32BE(nameBytes.length);
		const valueLength = Buffer.alloc(4);
		valueLength.writeUInt32BE(value.length);
		parts.push(lengths, nameBytes, valueLength, Buffer.from(value));
	}
	return Buffer.concat(parts);
}

/** deviceKeys.ts's deviceKeyIdOf, as hex. */
function deviceKeyIdOf(encodedDeviceKeys) {
	return crypto.createHash('sha256').update(label('device-key-id')).update(encodedDeviceKeys).digest().subarray(0, DEVICE_KEY_ID_LENGTH).toString('hex');
}

/**
 * identityKeys.ts's verifySignature: true only for a well-formed signature by this identity over
 * exactly this purpose and message. Anything malformed is simply false.
 */
function verifyIdentitySignature(identityPublicKey, purpose, message, signature) {
	try {
		if (identityPublicKey.length !== IDENTITY_PUBLIC_LENGTH) return false;
		if (signature.length !== SIGNATURE_LENGTH || signature[0] !== FORMAT_VERSION || signature[1] !== ALG_SIG_ED25519) return false;
		const signed = encodeFields([
			['label', label(`signature/${purpose}`)],
			['message', message],
		]);
		const key = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, identityPublicKey]), format: 'der', type: 'spki' });
		return crypto.verify(null, signed, key, signature.subarray(2));
	} catch {
		return false;
	}
}

/** identityKeys.ts's verifyDeviceKeys. */
function verifyDeviceKeySignature(identityPublicKey, userId, encodedDeviceKeys, signature) {
	const deviceKeysMessage = encodeFields([
		['user', Buffer.from(String(userId), 'utf8')],
		['device-keys', encodedDeviceKeys],
	]);
	return verifyIdentitySignature(identityPublicKey, 'device-keys', deviceKeysMessage, signature);
}

/** A base64url field from the request, as bytes, within the sizes given. */
function bytesField(value, what, { exact, min, max }) {
	if (typeof value !== 'string') throw new E2eeRequestError(`${what}: not base64url`);
	// Too long to possibly fit: refused before anything is decoded.
	const most = exact ?? max;
	if (most !== undefined && value.length > Math.ceil((most * 4) / 3)) throw new E2eeRequestError(`${what}: too long`);
	if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new E2eeRequestError(`${what}: not base64url`);
	const bytes = Buffer.from(value, 'base64url');
	// Round-trip, so padding tricks or stray bits can't make two strings mean the same bytes.
	if (bytes.toString('base64url') !== value) throw new E2eeRequestError(`${what}: not base64url`);
	if (exact !== undefined && bytes.length !== exact) throw new E2eeRequestError(`${what}: must be ${exact} bytes`);
	if (min !== undefined && bytes.length < min) throw new E2eeRequestError(`${what}: too short`);
	if (max !== undefined && bytes.length > max) throw new E2eeRequestError(`${what}: too long`);
	return bytes;
}

function keyIdField(value) {
	if (typeof value !== 'string' || !/^[0-9a-f]{32}$/.test(value)) throw new E2eeRequestError('device key id: must be 32 hex characters');
	return value;
}

function recoveryChanged() {
	return new E2eeRequestError('your recovery phrase was changed on another device', 409, 'E2EE_RECOVERY_CHANGED');
}

/**
 * Takes the lock on the person's identity row and checks their recovery generation (how many new
 * phrases they've made, decision 52) is still `generation`, inside the caller's transaction.
 * Writing the same value still takes the row lock, so a new phrase being made at the same moment
 * waits for this transaction or makes this one fail, never both succeed. That's what stops a
 * recovery copy sealed under the old key landing after the key was replaced.
 */
async function holdGeneration(tx, userId, generation) {
	const held = await tx.e2eeIdentity.updateMany({ where: { userId, recoveryGeneration: generation }, data: { recoveryGeneration: generation } });
	if (held.count !== 1) throw recoveryChanged();
}

/**
 * Reads the `e2ee` part of a request to make an encrypted workspace (decision 32). With `setup`, it
 * carries the person's identity and first device too; without, it names one of their devices.
 */
function parseCreatePayload(raw) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('an encrypted workspace needs its keys');
	const workspaceKey = raw.workspaceKey;
	if (!workspaceKey || typeof workspaceKey !== 'object') throw new E2eeRequestError('an encrypted workspace needs its keys');
	// Which recovery master key sealed the recovery copy: devices before decision 52 didn't say, and
	// they only ever knew the first.
	const recoveryGeneration = raw.recoveryGeneration === undefined ? 0 : raw.recoveryGeneration;
	if (!Number.isSafeInteger(recoveryGeneration) || recoveryGeneration < 0) throw new E2eeRequestError('recoveryGeneration: must be a whole number');
	const out = {
		deviceWrap: bytesField(workspaceKey.forDevice, 'workspace key for this device', SEALED_BLOB),
		// No recovery copy, no workspace: the phrase is what gets someone back in (decision 21).
		recoveryWrap: bytesField(workspaceKey.forRecovery, 'workspace key for recovery', SMALL_BLOB),
		recoveryGeneration,
		setup: null,
		deviceKeyId: null,
	};
	if (raw.setup) out.setup = parseSetup(raw.setup);
	else out.deviceKeyId = keyIdField(raw.deviceKeyId);
	return out;
}

/**
 * A first setup: the identity (its public key, its private key wrapped under the recovery master key,
 * the recovery kit) and this device's signed public keys. It comes with a first encrypted workspace, or
 * on its own when someone joins an encrypted workspace somebody else made (POST /api/e2ee/setup).
 */
function parseSetup(setup) {
	if (!setup || typeof setup !== 'object') throw new E2eeRequestError('setup: must be an object');
	const encodedPublicKeys = bytesField(setup.devicePublicKeys, 'device public keys', { exact: ENCODED_DEVICE_KEYS_LENGTH });
	if (encodedPublicKeys[0] !== FORMAT_VERSION || encodedPublicKeys[1] !== ALG_DEVICE_KEYS) throw new E2eeRequestError('device public keys: unknown format');
	const appDeviceId = typeof setup.appDeviceId === 'string' ? setup.appDeviceId.slice(0, 200) : '';
	return {
		// The pass from the account password (server/e2eeSetupGrant.js), needed only for a first identity.
		grant: typeof setup.grant === 'string' ? setup.grant.slice(0, 200) : '',
		identityPublicKey: bytesField(setup.identityPublicKey, 'identity public key', { exact: IDENTITY_PUBLIC_LENGTH }),
		identityWrapped: bytesField(setup.identityWrapped, 'wrapped identity key', SMALL_BLOB),
		recoveryKit: bytesField(setup.recoveryKit, 'recovery kit', SMALL_BLOB),
		encodedPublicKeys,
		deviceSignature: bytesField(setup.deviceSignature, 'device signature', { exact: SIGNATURE_LENGTH }),
		appDeviceId,
	};
}

/**
 * Writes an encrypted workspace's keys, inside the transaction that makes the workspace. Safe to run
 * again for a replayed offline request (decision 33): nothing already there is changed, and an
 * identity that differs from the one stored is refused (decision 34).
 */
/** The browser a device is in, from the session cookie (never from the request body). */
function browserIdOf(knownDeviceId) {
	return typeof knownDeviceId === 'string' ? knownDeviceId.slice(0, 64) : '';
}

/**
 * `mayCreateIdentity` is asked only when this would store the account's FIRST identity: true only if
 * the request carried a live pass from the account password (server/e2eeSetupGrant.js, plan decision
 * 63). Left out, it's no: a caller that forgets can't create one.
 */
async function writeWorkspaceKeys(tx, { userId, workspaceId, payload, knownDeviceId = '', mayCreateIdentity = async () => false }) {
	let deviceKeyId = payload.deviceKeyId;
	const recoveryGeneration = payload.recoveryGeneration ?? 0;

	// ONLY for the person who made the workspace: this hands `userId` a key with no admission (plan
	// decision 66). Its one caller runs it in the transaction that makes the workspace, or replays that
	// for the workspace's owner and nobody else (workspaceRouter.js; tests/e2ee-people-postgres.test.js
	// tries it as someone else). Anyone else's copy comes through an admission.
	if (payload.setup) {
		deviceKeyId = await writeSetup(tx, { userId, setup: payload.setup, recoveryGeneration, knownDeviceId, mayCreateIdentity });
	} else {
		const existingIdentity = await tx.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
		if (!existingIdentity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
		// The recovery copy must be under today's recovery master key, not one a new phrase replaced.
		await holdGeneration(tx, userId, recoveryGeneration);
		// A device key id from the request proves nothing until it's shown to be one of yours.
		const device = await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
		if (!device || device.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');
	}

	for (const [recipient, wrapped] of [[deviceKeyId, payload.deviceWrap], [RECOVERY_RECIPIENT, payload.recoveryWrap]]) {
		const where = { workspaceId_userId_recipient_epoch: { workspaceId, userId, recipient, epoch: 0 } };
		const existing = await tx.e2eeWorkspaceKey.findUnique({ where, select: { id: true } });
		if (!existing) {
			await tx.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient, epoch: 0, wrapped, senderUserId: userId } });
		}
	}
	return { deviceKeyId };
}

/**
 * Stores a first setup's identity and device, inside the caller's transaction, and returns the
 * device's key id. Safe to replay: the same identity again only adds the device if it's missing; a
 * different one is refused (decision 34). `recoveryGeneration` is what a recovery copy in the same
 * request was sealed under; null when there's none (a setup on its own).
 */
async function writeSetup(tx, { userId, setup, recoveryGeneration, knownDeviceId = '', mayCreateIdentity = async () => false }) {
	// Before anything is written: a setup whose device the identity didn't sign keeps nothing.
	if (!verifyDeviceKeySignature(setup.identityPublicKey, userId, setup.encodedPublicKeys, setup.deviceSignature)) {
		throw new E2eeRequestError("this device's keys aren't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
	}
	const existingIdentity = await tx.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	if (existingIdentity) {
		if (!Buffer.from(existingIdentity.identityPublicKey).equals(setup.identityPublicKey)) {
			throw new E2eeRequestError('you already have an encrypted-workspaces identity', 409, 'E2EE_IDENTITY_EXISTS');
		}
		// A setup replayed after a new phrase carries a recovery copy under the old key.
		if (recoveryGeneration !== null) await holdGeneration(tx, userId, recoveryGeneration);
	} else {
		// A first identity starts at generation 0, so that's all a first setup can have sealed under.
		if (recoveryGeneration !== null && recoveryGeneration !== 0) throw recoveryChanged();
		// Whoever stores the first identity owns the account's encryption: not on a cookie alone.
		if (!(await mayCreateIdentity())) {
			throw new E2eeRequestError('type your password to set up encrypted workspaces', 403, 'E2EE_PASSWORD_NEEDED');
		}
		await tx.e2eeIdentity.create({
			data: {
				userId,
				identityPublicKey: setup.identityPublicKey,
				identityWrapped: setup.identityWrapped,
				recoveryKit: setup.recoveryKit,
			},
		});
	}
	const deviceKeyId = deviceKeyIdOf(setup.encodedPublicKeys);
	const existingDevice = await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
	if (existingDevice?.revokedAt) throw new E2eeRequestError('that device was removed', 409, 'E2EE_DEVICE_REVOKED');
	if (!existingDevice) {
		await tx.e2eeDevice.create({
			data: {
				userId,
				keyId: deviceKeyId,
				appDeviceId: setup.appDeviceId,
				knownDeviceId: browserIdOf(knownDeviceId),
				encodedPublicKeys: setup.encodedPublicKeys,
				signature: setup.deviceSignature,
			},
		});
	}
	return deviceKeyId;
}

/**
 * POST /api/e2ee/setup: encrypted workspaces set up with no workspace of your own, for someone who has
 * joined one somebody else made (plan decision 66). The same first setup, behind the same password
 * pass, as making your first encrypted workspace; after it the person waits to be checked in.
 *
 * `mayCreateIdentity(tx, grant)` says whether the pass is good (server/e2eeSetupGrant.js).
 * @returns {Promise<{ deviceKeyId: string }>}
 */
async function setUpIdentity(prisma, { userId, raw, knownDeviceId = '', mayCreateIdentity }) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('setting up needs your identity and this device');
	const setup = parseSetup(raw.setup);
	const attempt = () => prisma.$transaction(async (tx) => ({
		deviceKeyId: await writeSetup(tx, {
			userId,
			setup,
			recoveryGeneration: null,
			knownDeviceId,
			mayCreateIdentity: () => mayCreateIdentity(tx, setup.grant),
		}),
	}));
	try {
		return await attempt();
	} catch (error) {
		// The same setup twice at once (a replay racing the original): the other one stored it. Once
		// more sees it, and says whether it's this identity or a different one.
		if (error?.code !== 'P2002') throw error;
		return attempt();
	}
}

function toBase64Url(bytes) {
	return Buffer.from(bytes).toString('base64url');
}

/** Your own identity and devices (decision 35). Never anyone else's. */
async function readOwnE2ee(prisma, userId) {
	const [identity, devices] = await Promise.all([
		prisma.e2eeIdentity.findUnique({ where: { userId } }),
		prisma.e2eeDevice.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
	]);
	return {
		identity: identity
			? {
				identityPublicKey: toBase64Url(identity.identityPublicKey),
				identityWrapped: toBase64Url(identity.identityWrapped),
				recoveryKit: toBase64Url(identity.recoveryKit),
				// A device whose key is older picks up the new one (GET /api/e2ee/recovery).
				recoveryGeneration: identity.recoveryGeneration ?? 0,
			}
			: null,
		devices: devices.map((device) => ({
			keyId: device.keyId,
			appDeviceId: device.appDeviceId,
			devicePublicKeys: toBase64Url(device.encodedPublicKeys),
			deviceSignature: toBase64Url(device.signature),
			createdAt: device.createdAt.toISOString(),
			revokedAt: device.revokedAt ? device.revokedAt.toISOString() : null,
			// Checked by every device against the identity it holds before it acts on the removal.
			revocationSignature: device.revocationSignature ? toBase64Url(device.revocationSignature) : null,
		})),
	};
}

/**
 * A member's wrapped keys for one workspace: the named device's, if it's theirs and not revoked, and
 * their recovery copy. The caller has already checked live membership.
 */
async function readOwnWorkspaceKeys(prisma, { userId, workspaceId, deviceKeyId }) {
	const recipients = [RECOVERY_RECIPIENT];
	if (deviceKeyId) {
		const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
		if (device && !device.revokedAt) recipients.push(deviceKeyId);
	}
	const rows = await prisma.e2eeWorkspaceKey.findMany({
		where: { workspaceId, userId, recipient: { in: recipients } },
		orderBy: [{ epoch: 'asc' }, { createdAt: 'asc' }],
		select: { recipient: true, epoch: true, wrapped: true, senderUserId: true },
	});
	return rows.map((row) => ({ recipient: row.recipient, epoch: row.epoch, wrapped: toBase64Url(row.wrapped), senderUserId: row.senderUserId }));
}

/**
 * Registers another device for a person who already has an identity (decision 48): after the check
 * between two of their devices, or after recovery with the phrase, the new device signs its own keys
 * with the identity key it was given. The signature is checked here, as at create, so only someone
 * holding the identity key can add a device; a removed device stays removed. Safe to repeat.
 */
async function registerOwnDevice(prisma, { userId, raw, knownDeviceId = '' }) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('a device needs its keys');
	const encodedPublicKeys = bytesField(raw.devicePublicKeys, 'device public keys', { exact: ENCODED_DEVICE_KEYS_LENGTH });
	if (encodedPublicKeys[0] !== FORMAT_VERSION || encodedPublicKeys[1] !== ALG_DEVICE_KEYS) throw new E2eeRequestError('device public keys: unknown format');
	const signature = bytesField(raw.deviceSignature, 'device signature', { exact: SIGNATURE_LENGTH });
	const appDeviceId = typeof raw.appDeviceId === 'string' ? raw.appDeviceId.slice(0, 200) : '';
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	if (!identity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	if (!verifyDeviceKeySignature(identity.identityPublicKey, userId, encodedPublicKeys, signature)) {
		throw new E2eeRequestError("this device's keys aren't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
	}
	const deviceKeyId = deviceKeyIdOf(encodedPublicKeys);
	const existing = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
	if (existing?.revokedAt) throw new E2eeRequestError('that device was removed', 409, 'E2EE_DEVICE_REVOKED');
	if (existing) return { deviceKeyId, created: false };
	try {
		await prisma.e2eeDevice.create({ data: { userId, keyId: deviceKeyId, appDeviceId, knownDeviceId: browserIdOf(knownDeviceId), encodedPublicKeys, signature } });
	} catch (error) {
		// The same request twice at once: the other one made it.
		if (error?.code !== 'P2002') throw error;
		return { deviceKeyId, created: false };
	}
	return { deviceKeyId, created: true };
}

/**
 * Adds your own device's copy of a workspace key (decision 48): the device sealed it to itself after
 * opening the recovery copy. The caller has already checked live membership and that the workspace is
 * encrypted. The device must be yours and not removed, the epoch must be one you have a recovery copy
 * for (so it's a key that exists), and an existing copy is never overwritten.
 */
async function addOwnDeviceWrap(prisma, { userId, workspaceId, raw }) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('a workspace key needs its device and its sealed copy');
	const deviceKeyId = keyIdField(raw.deviceKeyId);
	const epoch = raw.epoch === undefined ? 0 : raw.epoch;
	if (!Number.isSafeInteger(epoch) || epoch < 0) throw new E2eeRequestError('epoch: must be a whole number');
	const wrapped = bytesField(raw.wrapped, 'sealed workspace key', SEALED_BLOB);
	const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
	if (!device || device.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');
	// Made it, or checked in with the identity you have now (plan decision 66). Holding a recovery copy
	// (below) already says so; this says it without trusting that every copy got there the right way.
	if (!(await mayHoldOwnKey(prisma, { userId, workspaceId }))) throw new E2eeRequestError(NOT_CHECKED_IN.error, 403, NOT_CHECKED_IN.code);
	const recovery = await prisma.e2eeWorkspaceKey.findUnique({
		where: { workspaceId_userId_recipient_epoch: { workspaceId, userId, recipient: RECOVERY_RECIPIENT, epoch } },
		select: { id: true },
	});
	if (!recovery) throw new E2eeRequestError('you have no key for that workspace at that epoch', 409, 'E2EE_NO_KEY');
	const where = { workspaceId_userId_recipient_epoch: { workspaceId, userId, recipient: deviceKeyId, epoch } };
	if (await prisma.e2eeWorkspaceKey.findUnique({ where, select: { id: true } })) return { created: false };
	try {
		await prisma.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: deviceKeyId, epoch, wrapped, senderUserId: userId } });
	} catch (error) {
		if (error?.code !== 'P2002') throw error;
		return { created: false };
	}
	return { created: true };
}

/**
 * A person let in to someone else's workspace writes their own recovery copy of its key (plan
 * decision 66): their first device opened the copy sealed to it by whoever let them in, and wraps the
 * key under their recovery master key, so every other device of theirs gets in the usual way
 * (decision 46). The caller has already checked live membership and that the workspace is encrypted.
 *
 * Only for someone who may hold the key (its maker, or let in with the identity they have now), at an
 * epoch they already hold a device copy for on a live device (so it's a key that was given to them),
 * under their current recovery phrase, and never over an existing copy. The server can't tell a good
 * copy from a bad one; a bad one only ever hurts the person who wrote it.
 */
async function addOwnRecoveryCopy(prisma, { userId, workspaceId, raw }) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('a recovery copy needs its epoch, its wrapped key and your phrase generation');
	const epoch = raw.epoch === undefined ? 0 : raw.epoch;
	if (!Number.isSafeInteger(epoch) || epoch < 0) throw new E2eeRequestError('epoch: must be a whole number');
	const generation = raw.recoveryGeneration;
	if (!Number.isSafeInteger(generation) || generation < 0) throw new E2eeRequestError('recoveryGeneration: must be a whole number');
	const wrapped = bytesField(raw.wrapped, 'wrapped workspace key', SMALL_BLOB);
	if (!(await mayHoldOwnKey(prisma, { userId, workspaceId }))) throw new E2eeRequestError(NOT_CHECKED_IN.error, 403, NOT_CHECKED_IN.code);
	const devices = (await prisma.e2eeDevice.findMany({ where: { userId, revokedAt: null }, select: { keyId: true } })).map((device) => device.keyId);
	const given = devices.length > 0
		? await prisma.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId, epoch, recipient: { in: devices } }, select: { id: true } })
		: null;
	if (!given) throw new E2eeRequestError('you have no key for that workspace at that epoch', 409, 'E2EE_NO_KEY');
	try {
		return await prisma.$transaction(async (tx) => {
			await holdGeneration(tx, userId, generation);
			const where = { workspaceId_userId_recipient_epoch: { workspaceId, userId, recipient: RECOVERY_RECIPIENT, epoch } };
			if (await tx.e2eeWorkspaceKey.findUnique({ where, select: { id: true } })) return { created: false };
			await tx.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: RECOVERY_RECIPIENT, epoch, wrapped, senderUserId: userId } });
			return { created: true };
		});
	} catch (error) {
		// Written by another of their devices at the same moment.
		if (error?.code === 'P2002') return { created: false };
		throw error;
	}
}

/**
 * The bytes a device signs, with the person's identity key, to remove one of their devices
 * (decision 55). src/core/crypto/deviceRemovalSignature.ts builds the same; the device key id is the
 * 32-character hex form used everywhere else.
 */
function deviceRemovalMessage(userId, deviceKeyId) {
	return encodeFields([
		['user', Buffer.from(String(userId), 'utf8')],
		['device', Buffer.from(String(deviceKeyId), 'utf8')],
	]);
}

/**
 * Removes one of your devices (decision 49): marked removed, its copies of workspace keys deleted,
 * and any check it was answering ended. It's never sent a key again and can't be registered again.
 * What it already holds it keeps; cutting that off is key rotation (phase 8).
 *
 * Only with the person's identity signature over the removal (decision 55): a stolen session alone
 * has no keys to sign with, so it can't remove anything, and the signature is kept so each device
 * can check it before wiping its keys. Removing a device already removed keeps the first signature.
 */
async function revokeOwnDevice(prisma, { userId, keyId, raw }) {
	const deviceKeyId = keyIdField(keyId);
	const signature = bytesField(raw?.signature, 'signature', { exact: SIGNATURE_LENGTH });
	const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true, knownDeviceId: true, revocationSignature: true } });
	if (!device) throw new E2eeRequestError('that device is not one of yours', 404, 'E2EE_NOT_YOUR_DEVICE');
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	if (!identity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	if (!verifyIdentitySignature(Buffer.from(identity.identityPublicKey), 'device-removal', deviceRemovalMessage(userId, deviceKeyId), signature)) {
		throw new E2eeRequestError('that removal is not signed by one of your devices', 403, 'E2EE_BAD_SIGNATURE');
	}
	const revokedAt = device.revokedAt ?? new Date();
	const revocationSignature = device.revocationSignature ?? signature;
	// Decision 49a: the browser it's in is signed out too, every sign-in made there before now.
	const browser = browserIdOf(device.knownDeviceId);
	await prisma.$transaction(async (tx) => {
		await tx.e2eeDevice.update({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, data: { revokedAt, revocationSignature } });
		await tx.e2eeWorkspaceKey.deleteMany({ where: { userId, recipient: deviceKeyId } });
		// A new recovery key still waiting for it is never picked up now.
		await tx.e2eeRecoveryDelivery.deleteMany({ where: { userId, deviceKeyId } });
		await tx.e2eePairingSession.updateMany({ where: { userId, holderDeviceKeyId: deviceKeyId, status: { in: ['waiting', 'answering'] } }, data: { status: 'aborted' } });
		// A check of someone else it was answering stops too (decision 66): that session's userId is the
		// person being checked, so the line above never matched it, and a lost phone mid-check must not
		// finish letting somebody in.
		await tx.e2eePairingSession.updateMany({
			where: { purpose: 'person', holderUserId: userId, holderDeviceKeyId: deviceKeyId, status: { in: ['waiting', 'answering'] } },
			data: { status: 'aborted', abortReason: 'access-changed' },
		});
		if (browser) {
			await tx.browserSignOut.upsert({
				where: { userId_knownDeviceId: { userId, knownDeviceId: browser } },
				create: { userId, knownDeviceId: browser, signedOutAt: new Date() },
				update: { signedOutAt: new Date() },
			});
		}
		await forgetEmptyAdmissions(tx, userId);
	});
	return { deviceKeyId, revokedAt: revokedAt.toISOString(), signedOut: Boolean(browser) };
}

/**
 * Someone let in to a workspace whose device copies have all gone before any of their devices
 * opened one (so no recovery copy of theirs was ever written) holds nothing for it. Left as it was,
 * the admission says they're in and the missing key says they aren't: their panel says "waiting" and
 * nobody's bell offers to let them in. Forgetting the admission puts them back to waiting, and whoever
 * checked them lets them in again with no pictures (their trust row is untouched).
 */
async function forgetEmptyAdmissions(tx, userId) {
	const admissions = await tx.e2eeAdmission.findMany({ where: { userId }, select: { workspaceId: true } });
	for (const { workspaceId } of admissions) {
		const left = await tx.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId }, select: { id: true } });
		if (!left) await tx.e2eeAdmission.deleteMany({ where: { workspaceId, userId } });
	}
}

module.exports = {
	E2eeRequestError,
	RECOVERY_RECIPIENT,
	SIGNATURE_LENGTH,
	addOwnDeviceWrap,
	addOwnRecoveryCopy,
	bytesField,
	deviceKeyIdOf,
	deviceRemovalMessage,
	encodeFields,
	holdGeneration,
	keyIdField,
	parseCreatePayload,
	parseSetup,
	recoveryChanged,
	readOwnE2ee,
	readOwnWorkspaceKeys,
	registerOwnDevice,
	revokeOwnDevice,
	setUpIdentity,
	verifyDeviceKeySignature,
	verifyIdentitySignature,
	writeSetup,
	writeWorkspaceKeys,
};
