'use strict';

// Start over, and finding the old phrase after it (encrypted-workspaces-plan.md, decision 63).
//
// Start over is for someone who lost their recovery phrase AND every device holding their keys: no
// way in is left, so they can't even make a new encrypted workspace (the account's identity is still
// the old one). It resets the identity and KEEPS their encrypted workspaces, locked, rather than
// deleting them (his choice, 2026-12-28): the server can't read them anyway, and a phrase found in a
// drawer next month should still open them. A suspected breach is a different thing, and the screens
// point to "Make a new recovery phrase" for it.
//
//   POST /api/e2ee/start-over {password}        identity archived, workspaces locked, devices gone
//   GET  /api/e2ee/archives                     what's locked, and the old kits to open it with
//   POST /api/e2ee/archives/:id/restore         nothing set up since: the old identity comes back
//   POST /api/e2ee/archives/:id/move            set up afresh since: the workspaces move to the new keys
//
// What keeps it safe:
//   - Start over takes the account password (a stolen cookie can't lock someone out of their
//     encryption), with the first-setup pass's strict limit, shared, so the two can't be used to get
//     twice the guesses. It can't read or destroy anything: every key stays where it was.
//   - Opening an archive again needs a signature by the OLD identity key, which only the old phrase
//     (or a device that kept the old keys) can produce; a move also needs one by the CURRENT identity.
//     Without that, a stolen session could overwrite a locked workspace's recovery copy with junk and
//     destroy it for good, which is the one thing locking must never allow.
//   - Removed devices stay removed: their rows are left alone (a restore would otherwise let a phone
//     the person removed register itself again with its old signature).
//   - Workspaces with other members aren't handled: nobody can share an encrypted workspace yet
//     (phase 6), and Start over refuses rather than lock someone else out.

const bcrypt = require('bcryptjs');
const { canonicalUuid } = require('./canonicalUuid');
const {
	E2eeRequestError,
	RECOVERY_RECIPIENT,
	SIGNATURE_LENGTH,
	bytesField,
	encodeFields,
	holdGeneration,
	keyIdField,
	verifyIdentitySignature,
} = require('./e2eeKeys');

const SMALL_BLOB = { min: 32, max: 4096 };
const SEALED_BLOB = { min: 32, max: 8192 };
const ENCODED_DEVICE_KEYS_LENGTH = 1218;
const MAX_WORKSPACES = 1000;

const utf8 = (text) => Buffer.from(String(text), 'utf8');
const toBase64Url = (bytes) => Buffer.from(bytes).toString('base64url');

/** archiveSignatures.ts's archiveRestoreMessage. */
function archiveRestoreMessage(userId, archiveId) {
	return encodeFields([
		['user', utf8(userId)],
		['archive', utf8(archiveId)],
	]);
}

/** archiveSignatures.ts's archiveMoveMessage. */
function archiveMoveMessage(userId, archiveId, move, identityPublicKey) {
	const entries = [...move.workspaces.values()].map((w) => [`${w.workspaceId}|${w.epoch}`, encodeFields([['recovery', w.recoveryWrap], ['device', w.deviceWrap]])]);
	return encodeFields([
		['user', utf8(userId)],
		['archive', utf8(archiveId)],
		['generation', utf8(move.generation)],
		['from-device', utf8(move.fromDeviceKeyId)],
		['identity', identityPublicKey],
		['workspaces', encodeFields(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))],
	]);
}

function noArchive() {
	return new E2eeRequestError('there is nothing locked under that', 404, 'E2EE_NO_ARCHIVE');
}

function badSignature() {
	return new E2eeRequestError("this isn't signed with your old keys", 400, 'E2EE_BAD_SIGNATURE');
}

function archiveIdField(value) {
	const id = canonicalUuid(value);
	if (!id) throw noArchive();
	return id;
}

/** e2ee_device's live rows as the archive keeps them (JSON), so a restore can put them back. */
function archivedDevice(device) {
	return {
		keyId: device.keyId,
		appDeviceId: device.appDeviceId || '',
		knownDeviceId: device.knownDeviceId || '',
		encodedPublicKeys: toBase64Url(device.encodedPublicKeys),
		signature: toBase64Url(device.signature),
		createdAt: new Date(device.createdAt).toISOString(),
	};
}

