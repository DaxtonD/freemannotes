'use strict';

// Checking a person into an encrypted workspace (encrypted-workspaces-plan.md, decisions 64 and 66):
// the server's part, which, as for your own devices (server/e2eePairing.js), is passing messages it
// can't use. What it could do is swap keys in the middle, and the pictures catch that. The checks here
// keep the session honest:
//
//   - Two people. The one being checked in (the joiner, the session's user_id) opens it from their
//     waiting panel; a member who may let people in (mayCheckPeopleIn) answers and is recorded as
//     holder_user_id. A side is its token AND its person: a token from the wrong account is no side.
//   - The joiner's first message binds who answered (ceremony.ts puts both user ids in the
//     commitment), so it can't come with the request the way it does between your own devices. The
//     session opens empty, someone answers, the joiner reads who, and commits. From there the messages
//     are the same, except that both sides hand over (each its identity key and user id), and both
//     say done: the joiner once it has recorded who checked it, then the holder once it has let them
//     in. The holder's done ends it.
//   - Every step checks again that both may still take part: the joiner a member still waiting, the
//     holder still allowed to let people in. Taken out, demoted, locked or disabled mid-check, and the
//     check ends with 'access-changed' for both sides.
//   - One open check per person per workspace: opening another ends the old one.
//   - Someone who isn't in the workspace is told the check is gone, whether or not it exists.

const crypto = require('node:crypto');
const { E2eeRequestError, bytesField, keyIdField } = require('./e2eeKeys');
const { SESSION_LIFETIME_MS, expectedNext, shared } = require('./e2eePairing');
const { awaitingCheck, mayCheckPeopleIn } = require('./e2eePeople');
const { isWorkspaceEncrypted, isWorkspaceLocked } = require('./encryptedWorkspaces');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { workspaceIdField } = require('./e2eeAdmission');

const {
	APP_DEVICE_ID_MAX_CHARS,
	BODY_SIZES,
	LABEL_MAX_CHARS,
	MESSAGE_TYPES,
	OPEN_STATUSES,
	cleanText,
	endSession,
	gone,
	hashToken,
	newToken,
	notYourSide,
	readMessagesAfter,
	sessionIdField,
	tokenMatches,
} = shared;

const PERSON = 'person';

function accessChanged() {
	return new E2eeRequestError("this check stopped: one of you can't take part in it any more", 410, 'E2EE_CHECK_ACCESS_CHANGED');
}

/** What both devices bind into the check. Only once someone has answered is there a holder to bind. */
function descriptor(session) {
	return { sessionId: session.id, purpose: PERSON, keyHolderUserId: session.holderUserId, joinerUserId: session.userId };
}

const SESSION_SELECT = {
	id: true,
	userId: true,
	workspaceId: true,
	holderUserId: true,
	status: true,
	abortReason: true,
	expiresAt: true,
	joinerTokenHash: true,
	holderTokenHash: true,
};

/**
 * Both may still take part: the joiner still in the workspace with their account on, the holder (once
 * there is one) still allowed to let them in. "Still in", not "still waiting": the holder lets them in
 * before the joiner's last message, and that mustn't stop the check it finishes. Only waiting people
 * can be answered (answerPersonCheck), and only they can be let in (admitPerson).
 */
async function bothStillMay(prisma, session) {
	const joiner = await prisma.workspaceMember.findFirst({
		where: {
			userId: session.userId,
			workspaceId: session.workspaceId,
			user: { is: { disabled: false } },
			workspace: { is: { deletedAt: null, encrypted: true } },
		},
		select: { userId: true },
	});
	if (!joiner) return false;
	if (session.holderUserId && !(await mayCheckPeopleIn(prisma, { userId: session.holderUserId, workspaceId: session.workspaceId }))) return false;
	return true;
}

/**
 * The caller's open check and their side of it, or an error. Ends the check for both sides if either
 * can't take part any more.
 */
async function openSideOf(prisma, { userId, sessionId, token, now }) {
	const session = await prisma.e2eePairingSession.findFirst({
		where: { id: sessionId, purpose: PERSON, OR: [{ userId }, { holderUserId: userId }] },
		select: SESSION_SELECT,
	});
	if (!session || session.expiresAt.getTime() <= now) throw gone();
	const side = session.userId === userId && tokenMatches(token, session.joinerTokenHash)
		? 'joiner'
		: session.holderUserId === userId && tokenMatches(token, session.holderTokenHash)
			? 'holder'
			: null;
	if (!side) throw notYourSide();
	if (OPEN_STATUSES.includes(session.status) && !(await bothStillMay(prisma, session))) {
		await endSession(prisma, session.id, 'aborted', 'access-changed');
		return { session: { ...session, status: 'aborted', abortReason: 'access-changed' }, side };
	}
	return { session, side };
}

