'use strict';

// Getting back in, server side (encrypted-workspaces-plan.md, phase 5, decision 52).
//
// Three things, all bytes the server can't open:
//   - per passkey, the recovery master key (RMK) sealed so only that passkey's WebAuthn PRF secret
//     opens it: the fingerprint gets you back in after a cleared browser;
//   - a new recovery phrase: a new RMK, the kit, the identity key and every workspace's recovery
//     copy re-sealed under it, all in one transaction, and the old ones gone;
//   - the new RMK sealed to each of the person's other devices, waiting for them to pick it up.
//
// The recovery generation ties them together. It counts new phrases; anything sealed under an older
// RMK is refused. Without it a device that missed the change would keep writing recovery copies
// under the old RMK, and the old phrase would quietly keep working.
//
// Both writes are signed by the person's identity key (src/core/crypto/recoverySignatures.ts), and
// the server checks that before storing anything: a stolen session alone, with no device and no keys,
// could otherwise post a new phrase of junk and destroy the real phrase, the stored identity and
// every recovery copy in one request, or overwrite a passkey's copy.
//
// Devices check everything themselves (an RMK that doesn't open the identity key is refused there).
// What the server checks: sizes, that every row is the caller's own, that a new phrase covers every
// workspace and every other device (a workspace left out would stay openable with the old phrase,
// a device left out would keep the old key), and that nobody else changed it first.

const {
	E2eeRequestError,
	RECOVERY_RECIPIENT,
	SIGNATURE_LENGTH,
	bytesField,
	encodeFields,
	holdGeneration,
	keyIdField,
	recoveryChanged,
	verifyIdentitySignature,
} = require('./e2eeKeys');
const { canonicalUuid } = require('./canonicalUuid');

// The real sizes: a wrapped RMK, kit or identity key is about 80 bytes; a key sealed to a device
// about 1250. The database has the same bounds.
const SMALL_BLOB = { min: 32, max: 4096 };
const SEALED_BLOB = { min: 32, max: 8192 };
// More than anyone has; a request past them is refused rather than half done.
const MAX_WORKSPACES = 1000;
const MAX_DEVICES = 100;

function toBase64Url(bytes) {
	return Buffer.from(bytes).toString('base64url');
}

/** A WebAuthn credential id as the lock stores it: base64url, at most 1023 bytes. */
function credentialIdField(value) {
	if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{16,1400}$/.test(value)) throw new E2eeRequestError('credential id: not a passkey id');
	return value;
}

function generationField(value) {
	if (!Number.isSafeInteger(value) || value < 0) throw new E2eeRequestError('generation: must be a whole number');
	return value;
}

const utf8 = (text) => Buffer.from(String(text), 'utf8');

