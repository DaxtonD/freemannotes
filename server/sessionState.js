'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Can this sign-in cookie still be used?
//
// The cookie is a signed note saying who you are, and for years that was the whole session: the
// server never looked anything up, so nothing could end one early. Reset your password because you
// think somebody has your account, and their copy of the cookie carried on working. Turn an account
// off in the database, and every device already signed in carried on too.
//
// Now each account has a cut-off. A cookie made before it is refused everywhere: every request, and
// every socket, at connect and the moment the cut-off moves. The cookie already records when it was
// made (the JWT's `iat`), so the cookies people have today keep working and nothing about issuing one
// changes.
//
// Looked up once per account and remembered. Everything this app does to an account forgets the
// answer at once; CHECK_AGAIN_MS is only for somebody editing the database by hand, and that's the
// direction it fails in: such an edit takes up to that long to bite. Same as the membership cache.
// ─────────────────────────────────────────────────────────────────────────────

const { getSessionFromRequest } = require('./auth');

const CHECK_AGAIN_MS = 30_000;
const MAX_REMEMBERED = 5_000;

/** The codes the app turns into "you were signed out because…" (src/core/authRefusal.ts). */
const REASONS = new Set(['SIGNED_OUT_PASSWORD_RESET', 'SIGNED_OUT_PASSWORD_CHANGED', 'SIGNED_OUT_ADMIN_RESET', 'SIGNED_OUT_ELSEWHERE']);

const remembered = new Map();
const listeners = new Set();

async function readState(prisma, userId) {
	const hit = remembered.get(userId);
	if (hit && Date.now() - hit.checkedAt < CHECK_AGAIN_MS) return hit.state;
	const user = await prisma.user.findUnique({
		where: { id: userId },
		select: { disabled: true, sessionsValidAfter: true, sessionsEndedReason: true, role: true },
	});
	// Browsers signed out one at a time (a removed device, decision 49a). Few per account.
	const signedOutBrowsers = new Map();
	if (user && prisma.browserSignOut) {
		const rows = await prisma.browserSignOut.findMany({ where: { userId }, select: { knownDeviceId: true, signedOutAt: true } });
		for (const row of rows) signedOutBrowsers.set(row.knownDeviceId, Math.floor(row.signedOutAt.getTime() / 1000));
	}
	const state = user
		? {
			disabled: Boolean(user.disabled),
			role: String(user.role || 'USER'),
			validAfterSec: user.sessionsValidAfter ? Math.floor(user.sessionsValidAfter.getTime() / 1000) : 0,
			reason: REASONS.has(user.sessionsEndedReason) ? user.sessionsEndedReason : 'SIGNED_OUT_ELSEWHERE',
			signedOutBrowsers,
		}
		: null;
	remembered.delete(userId);
	remembered.set(userId, { checkedAt: Date.now(), state });
	if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value);
	return state;
}

/**
 * Null when this session may carry on. Otherwise why not, as a code: `ACCOUNT_GONE`,
 * `ACCOUNT_DISABLED`, or one of REASONS.
 * @param {{ userId: string, issuedAt?: number, knownDeviceId?: string }} session from getSessionFromRequest
 */
async function whySessionEnded(prisma, session) {
	const state = await readState(prisma, session.userId);
	if (!state) return 'ACCOUNT_GONE';
	if (state.disabled) return 'ACCOUNT_DISABLED';
	if (state.validAfterSec && (Number(session.issuedAt) || 0) < state.validAfterSec) return state.reason;
	// This browser was signed out on its own: sign-ins made there before then are over, later ones aren't.
	const browserCutOff = session.knownDeviceId ? state.signedOutBrowsers?.get(session.knownDeviceId) : undefined;
	if (browserCutOff && (Number(session.issuedAt) || 0) < browserCutOff) return 'SIGNED_OUT_DEVICE_REMOVED';
	return null;
}

/**
 * The fields that end every cookie made before now, to put in the account's update (so it happens
 * in the same transaction as, say, the new password). Call sessionsEnded once it's committed.
 *
 * The cookie records whole seconds, so the cut-off is the start of this one. A cookie handed out right
 * after still works, which is what keeps you signed in on the device that pressed "Sign out other
 * devices". It also means a cookie made in this very second elsewhere survives, which would take
 * somebody signing in at the same second as the reset.
 */
function endSessionsData(reason) {
	if (!REASONS.has(reason)) throw new Error(`Not a reason to end sessions: ${reason}`);
	return { sessionsValidAfter: new Date(Math.floor(Date.now() / 1000) * 1000), sessionsEndedReason: reason };
}

/** After endSessionsData is committed: forget the old answer and close what's open. */
function sessionsEnded(userId, reason) {
	forgetSessionState(userId);
	for (const listener of listeners) {
		try {
			listener(userId, reason);
		} catch (err) {
			console.warn('[session] listener failed:', err?.message || err);
		}
	}
}

async function endSessions(prisma, userId, reason) {
	await prisma.user.update({ where: { id: userId }, data: endSessionsData(reason) });
	sessionsEnded(userId, reason);
}

/** For anything else that changes an account's standing: deleted, turned off or back on. */
function forgetSessionState(userId) {
	remembered.delete(String(userId));
}

/**
 * The request's session if it may still be used. `endedBecause` is set when there was a cookie but
 * it's no good any more, so /api/auth/me can say why.
 */
async function readLiveSession(prisma, req) {
	const session = getSessionFromRequest(req);
	if (!session) return { session: null, endedBecause: null };
	const endedBecause = await whySessionEnded(prisma, session);
	if (endedBecause) return { session: null, endedBecause };
	// The role in the cookie is whatever it was when the cookie was made, and re-signing it (switching
	// workspace) carries it along. The account's own role is the one that counts, so an admin who's
	// been made a user stops being one at once.
	const state = await readState(prisma, session.userId);
	return { session: { ...session, role: state?.role || session.role }, endedBecause: null };
}

/** Told (userId, reason) whenever an account's sessions end. server.js closes its sockets. */
function onSessionsEnded(listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

module.exports = { endSessions, endSessionsData, forgetSessionState, onSessionsEnded, readLiveSession, sessionsEnded, whySessionEnded };
