'use strict';

const { isAboutThem, isCommonPassword } = require('./commonPasswords');

// Keep password scoring centralized so registration, admin-created users,
// and admin resets all enforce the same baseline.
function getPasswordStrength(password) {
	const value = String(password || '');
	let score = 0;
	if (value.length >= 8) score += 1;
	if (value.length >= 12) score += 1;
	if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
	if (/\d/.test(value)) score += 1;
	if (/[^A-Za-z0-9]/.test(value)) score += 1;
	return Math.min(score, 4);
}

const TRY_INSTEAD = 'Try three or four words that have nothing to do with each other.';

/**
 * Why this new password won't do, as `{ error, code }` ready to send, or null when it's fine.
 * Only for setting a password: one that's already set keeps working, however common it is.
 * `who` is the account's email and name, when the caller knows them.
 */
function validatePassword(password, who = {}) {
	const value = String(password || '');
	// Require a minimum length plus at least one additional strength signal.
	// This stays simple enough for the client meter to mirror exactly.
	if (value.length < 8) {
		return { error: 'Password must be at least 8 characters', code: 'PASSWORD_TOO_SHORT' };
	}
	if (getPasswordStrength(value) < 2) {
		return { error: 'Password is too weak', code: 'PASSWORD_TOO_WEAK' };
	}
	if (isAboutThem(value, who)) {
		return { error: `Passwords made from your name or email address are among the first ones guessed. ${TRY_INSTEAD}`, code: 'PASSWORD_IS_YOUR_NAME' };
	}
	if (isCommonPassword(value)) {
		return { error: `That password is one of the first ones people try when guessing, even with numbers or symbols added. ${TRY_INSTEAD}`, code: 'PASSWORD_TOO_COMMON' };
	}
	return null;
}

module.exports = {
	getPasswordStrength,
	validatePassword,
};