'use strict';

// Checking two devices before the keys change hands: the server's part, which is only passing
// messages (encrypted-workspaces-plan.md, decisions 46-47; the check itself is
// src/core/crypto/ceremony.ts, on the devices).
//
// One of the person's devices asks (the joiner); another of theirs that holds the keys answers (the
// holder). The server stores the check's messages in order and hands each side the other's. It can't
// use any of them: what it could do is swap keys in the middle, and that's what the pictures and the
// confirmation on both devices catch. So the checks here keep the session honest rather than secret:
//
//   - Both sides are the same account, so the session cookie can't tell them apart. Each side gets a
//     random token when it asks or answers (only its SHA-256 is stored) and shows it with every
//     message, so a third device, or a stolen session, can't take either side.
//   - The first of the person's devices to answer is the holder; another gets 409.
//   - Messages must come in the check's order, from the right side, at the right size.
//   - A session lasts 10 minutes, is single use, and its messages are deleted when it ends.
//   - Answering doesn't prove the device holds its keys (device keys can't sign). It doesn't need
//     to: nothing secret moves until both people have compared the pictures, and a device without
//     the keys has nothing to send. The worst a stolen session can do is spoil a request, which it
//     could do anyway by ending it.

const crypto = require('node:crypto');
const { canonicalUuid } = require('./canonicalUuid');
const { E2eeRequestError, bytesField, keyIdField } = require('./e2eeKeys');

/** Long enough to fetch the other device from another room; short enough that a forgotten one doesn't linger. */
const SESSION_LIFETIME_MS = 10 * 60 * 1000;
/** Each request buzzes the person's other devices; a fourth ends the oldest. */
const MAX_OPEN_SESSIONS = 3;
const LABEL_MAX_CHARS = 120;
const APP_DEVICE_ID_MAX_CHARS = 200;
const TOKEN_BYTES = 32;

// Sizes from ceremony.ts: SHA-256 commitment, X25519 public key, X25519 + ML-KEM-768 public keys,
// ML-KEM-768 ciphertext, HMAC-SHA256. The hand-over is the sealed recovery master key and the
// identity public key (decision 46): well under the cap.
const BODY_SIZES = {
	commit: { exact: 32 },
	key: { exact: 32 },
	reveal: { exact: 32 + 1184 },
	encapsulation: { exact: 1088 },
	confirm: { exact: 32 },
	handover: { min: 32, max: 4096 },
};
const MESSAGE_TYPES = ['commit', 'key', 'reveal', 'encapsulation', 'confirm', 'handover', 'done'];
const OPEN_STATUSES = ['waiting', 'answering'];
// Checking a person in (server/e2eePersonCheck.js) shares this table. Every query here is for checks
// between your own devices only: a person's check belongs to the one being checked in, and without
// this their own other devices would list it as "one of your devices wants the keys", and could
// answer it.
const OWN_DEVICE = 'own-device';

function gone() {
	return new E2eeRequestError('this check has ended or expired; start again from the device that asked', 410, 'E2EE_PAIRING_GONE');
}

function notYourSide() {
	return new E2eeRequestError("that isn't your side of this check", 403, 'E2EE_PAIRING_FORBIDDEN');
}

function hashToken(token) {
	return crypto.createHash('sha256').update(token, 'utf8').digest();
}