/** One of the archive's devices back as a row, or null for anything that isn't one (never trusted blindly). */
function deviceRowFrom(userId, entry) {
	try {
		if (!entry || typeof entry !== 'object') return null;
		const keyId = keyIdField(entry.keyId);
		const encodedPublicKeys = bytesField(entry.encodedPublicKeys, 'device public keys', { exact: ENCODED_DEVICE_KEYS_LENGTH });
		const signature = bytesField(entry.signature, 'device signature', { exact: SIGNATURE_LENGTH });
		const createdAt = new Date(entry.createdAt);
		return {
			userId,
			keyId,
			appDeviceId: typeof entry.appDeviceId === 'string' ? entry.appDeviceId.slice(0, 200) : '',
			knownDeviceId: typeof entry.knownDeviceId === 'string' ? entry.knownDeviceId.slice(0, 64) : '',
			encodedPublicKeys,
			signature,
			...(Number.isNaN(createdAt.getTime()) ? {} : { createdAt }),
		};
	} catch {
		return null;
	}
}

/** An archive nothing live points at any more opens nothing: it goes. Inside the caller's transaction. */
async function forgetEmptyArchive(tx, archiveId) {
	if (!archiveId) return false;
	const live = await tx.workspace.count({ where: { e2eeLockedArchiveId: archiveId, deletedAt: null } });
	if (live > 0) return false;
	await tx.e2eeIdentityArchive.deleteMany({ where: { id: archiveId } });
	return true;
}

/**
 * POST /api/e2ee/start-over {password}. The password first, then in one transaction: the identity
 * copied into an archive, every encrypted workspace not already locked marked locked under it, and
 * the identity, its devices (not removed ones), their copies of workspace keys, the passkeys' copies,
 * waiting deliveries and checks all gone. Recovery copies stay: the old phrase opens them.
 * @returns {Promise<{ status: number, body: object, headers?: object, lockedWorkspaceIds?: string[] }>}
 */
async function startOver(prisma, { userId, password, limiter, now = Date.now() }) {
	const attempt = limiter.take(`user:${userId}`);
	if (!attempt.ok) {
		return {
			status: 429,
			headers: { 'Retry-After': String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))) },
			body: { error: 'Too many tries. Wait a few minutes and try again.', code: 'TOO_MANY_REQUESTS' },
		};
	}
	const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, disabled: true } });
	if (!user || user.disabled) return { status: 403, body: { error: 'This account is switched off.', code: 'ACCOUNT_DISABLED' } };
	if (typeof password !== 'string' || !password || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
		return { status: 403, body: { error: 'That password is not right.', code: 'PASSWORD_WRONG' } };
	}

	const result = await prisma.$transaction(async (tx) => {
		// Takes the identity row's lock first, as a new phrase does: a workspace being made at the same
		// moment waits for this and is then refused (its identity is gone), never lands half-locked.
		const held = await tx.e2eeIdentity.updateMany({ where: { userId }, data: { recoveryGeneration: { increment: 0 } } });
		if (held.count !== 1) throw new E2eeRequestError('there is nothing to start over: encryption is not set up', 409, 'E2EE_NO_IDENTITY');
		const identity = await tx.e2eeIdentity.findUnique({ where: { userId } });

		const memberships = await tx.workspaceMember.findMany({
			where: { userId, workspace: { is: { deletedAt: null, encrypted: true } } },
			select: { workspaceId: true, workspace: { select: { e2eeLockedArchiveId: true } } },
		});
		const encryptedIds = memberships.map((m) => m.workspaceId);
		if (encryptedIds.length > 0) {
			const others = await tx.workspaceMember.count({ where: { workspaceId: { in: encryptedIds }, userId: { not: userId } } });
			if (others > 0) throw new E2eeRequestError('an encrypted workspace you are in has other people in it', 409, 'E2EE_SHARED_ENCRYPTED');
		}
		// Locked already under an earlier start over: they keep waiting for that phrase, not this one.
		const toLock = memberships.filter((m) => !m.workspace.e2eeLockedArchiveId).map((m) => m.workspaceId);

		let archive = null;
		// Nothing to lock, nothing to keep: there'd be nothing for the old phrase to open.
		if (toLock.length > 0) {
			const devices = await tx.e2eeDevice.findMany({ where: { userId, revokedAt: null }, orderBy: { createdAt: 'asc' } });
			archive = await tx.e2eeIdentityArchive.create({
				data: {
					userId,
					identityPublicKey: identity.identityPublicKey,
					identityWrapped: identity.identityWrapped,
					recoveryKit: identity.recoveryKit,
					recoveryGeneration: identity.recoveryGeneration ?? 0,
					devices: devices.map(archivedDevice),
				},
				select: { id: true, archivedAt: true },
			});
			await tx.workspace.updateMany({ where: { id: { in: toLock }, e2eeLockedArchiveId: null }, data: { e2eeLockedArchiveId: archive.id } });
		}

		// The devices' copies of workspace keys: under keys that are about to be forgotten. Only the
		// recovery copies matter now, and those stay.
		await tx.e2eeWorkspaceKey.deleteMany({ where: { userId, recipient: { not: RECOVERY_RECIPIENT } } });
		await tx.e2eeDevice.deleteMany({ where: { userId, revokedAt: null } });
		await tx.e2eePairingSession.deleteMany({ where: { userId } });
		// Its passkeys' copies and waiting deliveries go with it (cascade).
		await tx.e2eeIdentity.delete({ where: { userId } });
		return { archive, lockedWorkspaceIds: toLock };
	});

	return {
		status: 200,
		lockedWorkspaceIds: result.lockedWorkspaceIds,
		body: {
			archiveId: result.archive ? result.archive.id : null,
			archivedAt: result.archive ? new Date(result.archive.archivedAt).toISOString() : new Date(now).toISOString(),
			lockedWorkspaceIds: result.lockedWorkspaceIds,
		},
	};
}

