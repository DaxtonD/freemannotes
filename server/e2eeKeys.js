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

/** identityKeys.ts's verifyDeviceKeys. Anything malformed is simply false. */
function verifyDeviceKeySignature(identityPublicKey, userId, encodedDeviceKeys, signature) {
	try {
		if (identityPublicKey.length !== IDENTITY_PUBLIC_LENGTH) return false;
		if (signature.length !== SIGNATURE_LENGTH || signature[0] !== FORMAT_VERSION || signature[1] !== ALG_SIG_ED25519) return false;
		const deviceKeysMessage = encodeFields([
			['user', Buffer.from(String(userId), 'utf8')],
			['device-keys', encodedDeviceKeys],
		]);
		const signed = encodeFields([
			['label', label('signature/device-keys')],
			['message', deviceKeysMessage],
		]);
		const key = crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, identityPublicKey]), format: 'der', type: 'spki' });
		return crypto.verify(null, signed, key, signature.subarray(2));
	} catch {
		return false;
	}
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

/**
 * Reads the `e2ee` part of a request to make an encrypted workspace (decision 32). With `setup`, it
 * carries the person's identity and first device too; without, it names one of their devices.
 */
function parseCreatePayload(raw) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('an encrypted workspace needs its keys');
	const workspaceKey = raw.workspaceKey;
	if (!workspaceKey || typeof workspaceKey !== 'object') throw new E2eeRequestError('an encrypted workspace needs its keys');
	const out = {
		deviceWrap: bytesField(workspaceKey.forDevice, 'workspace key for this device', SEALED_BLOB),
		// No recovery copy, no workspace: the phrase is what gets someone back in (decision 21).
		recoveryWrap: bytesField(workspaceKey.forRecovery, 'workspace key for recovery', SMALL_BLOB),
		setup: null,
		deviceKeyId: null,
	};
	if (raw.setup) {
		const setup = raw.setup;
		if (typeof setup !== 'object') throw new E2eeRequestError('setup: must be an object');
		const encodedPublicKeys = bytesField(setup.devicePublicKeys, 'device public keys', { exact: ENCODED_DEVICE_KEYS_LENGTH });
		if (encodedPublicKeys[0] !== FORMAT_VERSION || encodedPublicKeys[1] !== ALG_DEVICE_KEYS) throw new E2eeRequestError('device public keys: unknown format');
		const appDeviceId = typeof setup.appDeviceId === 'string' ? setup.appDeviceId.slice(0, 200) : '';
		out.setup = {
			identityPublicKey: bytesField(setup.identityPublicKey, 'identity public key', { exact: IDENTITY_PUBLIC_LENGTH }),
			identityWrapped: bytesField(setup.identityWrapped, 'wrapped identity key', SMALL_BLOB),
			recoveryKit: bytesField(setup.recoveryKit, 'recovery kit', SMALL_BLOB),
			encodedPublicKeys,
			deviceSignature: bytesField(setup.deviceSignature, 'device signature', { exact: SIGNATURE_LENGTH }),
			appDeviceId,
		};
	} else {
		out.deviceKeyId = keyIdField(raw.deviceKeyId);
	}
	return out;
}

/**
 * Writes an encrypted workspace's keys, inside the transaction that makes the workspace. Safe to run
 * again for a replayed offline request (decision 33): nothing already there is changed, and an
 * identity that differs from the one stored is refused (decision 34).
 */
async function writeWorkspaceKeys(tx, { userId, workspaceId, payload }) {
	let deviceKeyId = payload.deviceKeyId;
	const existingIdentity = await tx.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });

	if (payload.setup) {
		const setup = payload.setup;
		if (existingIdentity) {
			if (!Buffer.from(existingIdentity.identityPublicKey).equals(setup.identityPublicKey)) {
				throw new E2eeRequestError('you already have an encrypted-workspaces identity', 409, 'E2EE_IDENTITY_EXISTS');
			}
		} else {
			await tx.e2eeIdentity.create({
				data: {
					userId,
					identityPublicKey: setup.identityPublicKey,
					identityWrapped: setup.identityWrapped,
					recoveryKit: setup.recoveryKit,
				},
			});
		}
		if (!verifyDeviceKeySignature(setup.identityPublicKey, userId, setup.encodedPublicKeys, setup.deviceSignature)) {
			throw new E2eeRequestError("this device's keys aren't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
		}
		deviceKeyId = deviceKeyIdOf(setup.encodedPublicKeys);
		const existingDevice = await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
		if (existingDevice?.revokedAt) throw new E2eeRequestError('that device was removed', 409, 'E2EE_DEVICE_REVOKED');
		if (!existingDevice) {
			await tx.e2eeDevice.create({
				data: {
					userId,
					keyId: deviceKeyId,
					appDeviceId: setup.appDeviceId,
					encodedPublicKeys: setup.encodedPublicKeys,
					signature: setup.deviceSignature,
				},
			});
		}
	} else {
		if (!existingIdentity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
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
			}
			: null,
		devices: devices.map((device) => ({
			keyId: device.keyId,
			appDeviceId: device.appDeviceId,
			devicePublicKeys: toBase64Url(device.encodedPublicKeys),
			deviceSignature: toBase64Url(device.signature),
			createdAt: device.createdAt.toISOString(),
			revokedAt: device.revokedAt ? device.revokedAt.toISOString() : null,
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

module.exports = {
	E2eeRequestError,
	RECOVERY_RECIPIENT,
	deviceKeyIdOf,
	keyIdField,
	parseCreatePayload,
	readOwnE2ee,
	readOwnWorkspaceKeys,
	verifyDeviceKeySignature,
	writeWorkspaceKeys,
};
