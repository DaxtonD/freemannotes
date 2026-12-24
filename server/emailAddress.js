'use strict';

// The longest an address can be and still get mail (RFC 5321).
const MAX_LENGTH = 254;

/**
 * Does this look like an email address?
 *
 * The length is checked first, and that matters more than it looks. The pattern has to try every dot
 * as the one before the ending, so a long run of dots takes the square of its length: 80,000 of them
 * held up the whole server for three seconds, and signing in doesn't need an account.
 */
function isValidEmail(email) {
	const text = String(email || '');
	return text.length <= MAX_LENGTH && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
}

module.exports = { isValidEmail };