/**
 * GET /api/e2ee/archives: your locked workspaces, by the start over that locked them, with what opening
 * them needs (the old kit, the old identity wrapped under it, each workspace's recovery copies), and
 * whether encryption is set up afresh (a restore needs it not to be). All of it bytes the server
 * can't open, and only your own.
 */
async function listOwnArchives(prisma, userId) {
	const [identity, archives] = await Promise.all([
		prisma.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } }),
		prisma.e2eeIdentityArchive.findMany({
			where: { userId },
			orderBy: { archivedAt: 'asc' },
			select: {
				id: true,
				identityPublicKey: true,
				identityWrapped: true,
				recoveryKit: true,
				recoveryGeneration: true,
				archivedAt: true,
				workspaces: { where: { deletedAt: null }, select: { id: true } },
			},
		}),
	]);
	const live = archives.filter((archive) => archive.workspaces.length > 0);
	const workspaceIds = live.flatMap((archive) => archive.workspaces.map((w) => w.id));
	const rows = workspaceIds.length > 0
		? await prisma.e2eeWorkspaceKey.findMany({
			where: { userId, recipient: RECOVERY_RECIPIENT, workspaceId: { in: workspaceIds } },
			orderBy: [{ epoch: 'asc' }],
			select: { workspaceId: true, epoch: true, wrapped: true },
		})
		: [];
	return {
		currentIdentity: Boolean(identity),
		archives: live.map((archive) => ({
			id: archive.id,
			archivedAt: new Date(archive.archivedAt).toISOString(),
			identityPublicKey: toBase64Url(archive.identityPublicKey),
			identityWrapped: toBase64Url(archive.identityWrapped),
			recoveryKit: toBase64Url(archive.recoveryKit),
			recoveryGeneration: archive.recoveryGeneration,
			workspaces: archive.workspaces.map(({ id }) => ({
				workspaceId: id,
				keys: rows.filter((row) => row.workspaceId === id).map((row) => ({ epoch: row.epoch, wrapped: toBase64Url(row.wrapped) })),
			})),
		})),
	};
}

async function ownArchive(db, userId, archiveId) {
	const archive = await db.e2eeIdentityArchive.findFirst({ where: { id: archiveId, userId } });
	if (!archive) throw noArchive();
	return archive;
}

