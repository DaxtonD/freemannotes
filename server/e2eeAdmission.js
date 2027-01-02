'use strict';

// Letting a person into an encrypted workspace once they've been checked (encrypted-workspaces-plan.md,
// decision 66): the trust each side records after the check, who may see whose keys, who is waiting,
// and the admission that carries the workspace's key to the new person's devices.
//
// None of this is what keeps a stranger out. The devices do that: a key sealed to a device opens only
// there, and a device takes one only if it was signed by its own person or by someone they checked
// (step 4, src/core/e2ee/). What the server keeps honest is its own record, so it lists the right
// people as waiting and never hands a key row to someone nobody let in:
//
//   - A trust row is signed by its writer's identity, is about the key the subject has NOW, and is
//     written only between two people in the same encrypted workspace. Nothing here changes or
//     deletes one, and removal doesn't either: trust is between people, not about a workspace. Someone
//     who starts over has a new key, so the old row simply stops matching.
//   - An admission comes from a live member who may let people in (owner or admin, holds the key, not
//     locked), is for a member still waiting, names that person's current identity key, is signed by
//     the admitter's identity, and needs the admitter's own trust row for that key: no check, or a key
//     that has changed since, and there's no admission. It and the sealed keys go in together or not
//     at all.
//   - Sealed keys go only to that person's live devices, one each, at an epoch the admitter has a key
//     for.

const { canonicalUuid } = require('./canonicalUuid');
const { E2eeRequestError, SIGNATURE_LENGTH, bytesField, encodeFields, keyIdField, verifyIdentitySignature } = require('./e2eeKeys');
const { awaitingCheck, mayCheckPeopleIn } = require('./e2eePeople');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { canManageWorkspace } = require('./workspaceRoles');

const IDENTITY_KEY = { exact: 32 };
const SIGNATURE = { exact: SIGNATURE_LENGTH };
const SEALED_KEY = { min: 32, max: 8192 };
/** A person has a handful of devices. Past this it isn't one person's. */
const MAX_WRAPS = 32;

function userIdField(value, what = 'user') {
	const id = canonicalUuid(value);
	if (!id) throw new E2eeRequestError(`invalid ${what} id`);
	return id;
}

function workspaceIdField(value) {
	return userIdField(value, 'workspace');
}

/** Someone you share no encrypted workspace with, or a workspace you aren't in: nothing to see here. */
function notFound() {
	return new E2eeRequestError('not found', 404, 'NOT_FOUND');
}

function identityChanged() {
	return new E2eeRequestError("that isn't their identity any more; they may have started over, so check them again", 409, 'E2EE_IDENTITY_CHANGED');
}

/**
 * What a trust row's signature covers: who trusts whom, with which key. src/core/crypto builds the same
 * (step 4), signed with purpose 'person-trust'.
 */
function trustMessage(userId, subjectUserId, subjectIdentityKey) {
	return encodeFields([
		['user', Buffer.from(String(userId), 'utf8')],
		['subject', Buffer.from(String(subjectUserId), 'utf8')],
		['subject-identity', subjectIdentityKey],
	]);
}

/** What an admission's signature covers, purpose 'admission': which workspace, who, with which key. */
function admissionMessage(workspaceId, userId, identityKey) {
	return encodeFields([
		['workspace', Buffer.from(String(workspaceId), 'utf8')],
		['user', Buffer.from(String(userId), 'utf8')],
		['identity', identityKey],
	]);
}

async function identityOf(db, userId) {
	const row = await db.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } });
	return row ? Buffer.from(row.identityPublicKey) : null;
}

/** Both are live members of this workspace, and it's encrypted. */
async function bothInEncrypted(db, userIds, workspaceId) {
	if (!(await isWorkspaceEncrypted(db, workspaceId))) return false;
	for (const userId of userIds) {
		if (!(await findLiveWorkspaceMembership(db, userId, workspaceId))) return false;
	}
	return true;
}

/**
 * Records that the caller checked this person, and that this is their key. Written by each side's
 * device after the pictures matched and the hand-over checked out. Safe to repeat.
 */