/** recoverySignatures.ts's sortedFields: entries in one order, whatever order they came in. */
function sortedFields(entries) {
	return encodeFields([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** recoverySignatures.ts's recoveryChangeMessage. */
function recoveryChangeMessage(userId, change) {
	return encodeFields([
		['user', utf8(userId)],
		['generation', utf8(change.generation)],
		['from-device', utf8(change.fromDeviceKeyId)],
		['recovery-kit', change.recoveryKit],
		['identity-wrapped', change.identityWrapped],
		['workspaces', sortedFields([...change.workspaces.values()].map((w) => [`${w.workspaceId}|${w.epoch}`, w.wrapped]))],
		['deliveries', sortedFields([...change.deliveries].map(([deviceKeyId, sealed]) => [deviceKeyId, sealed]))],
		['passkey', change.passkeyWrap ? encodeFields([['credential', utf8(change.passkeyWrap.credentialId)], ['wrapped', change.passkeyWrap.wrapped]]) : Buffer.alloc(0)],
	]);
}

/** recoverySignatures.ts's passkeyWrapMessage. */
function passkeyWrapMessage(userId, credentialId, generation, wrapped) {
	return encodeFields([
		['user', utf8(userId)],
		['credential', utf8(credentialId)],
		['generation', utf8(generation)],
		['wrapped', wrapped],
	]);
}

/** The person's identity public key: what their signature is checked against. It never changes (decision 34). */
async function identityPublicKeyOf(db, userId) {
	const identity = await db.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	if (!identity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	return Buffer.from(identity.identityPublicKey);
}

function badSignature() {
	return new E2eeRequestError("this isn't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
}

async function currentGeneration(db, userId) {
	const identity = await db.e2eeIdentity.findUnique({ where: { userId }, select: { recoveryGeneration: true } });
	if (!identity) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	return identity.recoveryGeneration ?? 0;
}

/** Your passkeys' sealed copies at the current generation (older ones are never kept). */
async function listOwnPasskeyWraps(prisma, userId) {
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { recoveryGeneration: true } });
	if (!identity) return { generation: null, wraps: [] };
	const generation = identity.recoveryGeneration ?? 0;
	const rows = await prisma.e2eePasskeyWrap.findMany({
		where: { userId, generation },
		orderBy: { createdAt: 'asc' },
		select: { credentialId: true, wrapped: true, updatedAt: true },
	});
	return {
		generation,
		wraps: rows.map((row) => ({ credentialId: row.credentialId, wrapped: toBase64Url(row.wrapped), updatedAt: new Date(row.updatedAt).toISOString() })),
	};
}

/**
 * Stores one of your passkeys' sealed copy of the RMK. The passkey must be one of yours (the lock's
 * list), the copy must be of the current generation's key, and it must be signed by your identity
 * (only your devices hold it). Replaces what that passkey had.
 */
async function putOwnPasskeyWrap(prisma, { userId, credentialId: rawCredentialId, raw }) {
	const credentialId = credentialIdField(rawCredentialId);
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('a passkey copy needs its generation and its sealed key');
	const generation = generationField(raw.generation);
	const wrapped = bytesField(raw.wrapped, 'sealed key for this passkey', SMALL_BLOB);
	const signature = bytesField(raw.signature, 'signature', { exact: SIGNATURE_LENGTH });
	const passkey = await prisma.userPasskey.findUnique({ where: { userId_credentialId: { userId, credentialId } }, select: { id: true } });
	if (!passkey) throw new E2eeRequestError('that passkey is not one of yours', 403, 'E2EE_NOT_YOUR_PASSKEY');
	const identityPublicKey = await identityPublicKeyOf(prisma, userId);
	if (!verifyIdentitySignature(identityPublicKey, 'passkey-wrap', passkeyWrapMessage(userId, credentialId, generation, wrapped), signature)) throw badSignature();
	await prisma.$transaction(async (tx) => {
		await holdGeneration(tx, userId, generation);
		await tx.e2eePasskeyWrap.upsert({
			where: { userId_credentialId: { userId, credentialId } },
			create: { userId, credentialId, generation, wrapped },
			update: { generation, wrapped, updatedAt: new Date() },
		});
	});
	return { credentialId, generation };
}

/** The new RMK sealed to this device after a new phrase, if one is waiting (the latest only). */
async function readOwnDelivery(prisma, { userId, deviceKeyId: rawDeviceKeyId }) {
	const deviceKeyId = keyIdField(rawDeviceKeyId);
	const generation = await currentGeneration(prisma, userId);
	const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: deviceKeyId } }, select: { revokedAt: true } });
	if (!device || device.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');
	const row = await prisma.e2eeRecoveryDelivery.findUnique({ where: { userId_deviceKeyId: { userId, deviceKeyId } }, select: { generation: true, sealed: true } });
	return { generation, delivery: row ? { generation: row.generation, sealed: toBase64Url(row.sealed) } : null };
}