/**
 * The joiner's waiting panel opens a check, so whoever may let them in can answer it. No first message
 * yet: that comes once someone has answered (see the top of this file).
 */
async function openPersonCheck({ prisma, userId, workspaceId: rawWorkspaceId, appDeviceId, label, now = Date.now() }) {
	const workspaceId = workspaceIdField(rawWorkspaceId);
	if (!(await findLiveWorkspaceMembership(prisma, userId, workspaceId))) throw new E2eeRequestError('Forbidden', 403, 'FORBIDDEN');
	if (!(await isWorkspaceEncrypted(prisma, workspaceId))) throw new E2eeRequestError('This workspace is not encrypted', 409, 'WORKSPACE_NOT_ENCRYPTED');
	if (await isWorkspaceLocked(prisma, workspaceId)) throw new E2eeRequestError("this workspace is locked, so nobody can be let in until it's opened again", 409, 'E2EE_WORKSPACE_LOCKED');
	if (!(await awaitingCheck(prisma, { userId, workspaceId }))) throw new E2eeRequestError("you're already in", 409, 'E2EE_ALREADY_CHECKED_IN');
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } });
	if (!identity) throw new E2eeRequestError('set up encrypted workspaces on this device first', 409, 'E2EE_NO_IDENTITY');
	if ((await prisma.e2eeDevice.count({ where: { userId, revokedAt: null } })) === 0) {
		throw new E2eeRequestError('set up encrypted workspaces on this device first', 409, 'E2EE_NO_DEVICE');
	}

	// Expired checks go whenever a new one is made, as between your own devices.
	await prisma.e2eePairingSession.deleteMany({ where: { expiresAt: { lte: new Date(now) } } });
	const open = await prisma.e2eePairingSession.findMany({
		where: { purpose: PERSON, userId, workspaceId, status: { in: OPEN_STATUSES } },
		select: { id: true },
	});
	for (const session of open) await endSession(prisma, session.id, 'aborted', 'cancelled');

	const id = crypto.randomUUID();
	const token = newToken();
	const expiresAt = new Date(now + SESSION_LIFETIME_MS);
	await prisma.e2eePairingSession.create({
		data: {
			id,
			userId,
			purpose: PERSON,
			workspaceId,
			joinerAppDeviceId: cleanText(appDeviceId, APP_DEVICE_ID_MAX_CHARS),
			joinerLabel: cleanText(label, LABEL_MAX_CHARS),
			joinerTokenHash: hashToken(token),
			createdAt: new Date(now),
			expiresAt,
		},
	});
	return { sessionId: id, token, expiresAt: expiresAt.toISOString() };
}

/**
 * A member who may let people in answers. The first to do so is the holder; another gets 409.
 * Returns what both devices bind into the check and the holder's token.
 */
async function answerPersonCheck({ prisma, userId, sessionId: rawSessionId, deviceKeyId, now = Date.now() }) {
	const sessionId = sessionIdField(rawSessionId);
	const keyId = keyIdField(deviceKeyId);
	const found = await prisma.e2eePairingSession.findFirst({ where: { id: sessionId, purpose: PERSON }, select: SESSION_SELECT });
	if (!found || found.expiresAt.getTime() <= now || !found.workspaceId) throw gone();
	// Not in the workspace: the check might as well not exist.
	if (!(await findLiveWorkspaceMembership(prisma, userId, found.workspaceId))) throw gone();
	if (found.userId === userId) throw notYourSide();
	if (!(await mayCheckPeopleIn(prisma, { userId, workspaceId: found.workspaceId }))) {
		throw new E2eeRequestError("Only an owner or admin who can open this encrypted workspace can let people in, and not while it's locked.", 403, 'E2EE_CANT_CHECK');
	}
	if (!OPEN_STATUSES.includes(found.status)) throw gone();
	if (!(await awaitingCheck(prisma, { userId: found.userId, workspaceId: found.workspaceId }))) {
		await endSession(prisma, found.id, 'aborted', 'access-changed');
		throw accessChanged();
	}
	const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId } }, select: { revokedAt: true } });
	if (!device || device.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');

	const token = newToken();
	const claimed = await prisma.e2eePairingSession.updateMany({
		where: { id: sessionId, purpose: PERSON, status: 'waiting', expiresAt: { gt: new Date(now) } },
		data: { status: 'answering', holderUserId: userId, holderTokenHash: hashToken(token), holderDeviceKeyId: keyId },
	});
	if (claimed.count === 0) throw new E2eeRequestError('someone else is checking them in', 409, 'E2EE_PAIRING_TAKEN');
	return {
		session: descriptor({ ...found, holderUserId: userId }),
		token,
		joinerUserId: found.userId,
		workspaceId: found.workspaceId,
	};
}