/**
 * POST /api/e2ee/archives/:id/restore {signature}: undoes a start over nothing was set up after. Signed
 * by the old identity over this person and this archive (only the old phrase opens that key). The
 * identity comes back exactly as it was, its devices too (unless one's key id has been used since), its
 * workspaces open, and the archive goes. Refused once encryption is set up afresh: that's a move.
 */
async function restoreArchive(prisma, { userId, archiveId: rawArchiveId, raw }) {
	const archiveId = archiveIdField(rawArchiveId);
	const signature = bytesField(raw?.signature, 'signature', { exact: SIGNATURE_LENGTH });
	const archive = await ownArchive(prisma, userId, archiveId);
	if (!verifyIdentitySignature(Buffer.from(archive.identityPublicKey), 'archive-restore', archiveRestoreMessage(userId, archiveId), signature)) throw badSignature();

	const unlocked = await prisma.$transaction(async (tx) => {
		// Read again inside: a restore racing this one has taken it already.
		const current = await ownArchive(tx, userId, archiveId);
		if (await tx.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } })) {
			throw new E2eeRequestError('encryption was set up again since; move the workspaces instead', 409, 'E2EE_IDENTITY_EXISTS');
		}
		try {
			await tx.e2eeIdentity.create({
				data: {
					userId,
					identityPublicKey: current.identityPublicKey,
					identityWrapped: current.identityWrapped,
					recoveryKit: current.recoveryKit,
					recoveryGeneration: current.recoveryGeneration,
				},
			});
		} catch (error) {
			if (error?.code === 'P2002') throw new E2eeRequestError('encryption was set up again since; move the workspaces instead', 409, 'E2EE_IDENTITY_EXISTS');
			throw error;
		}
		const entries = Array.isArray(current.devices) ? current.devices : [];
		for (const entry of entries) {
			const row = deviceRowFrom(userId, entry);
			if (!row) continue;
			// A key id still there is a removed device (start over leaves those): it stays removed.
			if (await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: row.keyId } }, select: { id: true } })) continue;
			await tx.e2eeDevice.create({ data: row });
		}
		const workspaces = await tx.workspace.findMany({ where: { e2eeLockedArchiveId: archiveId, deletedAt: null }, select: { id: true } });
		await tx.workspace.updateMany({ where: { e2eeLockedArchiveId: archiveId }, data: { e2eeLockedArchiveId: null } });
		await tx.e2eeIdentityArchive.delete({ where: { id: archiveId } });
		return workspaces.map((w) => w.id);
	});
	return { restored: true, workspaceIds: unlocked };
}

function parseMove(raw) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('moving the workspaces needs their keys');
	if (!Number.isSafeInteger(raw.generation) || raw.generation < 0) throw new E2eeRequestError('generation: must be a whole number');
	const fromDeviceKeyId = keyIdField(raw.fromDeviceKeyId);
	if (!Array.isArray(raw.workspaces) || raw.workspaces.length > MAX_WORKSPACES) throw new E2eeRequestError('workspaces: must be a list of keys');
	const workspaces = new Map();
	for (const entry of raw.workspaces) {
		if (!entry || typeof entry !== 'object') throw new E2eeRequestError('workspaces: each must be an object');
		const workspaceId = canonicalUuid(entry.workspaceId);
		// In its one spelling already: the signatures cover the id as sent.
		if (!workspaceId || workspaceId !== entry.workspaceId) throw new E2eeRequestError('workspaces: invalid workspace id');
		const epoch = entry.epoch === undefined ? 0 : entry.epoch;
		if (!Number.isSafeInteger(epoch) || epoch < 0) throw new E2eeRequestError('workspaces: epoch must be a whole number');
		const key = `${workspaceId}|${epoch}`;
		if (workspaces.has(key)) throw new E2eeRequestError('workspaces: the same one twice');
		workspaces.set(key, {
			workspaceId,
			epoch,
			recoveryWrap: bytesField(entry.recoveryWrap, 'workspace key for recovery', SMALL_BLOB),
			deviceWrap: bytesField(entry.deviceWrap, 'workspace key for this device', SEALED_BLOB),
		});
	}
	return {
		generation: raw.generation,
		fromDeviceKeyId,
		workspaces,
		oldSignature: bytesField(raw.oldSignature, 'old signature', { exact: SIGNATURE_LENGTH }),
		signature: bytesField(raw.signature, 'signature', { exact: SIGNATURE_LENGTH }),
	};
}