function parseReplacement(raw) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('a new recovery phrase needs its keys');
	const generation = generationField(raw.generation);
	const fromDeviceKeyId = keyIdField(raw.fromDeviceKeyId);
	const recoveryKit = bytesField(raw.recoveryKit, 'recovery kit', SMALL_BLOB);
	const identityWrapped = bytesField(raw.identityWrapped, 'wrapped identity key', SMALL_BLOB);

	if (!Array.isArray(raw.workspaces) || raw.workspaces.length > MAX_WORKSPACES) throw new E2eeRequestError('workspaces: must be a list of recovery copies');
	const workspaces = new Map();
	for (const entry of raw.workspaces) {
		if (!entry || typeof entry !== 'object') throw new E2eeRequestError('workspaces: each must be an object');
		const workspaceId = canonicalUuid(entry.workspaceId);
		// In its one spelling already: the signature covers the id as sent.
		if (!workspaceId || workspaceId !== entry.workspaceId) throw new E2eeRequestError('workspaces: invalid workspace id');
		const epoch = entry.epoch === undefined ? 0 : entry.epoch;
		if (!Number.isSafeInteger(epoch) || epoch < 0) throw new E2eeRequestError('workspaces: epoch must be a whole number');
		const key = `${workspaceId}|${epoch}`;
		if (workspaces.has(key)) throw new E2eeRequestError('workspaces: the same one twice');
		workspaces.set(key, { workspaceId, epoch, wrapped: bytesField(entry.wrapped, 'workspace key for recovery', SMALL_BLOB) });
	}

	if (!Array.isArray(raw.deliveries) || raw.deliveries.length > MAX_DEVICES) throw new E2eeRequestError('deliveries: must be a list of sealed keys');
	const deliveries = new Map();
	for (const entry of raw.deliveries) {
		if (!entry || typeof entry !== 'object') throw new E2eeRequestError('deliveries: each must be an object');
		const deviceKeyId = keyIdField(entry.deviceKeyId);
		if (deliveries.has(deviceKeyId)) throw new E2eeRequestError('deliveries: the same device twice');
		deliveries.set(deviceKeyId, bytesField(entry.sealed, 'key sealed to a device', SEALED_BLOB));
	}

	let passkeyWrap = null;
	if (raw.passkeyWrap !== undefined && raw.passkeyWrap !== null) {
		if (typeof raw.passkeyWrap !== 'object') throw new E2eeRequestError('passkeyWrap: must be an object');
		passkeyWrap = {
			credentialId: credentialIdField(raw.passkeyWrap.credentialId),
			wrapped: bytesField(raw.passkeyWrap.wrapped, 'sealed key for this passkey', SMALL_BLOB),
		};
	}
	const signature = bytesField(raw.signature, 'signature', { exact: SIGNATURE_LENGTH });
	return { generation, fromDeviceKeyId, recoveryKit, identityWrapped, workspaces, deliveries, passkeyWrap, signature };
}

function sameKeys(have, want) {
	if (have.size !== want.size) return false;
	for (const key of have) if (!want.has(key)) return false;
	return true;
}

/**
 * A new recovery phrase (decision 52): replaces the RMK everywhere it's used, in one transaction.
 *   - The identity row's kit and wrapped identity key, if nobody changed them since `generation`
 *     (the first of two devices doing this at once wins; the other gets E2EE_RECOVERY_CHANGED).
 *   - Every recovery copy of a workspace key the person has, exactly: one left out would stay
 *     openable with the old phrase (E2EE_WORKSPACES_CHANGED, so the device fetches and retries).
 *     A deleted workspace's copy isn't asked for: it's removed.
 *   - The new RMK sealed to every other device of theirs that isn't removed, exactly: one left out
 *     would keep the old key and keep writing under it (E2EE_DEVICES_CHANGED).
 *   - Every passkey's copy deleted (they hold the old key), plus the asking device's passkey's new
 *     one if it sent it, since the fingerprint was just asked for.
 * All of it signed by the person's identity, checked first.
 */