function newToken() {
	return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

function tokenMatches(token, storedHash) {
	if (typeof token !== 'string' || !storedHash) return false;
	const stored = Buffer.from(storedHash);
	const offered = hashToken(token);
	return stored.length === offered.length && crypto.timingSafeEqual(stored, offered);
}

function sessionIdField(value) {
	const id = canonicalUuid(value);
	if (!id) throw new E2eeRequestError('invalid check id', 400, 'E2EE_INVALID');
	return id;
}

/** Plain text for the request shown on the other devices: no control characters, capped. */
function cleanText(value, maxChars) {
	return String(value ?? '')
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.trim()
		.slice(0, maxChars);
}

/** What both devices bind into the check's transcript (ceremony.ts CeremonySession). */
function descriptor(sessionId, userId) {
	return { sessionId, purpose: 'own-device', keyHolderUserId: userId, joinerUserId: userId };
}

/**
 * Which messages may come next, as `side:type`, given those so far: commit, key, reveal,
 * encapsulation, then both confirms in either order, then the hand-over, then done.
 *
 * Checking a person, both sides hand over (each its identity key and user id, decision 66), in
 * either order. Then the joiner's done (it has checked the holder's identity and recorded it), then
 * the holder's (it has let them in), which ends it: each side reads the other's hand-over before its
 * done, so ending can't delete one the other hasn't read.
 */
function expectedNext(messages, purpose = OWN_DEVICE) {
	const has = (side, type) => messages.some((message) => message.side === side && message.type === type);
	if (!has('joiner', 'commit')) return ['joiner:commit'];
	if (!has('holder', 'key')) return ['holder:key'];
	if (!has('joiner', 'reveal')) return ['joiner:reveal'];
	if (!has('holder', 'encapsulation')) return ['holder:encapsulation'];
	const confirms = [];
	if (!has('joiner', 'confirm')) confirms.push('joiner:confirm');
	if (!has('holder', 'confirm')) confirms.push('holder:confirm');
	if (confirms.length > 0) return confirms;
	const handovers = [];
	if (!has('holder', 'handover')) handovers.push('holder:handover');
	if (purpose === 'person' && !has('joiner', 'handover')) handovers.push('joiner:handover');
	if (handovers.length > 0) return handovers;
	if (!has('joiner', 'done')) return ['joiner:done'];
	if (purpose === 'person' && !has('holder', 'done')) return ['holder:done'];
	return [];
}

async function endSession(prisma, sessionId, status, abortReason = null) {
	await prisma.$transaction([
		prisma.e2eePairingMessage.deleteMany({ where: { sessionId } }),
		prisma.e2eePairingSession.update({ where: { id: sessionId }, data: status === 'aborted' ? { status, abortReason } : { status } }),
	]);
}

async function readMessagesAfter(prisma, sessionId, afterSeq) {
	const rows = await prisma.e2eePairingMessage.findMany({
		where: { sessionId, seq: { gt: afterSeq } },
		orderBy: { seq: 'asc' },
		select: { seq: true, side: true, type: true, body: true },
	});
	return rows.map((row) => ({ seq: row.seq, side: row.side, type: row.type, body: Buffer.from(row.body).toString('base64url') }));
}

/** The caller's session, live, and which side their token is. Someone else's session reads as gone. */
async function openSession(prisma, userId, sessionId, token, now) {
	const session = await prisma.e2eePairingSession.findFirst({
		where: { id: sessionId, userId, purpose: OWN_DEVICE },
		select: { id: true, status: true, abortReason: true, expiresAt: true, joinerTokenHash: true, holderTokenHash: true },
	});
	if (!session || session.expiresAt.getTime() <= now) throw gone();
	const side = tokenMatches(token, session.joinerTokenHash) ? 'joiner' : tokenMatches(token, session.holderTokenHash) ? 'holder' : null;
	if (!side) throw notYourSide();
	return { session, side };
}

/**
 * A device asks to be given the keys. It sends the check's first message (its commitment) with the
 * request, and picks the session id itself, because the commitment binds the id and so has to be
 * made after it. The id isn't a secret (the tokens are what keep a side to its device); it must be a
 * UUID nobody has used. Returns what both devices bind into the check, the token, and the expiry.
 */
async function createPairing({ prisma, userId, sessionId, appDeviceId, label, commitment, now = Date.now() }) {
	const id = sessionIdField(sessionId);
	const commit = bytesField(commitment, 'commitment', BODY_SIZES.commit);
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } });
	if (!identity) throw new E2eeRequestError('there are no encrypted workspaces to open yet', 409, 'E2EE_NO_IDENTITY');
	const devices = await prisma.e2eeDevice.count({ where: { userId, revokedAt: null } });
	if (devices === 0) throw new E2eeRequestError('none of your devices has the keys; use your recovery phrase', 409, 'E2EE_NO_DEVICE');

	// Expired requests go whenever a new one is made: the table only ever holds minutes of them.
	await prisma.e2eePairingSession.deleteMany({ where: { expiresAt: { lte: new Date(now) } } });
	const open = await prisma.e2eePairingSession.findMany({
		where: { userId, purpose: OWN_DEVICE, status: { in: OPEN_STATUSES } },
		orderBy: { createdAt: 'asc' },
		select: { id: true },
	});
	for (const session of open.slice(0, Math.max(0, open.length - (MAX_OPEN_SESSIONS - 1)))) {
		await endSession(prisma, session.id, 'aborted');
	}

	const token = newToken();
	const expiresAt = new Date(now + SESSION_LIFETIME_MS);
	try {
		await prisma.$transaction([
			prisma.e2eePairingSession.create({
				data: {
					id,
					userId,
					joinerAppDeviceId: cleanText(appDeviceId, APP_DEVICE_ID_MAX_CHARS),
					joinerLabel: cleanText(label, LABEL_MAX_CHARS),
					joinerTokenHash: hashToken(token),
					createdAt: new Date(now),
					expiresAt,
				},
			}),
			prisma.e2eePairingMessage.create({ data: { sessionId: id, seq: 1, side: 'joiner', type: 'commit', body: commit } }),
		]);
	} catch (error) {
		if (error?.code === 'P2002') throw new E2eeRequestError('that check id is taken; make a new one', 409, 'E2EE_PAIRING_EXISTS');
		throw error;
	}
	return { session: descriptor(id, userId), token, expiresAt: expiresAt.toISOString() };
}