async function recordPersonTrust(prisma, { userId, raw }) {
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('trust needs who, their key and your signature');
	const subjectUserId = userIdField(raw.subjectUserId, 'person');
	if (subjectUserId === userId) throw new E2eeRequestError("you don't check yourself");
	const workspaceId = workspaceIdField(raw.workspaceId);
	const subjectIdentityKey = bytesField(raw.subjectIdentityKey, 'their identity key', IDENTITY_KEY);
	const signature = bytesField(raw.signature, 'signature', SIGNATURE);
	if (!(await bothInEncrypted(prisma, [userId, subjectUserId], workspaceId))) throw notFound();
	const [own, theirs] = await Promise.all([identityOf(prisma, userId), identityOf(prisma, subjectUserId)]);
	if (!own) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	if (!theirs || !theirs.equals(subjectIdentityKey)) throw identityChanged();
	if (!verifyIdentitySignature(own, 'person-trust', trustMessage(userId, subjectUserId, subjectIdentityKey), signature)) {
		throw new E2eeRequestError("that isn't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
	}
	try {
		await prisma.e2eePersonTrust.create({ data: { userId, subjectUserId, subjectIdentityKey, signature, viaWorkspaceId: workspaceId } });
	} catch (error) {
		if (error?.code !== 'P2002') throw error;
		return { created: false };
	}
	return { created: true };
}

/** The caller's own trust rows, for their devices' trust store (step 4). Each is theirs to verify. */
async function listOwnTrust(prisma, { userId }) {
	const rows = await prisma.e2eePersonTrust.findMany({
		where: { userId },
		orderBy: { createdAt: 'asc' },
		select: { subjectUserId: true, subjectIdentityKey: true, signature: true, createdAt: true },
	});
	return rows.map((row) => ({
		subjectUserId: row.subjectUserId,
		subjectIdentityKey: Buffer.from(row.subjectIdentityKey).toString('base64url'),
		signature: Buffer.from(row.signature).toString('base64url'),
		createdAt: row.createdAt.toISOString(),
	}));
}

/**
 * Another member's keys, for a check in this workspace. Their identity key goes to anyone in the
 * workspace with them, so each side of a check can hold what it was handed against what the server
 * says (a server that showed one key in the check and another here is caught). Their devices' public
 * keys go only to someone who may let people in, and only while the person is waiting: those are the
 * devices the key gets sealed to. No device labels: the keys and what signs them.
 */
async function readPersonKeys(prisma, { callerUserId, subjectUserId: rawSubject, workspaceId: rawWorkspaceId }) {
	const subjectUserId = userIdField(rawSubject, 'person');
	const workspaceId = workspaceIdField(rawWorkspaceId);
	if (!(await bothInEncrypted(prisma, [callerUserId, subjectUserId], workspaceId))) throw notFound();
	const identity = await identityOf(prisma, subjectUserId);
	// The name too: someone in the workspace with them sees it in the members list anyway, and the screen
	// says who is checking you in.
	const user = await prisma.user.findUnique({ where: { id: subjectUserId }, select: { name: true } });
	const result = { userId: subjectUserId, name: user?.name ?? null, identityPublicKey: identity ? identity.toString('base64url') : null };
	if (identity && callerUserId !== subjectUserId
		&& (await mayCheckPeopleIn(prisma, { userId: callerUserId, workspaceId }))
		&& (await awaitingCheck(prisma, { userId: subjectUserId, workspaceId }))) {
		const devices = await prisma.e2eeDevice.findMany({
			where: { userId: subjectUserId, revokedAt: null },
			orderBy: { createdAt: 'asc' },
			select: { keyId: true, encodedPublicKeys: true, signature: true },
		});
		result.devices = devices.map((device) => ({
			deviceKeyId: device.keyId,
			devicePublicKeys: Buffer.from(device.encodedPublicKeys).toString('base64url'),
			deviceSignature: Buffer.from(device.signature).toString('base64url'),
		}));
	}
	return result;
}

/**
 * Everyone waiting for the caller to check them in: members of the encrypted workspaces the caller may
 * let people into who have no admission and no key yet, newest first. This is the bell's "check in"
 * item (board 13): it stays until they're let in or taken out, whatever happens to the 10-minute
 * sessions. `openCheckId` is a session their waiting panel has open right now, if any;
 * `checkedBefore`, that the caller already checked them with the key they have now (then no
 * pictures, decision 5).
 */
async function listAwaiting(prisma, { userId, now = Date.now() }) {
	const memberships = await prisma.workspaceMember.findMany({
		where: { userId, user: { is: { disabled: false } }, workspace: { is: { deletedAt: null, encrypted: true, e2eeLockedArchiveId: null } } },
		select: { workspaceId: true, role: true, workspace: { select: { name: true } } },
	});
	const managed = memberships.filter((member) => canManageWorkspace(member.role));
	if (managed.length === 0) return [];
	const held = new Set((await prisma.e2eeWorkspaceKey.findMany({
		where: { userId, workspaceId: { in: managed.map((member) => member.workspaceId) } },
		select: { workspaceId: true },
	})).map((row) => row.workspaceId));
	const workspaces = new Map(managed.filter((member) => held.has(member.workspaceId)).map((member) => [member.workspaceId, member.workspace.name]));
	if (workspaces.size === 0) return [];
	const workspaceIds = [...workspaces.keys()];

	const members = await prisma.workspaceMember.findMany({
		where: { workspaceId: { in: workspaceIds }, userId: { not: userId }, user: { is: { disabled: false } } },
		select: { userId: true, workspaceId: true, createdAt: true, user: { select: { name: true, email: true, e2eeIdentity: { select: { identityPublicKey: true } } } } },
	});
	if (members.length === 0) return [];
	const memberIds = [...new Set(members.map((member) => member.userId))];
	const pair = (row) => `${row.workspaceId}|${row.userId}`;
	const [keys, admissions, trust, sessions] = await Promise.all([
		prisma.e2eeWorkspaceKey.findMany({ where: { workspaceId: { in: workspaceIds }, userId: { in: memberIds } }, select: { workspaceId: true, userId: true } }),
		prisma.e2eeAdmission.findMany({ where: { workspaceId: { in: workspaceIds }, userId: { in: memberIds } }, select: { workspaceId: true, userId: true } }),
		prisma.e2eePersonTrust.findMany({ where: { userId, subjectUserId: { in: memberIds } }, select: { subjectUserId: true, subjectIdentityKey: true } }),
		prisma.e2eePairingSession.findMany({
			where: { purpose: 'person', workspaceId: { in: workspaceIds }, userId: { in: memberIds }, status: 'waiting', expiresAt: { gt: new Date(now) } },
			orderBy: { createdAt: 'desc' },
			select: { id: true, workspaceId: true, userId: true },
		}),
	]);
	const inAlready = new Set([...keys, ...admissions].map(pair));
	const openCheck = new Map();
	for (const session of sessions) if (!openCheck.has(pair(session))) openCheck.set(pair(session), session.id);

	return members
		.filter((member) => !inAlready.has(pair(member)))
		.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
		.map((member) => {
			const identity = member.user.e2eeIdentity?.identityPublicKey ? Buffer.from(member.user.e2eeIdentity.identityPublicKey) : null;
			return {
				workspaceId: member.workspaceId,
				workspaceName: workspaces.get(member.workspaceId) || '',
				userId: member.userId,
				name: member.user.name,
				email: member.user.email,
				joinedAt: member.createdAt ? member.createdAt.toISOString() : null,
				hasIdentity: Boolean(identity),
				checkedBefore: Boolean(identity && trust.some((row) => row.subjectUserId === member.userId && identity.equals(Buffer.from(row.subjectIdentityKey)))),
				openCheckId: openCheck.get(pair(member)) || null,
			};
		});
}

function parseWraps(raw) {
	if (!Array.isArray(raw) || raw.length === 0) throw new E2eeRequestError('the key has to go to at least one of their devices');
	if (raw.length > MAX_WRAPS) throw new E2eeRequestError('too many devices');
	const seen = new Set();
	return raw.map((wrap) => {
		if (!wrap || typeof wrap !== 'object') throw new E2eeRequestError('each sealed key needs its device');
		const deviceKeyId = keyIdField(wrap.deviceKeyId);
		const epoch = wrap.epoch === undefined ? 0 : wrap.epoch;
		if (!Number.isSafeInteger(epoch) || epoch < 0) throw new E2eeRequestError('epoch: must be a whole number');
		const slot = `${deviceKeyId}|${epoch}`;
		if (seen.has(slot)) throw new E2eeRequestError('one sealed key per device');
		seen.add(slot);
		return { deviceKeyId, epoch, wrapped: bytesField(wrap.wrapped, 'sealed workspace key', SEALED_KEY) };
	});
}

/**
 * Lets a checked person in: their admission, and the workspace's key sealed to their devices, in one
 * go. The same call for a first check and for someone the caller checked before (decision 66 B7):
 * either way the caller's trust row for their current key is what says they were checked.
 *
 * @returns {Promise<{ workspaceId: string, subjectUserId: string }>}
 */
async function admitPerson(prisma, { userId, workspaceId: rawWorkspaceId, raw }) {
	const workspaceId = workspaceIdField(rawWorkspaceId);
	if (!raw || typeof raw !== 'object') throw new E2eeRequestError('an admission needs who, their key, your signature and the sealed keys');
	const subjectUserId = userIdField(raw.subjectUserId, 'person');
	const identityKey = bytesField(raw.identityKey, 'their identity key', IDENTITY_KEY);
	const signature = bytesField(raw.signature, 'signature', SIGNATURE);
	const wraps = parseWraps(raw.wraps);

	if (!(await findLiveWorkspaceMembership(prisma, userId, workspaceId))) throw new E2eeRequestError('Forbidden', 403, 'FORBIDDEN');
	if (!(await mayCheckPeopleIn(prisma, { userId, workspaceId }))) {
		throw new E2eeRequestError("Only an owner or admin who can open this encrypted workspace can let people in, and not while it's locked.", 403, 'E2EE_CANT_CHECK');
	}
	if (subjectUserId === userId || !(await awaitingCheck(prisma, { userId: subjectUserId, workspaceId }))) {
		throw new E2eeRequestError("they aren't waiting to be let in here", 409, 'E2EE_NOT_WAITING');
	}
	const [own, theirs] = await Promise.all([identityOf(prisma, userId), identityOf(prisma, subjectUserId)]);
	if (!own) throw new E2eeRequestError('set up encrypted workspaces first', 409, 'E2EE_NO_IDENTITY');
	if (!theirs || !theirs.equals(identityKey)) throw identityChanged();
	const trusted = await prisma.e2eePersonTrust.findUnique({
		where: { userId_subjectUserId_subjectIdentityKey: { userId, subjectUserId, subjectIdentityKey: identityKey } },
		select: { id: true },
	});
	if (!trusted) throw new E2eeRequestError('check them first', 409, 'E2EE_NOT_CHECKED');
	if (!verifyIdentitySignature(own, 'admission', admissionMessage(workspaceId, subjectUserId, identityKey), signature)) {
		throw new E2eeRequestError("that isn't signed by your identity", 400, 'E2EE_BAD_SIGNATURE');
	}

	const deviceIds = [...new Set(wraps.map((wrap) => wrap.deviceKeyId))];
	const live = await prisma.e2eeDevice.findMany({ where: { userId: subjectUserId, revokedAt: null, keyId: { in: deviceIds } }, select: { keyId: true } });
	if (live.length !== deviceIds.length) throw new E2eeRequestError("that isn't one of their devices, or it was removed", 409, 'E2EE_NOT_THEIR_DEVICE');
	for (const epoch of new Set(wraps.map((wrap) => wrap.epoch))) {
		const held = await prisma.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId, epoch }, select: { id: true } });
		if (!held) throw new E2eeRequestError('you have no key for that workspace at that epoch', 409, 'E2EE_NO_KEY');
	}

	try {
		await prisma.$transaction(async (tx) => {
			await tx.e2eeAdmission.create({ data: { workspaceId, userId: subjectUserId, identityKey, admittedByUserId: userId, signature } });
			for (const wrap of wraps) {
				await tx.e2eeWorkspaceKey.create({
					data: { workspaceId, userId: subjectUserId, recipient: wrap.deviceKeyId, epoch: wrap.epoch, wrapped: wrap.wrapped, senderUserId: userId },
				});
			}
		});
	} catch (error) {
		// Let in by someone else a moment ago, or taken out a moment ago (the admission hangs off the
		// membership, so its insert fails once that's gone).
		if (error?.code === 'P2002') throw new E2eeRequestError('someone has just let them in', 409, 'E2EE_ALREADY_ADMITTED');
		if (error?.code === 'P2003') throw new E2eeRequestError("they aren't waiting to be let in here", 409, 'E2EE_NOT_WAITING');
		throw error;
	}
	// A panel that was waiting for a check doesn't need one now. Deleted, not marked done: nobody
	// answered it, and a done check has to name who did (the table's purpose_check). It holds no
	// messages, and the panel learns it's in from the wake-up, not from the check.
	await prisma.e2eePairingSession.deleteMany({
		where: { purpose: 'person', workspaceId, userId: subjectUserId, status: 'waiting' },
	});
	return { workspaceId, subjectUserId };
}

module.exports = {
	admissionMessage,
	admitPerson,
	listAwaiting,
	listOwnTrust,
	readPersonKeys,
	recordPersonTrust,
	trustMessage,
	userIdField,
	workspaceIdField,
};
