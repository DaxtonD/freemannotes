'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Browsers that have signed in to an account before.
//
// Wrong passwords are limited per account (loginGuard.js), and on its own that would let any stranger
// who knows your email address lock you out by guessing badly on purpose. So a browser that has got
// in once carries a cookie saying so, and its guesses are counted by themselves: whatever a stranger
// does, you can still sign in on a device you've used.
//
// It isn't a way in. All it's worth is a separate count for one account, which is why it stays when
// you sign out, and why a stolen one gets somebody ten more guesses and nothing else.
//
// The key it's signed with is made from AUTH_JWT_SECRET but isn't the same, and it isn't a JWT. A
// token signed the way sessions are would BE a session to anybody who pasted it into that cookie.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');
const { COOKIE_NAME, appendSetCookie, deriveKey, isSecureRequest, parseCookieHeader } = require('./auth');

const MAX_AGE_SEC = 400 * 24 * 60 * 60; // The longest a browser keeps one. /api/auth/me replaces it.

// One per account, so two people sharing a tablet don't keep replacing each other's.
function cookieNameFor(userId) {
	return `${COOKIE_NAME}_known_${crypto.createHash('sha256').update(String(userId)).digest('hex').slice(0, 16)}`;
}

function sign(userId, deviceId) {
	return crypto.createHmac('sha256', deriveKey('known-device')).update(`${userId} ${deviceId}`).digest('base64url');
}

/** @returns {string | null} an id for this browser, if it has signed in to this account before */
function readKnownDevice(req, userId) {
	try {
		const value = parseCookieHeader(String(req.headers.cookie || ''))[cookieNameFor(userId)];
		const [deviceId, signature, ...rest] = String(value || '').split('.');
		if (!deviceId || !signature || rest.length > 0) return null;
		const expected = Buffer.from(sign(userId, deviceId));
		const given = Buffer.from(signature);
		return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? deviceId : null;
	} catch {
		return null;
	}
}

/** Call once somebody has shown the account is theirs. Does nothing if this browser is known already. */
/** Gives this browser its id for the account if it has none yet. Returns the id either way. */
function rememberDevice(req, res, userId) {
	const known = readKnownDevice(req, userId);
	if (known) return known;
	const deviceId = crypto.randomBytes(16).toString('base64url');
	const attrs = [
		`${cookieNameFor(userId)}=${deviceId}.${sign(userId, deviceId)}`,
		`Max-Age=${MAX_AGE_SEC}`,
		'Path=/api/auth',
		'HttpOnly',
		'SameSite=Lax',
	];
	if (isSecureRequest(req)) attrs.push('Secure');
	appendSetCookie(res, attrs.join('; '));
	return deviceId;
}

module.exports = { readKnownDevice, rememberDevice };