/** Requests nobody has answered yet, newest first: what the bell shows on the person's other devices. */
async function listPairingRequests({ prisma, userId, now = Date.now() }) {
	const rows = await prisma.e2eePairingSession.findMany({
		where: { userId, purpose: OWN_DEVICE, status: 'waiting', expiresAt: { gt: new Date(now) } },
		orderBy: { createdAt: 'desc' },
		select: { id: true, joinerLabel: true, joinerAppDeviceId: true, createdAt: true, expiresAt: true },
	});
	return rows.map((row) => ({
		sessionId: row.id,
		label: row.joinerLabel,
		appDeviceId: row.joinerAppDeviceId,
		createdAt: row.createdAt.toISOString(),
		expiresAt: row.expiresAt.toISOString(),
	}));
}

/** One of the person's devices answers. The first to do so is the holder. */
async function acceptPairing({ prisma, userId, sessionId, deviceKeyId, now = Date.now() }) {
	const id = sessionIdField(sessionId);
	const keyId = keyIdField(deviceKeyId);
	const device = await prisma.e2eeDevice.findUnique({ where: { userId_keyId: { userId, keyId } }, select: { revokedAt: true } });
	if (!device || device.revokedAt) throw new E2eeRequestError('that device is not one of yours', 403, 'E2EE_NOT_YOUR_DEVICE');
	const token = newToken();
	const claimed = await prisma.e2eePairingSession.updateMany({
		where: { id, userId, purpose: OWN_DEVICE, status: 'waiting', expiresAt: { gt: new Date(now) } },
		data: { status: 'answering', holderTokenHash: hashToken(token), holderDeviceKeyId: keyId },
	});
	if (claimed.count === 0) {
		const session = await prisma.e2eePairingSession.findFirst({ where: { id, userId, purpose: OWN_DEVICE }, select: { status: true, expiresAt: true } });
		if (!session || session.expiresAt.getTime() <= now || !OPEN_STATUSES.includes(session.status)) throw gone();
		throw new E2eeRequestError('another of your devices is answering', 409, 'E2EE_PAIRING_TAKEN');
	}
	return { session: descriptor(id, userId), token, messages: await readMessagesAfter(prisma, id, 0) };
}

/** A side's next message. Returns its sequence number and the session's status after it. */
async function postPairingMessage({ prisma, userId, sessionId, token, type, body, now = Date.now() }) {
	const id = sessionIdField(sessionId);
	const { session, side } = await openSession(prisma, userId, id, token, now);
	if (session.status !== 'answering') {
		if (session.status === 'waiting') throw new E2eeRequestError('nobody has answered yet', 409, 'E2EE_PAIRING_OUT_OF_ORDER');
		throw gone();
	}
	if (!MESSAGE_TYPES.includes(type)) throw new E2eeRequestError('unknown message', 400, 'E2EE_INVALID');
	const bytes = type === 'done' ? Buffer.alloc(0) : bytesField(body, type, BODY_SIZES[type]);

	// Two messages can race for the same number (both confirms at once): the loser looks again.
	for (let attempt = 0; attempt < 2; attempt += 1) {
		const messages = await prisma.e2eePairingMessage.findMany({ where: { sessionId: id }, orderBy: { seq: 'asc' }, select: { seq: true, side: true, type: true } });
		if (!expectedNext(messages).includes(`${side}:${type}`)) {
			throw new E2eeRequestError(`not expecting "${type}" from this device now`, 409, 'E2EE_PAIRING_OUT_OF_ORDER');
		}
		const seq = messages.length > 0 ? messages[messages.length - 1].seq + 1 : 1;
		try {
			await prisma.e2eePairingMessage.create({ data: { sessionId: id, seq, side, type, body: bytes } });
		} catch (error) {
			if (error?.code === 'P2002' && attempt === 0) continue;
			throw error;
		}
		if (type === 'done') {
			await endSession(prisma, id, 'done');
			return { seq, status: 'done' };
		}
		return { seq, status: 'answering' };
	}
	throw new E2eeRequestError('busy, try again', 409, 'E2EE_PAIRING_BUSY');
}

