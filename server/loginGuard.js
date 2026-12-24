'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// How many times you can get a password wrong.
//
// Three counts, and only wrong passwords stay on any of them:
//
//   - Per ACCOUNT, wherever the guesses come from. This is the one that stops somebody guessing a
//     password, because it's the only one they can't get round with more addresses or a made-up
//     header. The day's limit is there because ten every quarter of an hour is still a thousand a
//     day, and people use bad passwords.
//   - Per BROWSER, for one that has signed in to the account before. It isn't held up by what anybody
//     else is doing to the account (knownDevice.js).
//   - Per ADDRESS, for everybody else. This one is about somebody trying one password on many
//     accounts, and about the work: checking a password is slow on purpose.
//
// An account that doesn't exist is counted like one that does. If only real ones got "too many wrong
// passwords", that would be a way to find out which are real.
//
// The attempt is counted BEFORE the password is checked, and given back if it was right. Counting
// afterwards would let a thousand guesses sent at the same moment all go through.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');
const { readKnownDevice } = require('./knownDevice');
const { createRateLimiter } = require('./rateLimit');

const MINUTE = 60 * 1000;
const PER_ACCOUNT = [{ windowMs: 15 * MINUTE, max: 10 }, { windowMs: 24 * 60 * MINUTE, max: 50 }];
const PER_ADDRESS = { windowMs: 15 * MINUTE, max: 30 };

function createLoginGuard({ now = Date.now } = {}) {
	const addresses = createRateLimiter({ ...PER_ADDRESS, now });
	const accounts = PER_ACCOUNT.map((limit) => createRateLimiter({ ...limit, now }));
	// Apart from the real ones, so a flood of made-up addresses can't push a real account's count out.
	const nobodies = PER_ACCOUNT.map((limit) => createRateLimiter({ ...limit, now }));

	/**
	 * Somebody wants to try a password.
	 *
	 * @param {{ userId?: string | null, email: string }} who `userId` when the account exists
	 * @returns {{ ok: true, succeeded: () => void } | { ok: false, because: 'account' | 'browser' | 'address', retryAfterMs: number }}
	 */
	function begin(req, { userId = null, email }) {
		const deviceId = userId ? readKnownDevice(req, userId) : null;
		const accountKey = userId ? `${userId} ${deviceId || ''}` : crypto.createHash('sha256').update(email).digest('hex');
		const steps = (userId ? accounts : nobodies).map((limiter) => [deviceId ? 'browser' : 'account', () => limiter.take(accountKey)]);
		if (!deviceId) steps.unshift(['address', () => addresses.takeRequest(req)]);

		const taken = [];
		const giveBack = () => taken.forEach((attempt) => attempt.undo());
		for (const [because, take] of steps) {
			const attempt = take();
			if (!attempt.ok) {
				giveBack();
				return { ok: false, because, retryAfterMs: attempt.retryAfterMs };
			}
			taken.push(attempt);
		}
		return { ok: true, succeeded: giveBack };
	}

	/** They have a new password, so the wrong guesses at the old one are over with. */
	function forgetAccount(userId) {
		for (const limiter of accounts) limiter.forget((key) => key.startsWith(`${userId} `));
	}

	return { begin, forgetAccount };
}

module.exports = { createLoginGuard, loginGuard: createLoginGuard() };