/**
 * POST /api/e2ee/archives/:id/move: the old phrase was found after encryption was set up afresh. One of
 * the person's current devices opened the old keys and sends, for every locked workspace of the
 * archive and every epoch, the key wrapped under the CURRENT recovery master key and sealed to itself.
 * Signed by the old identity (the old phrase) and the current one (a current device), over exactly
 * that. In one transaction: the recovery copies replaced, this device's copies added, the workspaces
 * open, the archive gone. Every locked workspace at once, or none: one left behind would need the
 * old phrase again, which is the thing this ends.
 */
async function moveArchive(prisma, { userId, archiveId: rawArchiveId, raw }) {
	const archiveId = archiveIdField(rawArchiveId);
	const move = parseMove(raw);
	const archive = await ownArchive(prisma, userId, archiveId);
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	if (!identity) throw new E2eeRequestError('encryption is not set up again yet; restore instead', 409, 'E2EE_NO_IDENTITY');
	const currentPublicKey = Buffer.from(identity.identityPublicKey);
	const message = archiveMoveMessage(userId, archiveId, move, currentPublicKey);
	if (!verifyIdentitySignature(Buffer.from(archive.identityPublicKey), 'archive-move', message, move.oldSignature)) throw badSignature();
	if (!verifyIdentitySignature(currentPublicKey, 'archive-move', message, move.signature)) {
		throw new E2eeRequestError("this isn't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
	}

	const moved = await prisma.$transaction(async (tx) => {
		// The recovery copies must be under today's key, and the identity row is locked for the rest.
		await holdGeneration(tx, userId, move.generation);
		// The identity signed above must still be the one stored (a start over since would replace it).
		const now = await tx.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
		if (!now || !Buffer.from(now.identityPublicKey).equals(currentPublicKey)) throw new E2eeRequestError('your encryption changed while this was being made', 409, 'E2EE_RECOVERY_CHANGED');
		await ownArchive(tx, userId, archiveId);
		const from = await tx.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId: move.fromDeviceKeyId } }, select: { revokedAt: true } });
		if (!from || from.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');

		const workspaces = await tx.workspace.findMany({ where: { e2eeLockedArchiveId: archiveId, deletedAt: null }, select: { id: true } });
		const ids = workspaces.map((w) => w.id);
		const rows = ids.length > 0 ? await tx.e2eeWorkspaceKey.findMany({ where: { userId, recipient: RECOVERY_RECIPIENT, workspaceId: { in: ids } }, select: { workspaceId: true, epoch: true } }) : [];
		const have = new Set(rows.map((row) => `${row.workspaceId}|${row.epoch}`));
		const sent = new Set(move.workspaces.keys());
		if (have.size !== sent.size || [...have].some((key) => !sent.has(key))) {
			throw new E2eeRequestError('your locked workspaces changed while this was being made', 409, 'E2EE_WORKSPACES_CHANGED');
		}

		for (const { workspaceId, epoch, recoveryWrap, deviceWrap } of move.workspaces.values()) {
			await tx.e2eeWorkspaceKey.updateMany({ where: { workspaceId, userId, recipient: RECOVERY_RECIPIENT, epoch }, data: { wrapped: recoveryWrap } });
			await tx.e2eeWorkspaceKey.deleteMany({ where: { workspaceId, userId, recipient: move.fromDeviceKeyId, epoch } });
			await tx.e2eeWorkspaceKey.create({ data: { workspaceId, userId, recipient: move.fromDeviceKeyId, epoch, wrapped: deviceWrap, senderUserId: userId } });
		}
		await tx.workspace.updateMany({ where: { e2eeLockedArchiveId: archiveId }, data: { e2eeLockedArchiveId: null } });
		await tx.e2eeIdentityArchive.delete({ where: { id: archiveId } });
		return ids;
	});
	return { moved: true, workspaceIds: moved };
}

module.exports = {
	archiveMoveMessage,
	archiveRestoreMessage,
	forgetEmptyArchive,
	listOwnArchives,
	moveArchive,
	restoreArchive,
	startOver,
};