/** The other side's messages after `after`, and where the session stands. */
async function readPairingMessages({ prisma, userId, sessionId, token, after, now = Date.now() }) {
	const id = sessionIdField(sessionId);
	const { session, side } = await openSession(prisma, userId, id, token, now);
	const afterSeq = Number.isSafeInteger(Number(after)) && Number(after) > 0 ? Number(after) : 0;
	const messages = OPEN_STATUSES.includes(session.status) ? await readMessagesAfter(prisma, id, afterSeq) : [];
	const ended = session.status === 'aborted' ? { abortReason: session.abortReason || 'cancelled' } : {};
	return { status: session.status, side, expiresAt: session.expiresAt.toISOString(), messages, ...ended };
}

/**
 * Ends a check for both sides. With a side's token, at any point. Without one, only a request nobody
 * has answered: that's "No" from one of the person's other devices.
 *
 * The reason is the ending's, so the other device can say which: "not-me" only comes from a device
 * that hasn't answered (no token), "mismatch" from either side of a running check (a picture that
 * didn't match, or an exchange that didn't check out), and anything else is "cancelled".
 */
async function endPairing({ prisma, userId, sessionId, token, reason, now = Date.now() }) {
	const id = sessionIdField(sessionId);
	const session = await prisma.e2eePairingSession.findFirst({
		where: { id, userId, purpose: OWN_DEVICE },
		select: { status: true, expiresAt: true, joinerTokenHash: true, holderTokenHash: true },
	});
	if (!session || session.expiresAt.getTime() <= now) throw gone();
	if (!OPEN_STATUSES.includes(session.status)) return { status: session.status };
	const hasToken = typeof token === 'string' && token.length > 0;
	let side = null;
	if (hasToken) {
		if (tokenMatches(token, session.joinerTokenHash)) side = 'joiner';
		else if (tokenMatches(token, session.holderTokenHash)) side = 'holder';
		else throw notYourSide();
	} else if (session.status !== 'waiting') {
		throw notYourSide();
	}
	const abortReason = !hasToken && reason === 'not-me' ? 'not-me' : side && reason === 'mismatch' ? 'mismatch' : 'cancelled';
	await endSession(prisma, id, 'aborted', abortReason);
	return { status: 'aborted', abortReason };
}

/**
 * Which of the person's devices can answer a request: those holding their keys (a device row not
 * removed), named by the app's device id, never the one asking. A request's push goes only to these,
 * so a phone that has never opened an encrypted workspace isn't told to answer something it can't.
 * A device registered before app device ids were kept has '' and is left out; it still sees the
 * request in its bell.
 */
async function answeringAppDeviceIds(prisma, userId, askingAppDeviceId = '') {
	const devices = await prisma.e2eeDevice.findMany({
		where: { userId, revokedAt: null },
		select: { appDeviceId: true },
	});
	const asking = String(askingAppDeviceId || '');
	return [...new Set(devices.map((device) => String(device.appDeviceId || '')).filter((id) => id && id !== asking))];
}

/** What the asking device called itself, for the inbox's record of how a check ended. */
async function pairingLabel(prisma, userId, sessionId) {
	const id = sessionIdField(sessionId);
	const row = await prisma.e2eePairingSession.findFirst({ where: { id, userId, purpose: OWN_DEVICE }, select: { id: true, joinerLabel: true } });
	return row ? { sessionId: row.id, label: row.joinerLabel || '' } : null;
}

module.exports = {
	MAX_OPEN_SESSIONS,
	SESSION_LIFETIME_MS,
	// For checking a person in (server/e2eePersonCheck.js), which passes messages the same way.
	shared: {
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
	},
	acceptPairing,
	answeringAppDeviceIds,
	createPairing,
	endPairing,
	expectedNext,
	listPairingRequests,
	pairingLabel,
	postPairingMessage,
	readPairingMessages,
};