async function replaceRecovery(prisma, { userId, raw }) {
	const replacement = parseReplacement(raw);
	const next = replacement.generation + 1;
	if (replacement.deliveries.has(replacement.fromDeviceKeyId)) throw new E2eeRequestError('deliveries: not to the device sending this');
	const identityPublicKey = await identityPublicKeyOf(prisma, userId);
	if (!verifyIdentitySignature(identityPublicKey, 'recovery-change', recoveryChangeMessage(userId, replacement), replacement.signature)) throw badSignature();
	if (replacement.passkeyWrap) {
		const passkey = await prisma.userPasskey.findUnique({
			where: { userId_credentialId: { userId, credentialId: replacement.passkeyWrap.credentialId } },
			select: { id: true },
		});
		if (!passkey) throw new E2eeRequestError('that passkey is not one of yours', 403, 'E2EE_NOT_YOUR_PASSKEY');
	}

	await prisma.$transaction(async (tx) => {
		// First, so the identity row is locked for the rest: a workspace being made at the same moment
		// waits for this, then finds the generation moved and is refused.
		const updated = await tx.e2eeIdentity.updateMany({
			where: { userId, recoveryGeneration: replacement.generation },
			data: { recoveryKit: replacement.recoveryKit, identityWrapped: replacement.identityWrapped, recoveryGeneration: next },
		});
		if (updated.count !== 1) {
			if (!(await tx.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } }))) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
			throw recoveryChanged();
		}

		const from = await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: replacement.fromDeviceKeyId } }, select: { revokedAt: true } });
		if (!from || from.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');

		const recoveryRows = await tx.e2eeWorkspaceKey.findMany({ where: { userId, recipient: RECOVERY_RECIPIENT }, select: { workspaceId: true, epoch: true } });
		// A deleted workspace keeps its rows until the cleanup removes it (a day later), but the key
		// routes already refuse it, so no device can send its copy and counting it would refuse every
		// new phrase until then. Its recovery copy goes now instead: it's sealed under the old key, and
		// the old phrase shouldn't open anything, a deleted workspace included.
		const workspaceIds = [...new Set(recoveryRows.map((row) => row.workspaceId))];
		const live = workspaceIds.length > 0 ? await tx.workspace.findMany({ where: { id: { in: workspaceIds }, deletedAt: null }, select: { id: true, e2eeLockedArchiveId: true } }) : [];
		const liveIds = new Set(live.map((workspace) => workspace.id));
		const deletedIds = workspaceIds.filter((workspaceId) => !liveIds.has(workspaceId));
		if (deletedIds.length > 0) await tx.e2eeWorkspaceKey.deleteMany({ where: { userId, recipient: RECOVERY_RECIPIENT, workspaceId: { in: deletedIds } } });
		// Locked by Start over: sealed under the OLD identity's key, which this device doesn't hold and
		// the old phrase still opens. Neither asked for nor touched; finding that phrase moves them
		// (server/e2eeStartOver.js). Counting them would refuse every new phrase until then.
		const lockedIds = new Set(live.filter((workspace) => workspace.e2eeLockedArchiveId).map((workspace) => workspace.id));
		const have = new Set(recoveryRows.filter((row) => liveIds.has(row.workspaceId) && !lockedIds.has(row.workspaceId)).map((row) => `${row.workspaceId}|${row.epoch}`));
		if (!sameKeys(have, new Set(replacement.workspaces.keys()))) {
			throw new E2eeRequestError('your encrypted workspaces changed while this was being made', 409, 'E2EE_WORKSPACES_CHANGED');
		}

		const devices = await tx.e2eeDevice.findMany({ where: { userId, revokedAt: null }, select: { keyId: true } });
		const others = new Set(devices.map((device) => device.keyId).filter((keyId) => keyId !== replacement.fromDeviceKeyId));
		if (!sameKeys(others, new Set(replacement.deliveries.keys()))) {
			throw new E2eeRequestError('your devices changed while this was being made', 409, 'E2EE_DEVICES_CHANGED');
		}

		for (const { workspaceId, epoch, wrapped } of replacement.workspaces.values()) {
			// The set matched, so a locked workspace can't be in it; said here too, so it can never be overwritten.
			if (lockedIds.has(workspaceId)) continue;
			await tx.e2eeWorkspaceKey.updateMany({ where: { workspaceId, userId, recipient: RECOVERY_RECIPIENT, epoch }, data: { wrapped } });
		}
		await tx.e2eeRecoveryDelivery.deleteMany({ where: { userId } });
		for (const [deviceKeyId, sealed] of replacement.deliveries) {
			await tx.e2eeRecoveryDelivery.create({ data: { userId, deviceKeyId, generation: next, sealed } });
		}
		await tx.e2eePasskeyWrap.deleteMany({ where: { userId } });
		if (replacement.passkeyWrap) {
			await tx.e2eePasskeyWrap.create({ data: { userId, credentialId: replacement.passkeyWrap.credentialId, generation: next, wrapped: replacement.passkeyWrap.wrapped } });
		}
	});
	return { generation: next };
}

module.exports = {
	credentialIdField,
	listOwnPasskeyWraps,
	putOwnPasskeyWrap,
	readOwnDelivery,
	replaceRecovery,
};
