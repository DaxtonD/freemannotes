'use strict';

// A pass for setting up encrypted workspaces on an account for the first time (plan decision 63).
//
// The first encrypted workspace stores the account's identity, and whoever stores it owns the
// account's encryption from then on: anyone else, the real person included, is told their keys are on
// another device and can't set up their own. A stolen sign-in cookie used to be enough to do that
// (server review #5). So the first identity now takes the account password: the device asks for it on
// the first screen, gets this pass back, and sends the pass with the workspace it makes.
//
// The pass is a signed note, not a database row: "this account, until this time, with this
// password". Changing the password makes it worthless (the password hash is part of what's signed),
// so does the time running out, and it's only good for the account it was made for. It needs no
// single-use rule: it can only ever create a first identity, and once one exists it isn't asked for.

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { deriveKey } = require('./auth');

// Long enough to write six words down and type two of them back, which is all that happens between
// the password and Make. A human duration, not a network one; running out only means the password is
// asked for once more.
const GRANT_LIFETIME_MS = 30 * 60 * 1000;
const GRANT_PATTERN = /^(\d{13,16})\.([A-Za-z0-9_-]{43})$/;

function grantKey() {
	return deriveKey('e2ee-setup-grant');
}

/** Part of what's signed, so a new password voids every pass made before it. */
function passwordTag(passwordHash) {
	return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 32);
}

function macFor(key, userId, expires, passwordHash) {
	return crypto.createHmac('sha256', key).update(`${userId}.${expires}.${passwordTag(passwordHash)}`).digest('base64url');
}

/** @returns {{ grant: string, expiresAt: string }} */
function mintSetupGrant({ userId, passwordHash, now = Date.now(), key = grantKey() }) {
	const expires = now + GRANT_LIFETIME_MS;
	return { grant: `${expires}.${macFor(key, userId, expires, passwordHash)}`, expiresAt: new Date(expires).toISOString() };
}

/** Whether `grant` is a live pass for this account and this password. */
function checkSetupGrant({ grant, userId, passwordHash, now = Date.now(), key = grantKey() }) {
	if (typeof grant !== 'string' || !userId || !passwordHash) return false;
	const match = GRANT_PATTERN.exec(grant);
	if (!match) return false;
	const expires = Number(match[1]);
	// Never one from further ahead than this server makes them.
	if (!Number.isSafeInteger(expires) || expires < now || expires > now + GRANT_LIFETIME_MS) return false;
	const expected = Buffer.from(macFor(key, userId, expires, passwordHash));
	const given = Buffer.from(match[2]);
	return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** For writeWorkspaceKeys's mayCreateIdentity, inside the create's transaction. */
async function isSetupGrantValid(db, { userId, grant, now = Date.now() }) {
	if (typeof grant !== 'string' || !grant) return false;
	const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true, disabled: true } });
	if (!user || user.disabled) return false;
	return checkSetupGrant({ grant, userId, passwordHash: user.passwordHash, now });
}

/**
 * POST /api/e2ee/setup-grant {password}: the pass, for an account with no identity yet.
 * @returns {Promise<{ status: number, body: object, headers?: object }>}
 */
async function issueSetupGrant(prisma, { userId, password, limiter, now = Date.now() }) {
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
	// After the password, so this says nothing about the account to somebody who doesn't know it.
	const identity = await prisma.e2eeIdentity.findUnique({ where: { userId }, select: { userId: true } });
	if (identity) return { status: 409, body: { error: 'You already have encrypted workspaces set up.', code: 'E2EE_IDENTITY_EXISTS' } };
	return { status: 200, body: mintSetupGrant({ userId, passwordHash: user.passwordHash, now }) };
}

module.exports = { GRANT_LIFETIME_MS, checkSetupGrant, isSetupGrantValid, issueSetupGrant, mintSetupGrant };