/** A side's next message. Returns its sequence number and the check's status after it. */
async function postPersonMessage({ prisma, userId, sessionId: rawSessionId, token, type, body, now = Date.now() }) {
	const sessionId = sessionIdField(rawSessionId);
	const { session, side } = await openSideOf(prisma, { userId, sessionId, token, now });
	if (session.status !== 'answering') {
		if (session.status === 'waiting') throw new E2eeRequestError('nobody has answered yet', 409, 'E2EE_PAIRING_OUT_OF_ORDER');
		if (session.abortReason === 'access-changed') throw accessChanged();
		throw gone();
	}
	if (!MESSAGE_TYPES.includes(type)) throw new E2eeRequestError('unknown message', 400, 'E2EE_INVALID');
	const bytes = type === 'done' ? Buffer.alloc(0) : bytesField(body, type, BODY_SIZES[type]);

	// Both confirms, or both hand-overs, can race for the same number: the loser looks again.
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const messages = await prisma.e2eePairingMessage.findMany({ where: { sessionId }, orderBy: { seq: 'asc' }, select: { seq: true, side: true, type: true } });
		if (!expectedNext(messages, PERSON).includes(`${side}:${type}`)) {
			throw new E2eeRequestError(`not expecting "${type}" from this side now`, 409, 'E2EE_PAIRING_OUT_OF_ORDER');
		}
		const seq = messages.length > 0 ? messages[messages.length - 1].seq + 1 : 1;
		try {
			await prisma.e2eePairingMessage.create({ data: { sessionId, seq, side, type, body: bytes } });
		} catch (error) {
			if (error?.code === 'P2002' && attempt === 0) continue;
			throw error;
		}
		// The holder's done is the last word (expectedNext): only then is it over.
		if (type === 'done' && side === 'holder') {
			await endSession(prisma, sessionId, 'done');
			return { seq, status: 'done' };
		}
		return { seq, status: 'answering' };
	}
	throw new E2eeRequestError('busy, try again', 409, 'E2EE_PAIRING_BUSY');
}

/**
 * The other side's messages after `after`, and where the check stands. Once someone has answered, the
 * joiner also learns what to bind into the check (who answered), which its commitment needs.
 */
async function readPersonMessages({ prisma, userId, sessionId: rawSessionId, token, after, now = Date.now() }) {
	const sessionId = sessionIdField(rawSessionId);
	const { session, side } = await openSideOf(prisma, { userId, sessionId, token, now });
	const afterSeq = Number.isSafeInteger(Number(after)) && Number(after) > 0 ? Number(after) : 0;
	const open = OPEN_STATUSES.includes(session.status);
	const messages = open ? await readMessagesAfter(prisma, sessionId, afterSeq) : [];
	const answered = session.holderUserId ? { session: descriptor(session) } : {};
	const ended = session.status === 'aborted' ? { abortReason: session.abortReason || 'cancelled' } : {};
	return { status: session.status, side, expiresAt: session.expiresAt.toISOString(), messages, ...answered, ...ended };
}

/**
 * Ends a check for both sides, from either side with its token. "mismatch" says a picture didn't match
 * or the exchange didn't check out; anything else is "cancelled".
 */
async function endPersonCheck({ prisma, userId, sessionId: rawSessionId, token, reason, now = Date.now() }) {
	const sessionId = sessionIdField(rawSessionId);
	const { session } = await openSideOf(prisma, { userId, sessionId, token, now });
	if (!OPEN_STATUSES.includes(session.status)) return { status: session.status, ...(session.abortReason ? { abortReason: session.abortReason } : {}) };
	const abortReason = reason === 'mismatch' ? 'mismatch' : 'cancelled';
	await endSession(prisma, sessionId, 'aborted', abortReason);
	return { status: 'aborted', abortReason };
}

/**
 * Someone taken out of a workspace, or no longer allowed to let people in: their open checks there
 * end for both sides, with 'access-changed'. Joiner and holder alike when taken out; only as holder
 * when demoted. Runs inside the removal's own transaction when given one.
 */
async function endChecksOf(db, { userId, workspaceId, asHolderOnly = false }) {
	const sessions = await db.e2eePairingSession.findMany({
		where: {
			purpose: PERSON,
			workspaceId,
			status: { in: OPEN_STATUSES },
			...(asHolderOnly ? { holderUserId: userId } : { OR: [{ userId }, { holderUserId: userId }] }),
		},
		select: { id: true },
	});
	if (sessions.length === 0) return 0;
	const ids = sessions.map((session) => session.id);
	await db.e2eePairingMessage.deleteMany({ where: { sessionId: { in: ids } } });
	await db.e2eePairingSession.updateMany({ where: { id: { in: ids } }, data: { status: 'aborted', abortReason: 'access-changed' } });
	return ids.length;
}

module.exports = {
	answerPersonCheck,
	endChecksOf,
	endPersonCheck,
	openPersonCheck,
	postPersonMessage,
	readPersonMessages,
};
