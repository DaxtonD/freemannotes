'use strict';

// A new password that's one of the first ones guessed is refused, decorations and all, and so is
// one made from the person's own name. Passwords that only look long because they're runs
// (12345678) count as common too.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { isAboutThem, isCommonPassword } = require('../server/commonPasswords');
const { validatePassword } = require('../server/passwordPolicy');

test('common passwords are refused, with or without decoration', () => {
	for (const password of [
		'password1', 'Password123!', 'P@ssw0rd!!', 'Summer2024!', 'qwertyuiop1', 'iloveyou2', 'Monkey99',
		'letmein!!1', 'admin12345', '@dmin1234', 'welcome1', 'zxcvbnm1', '!!football99',
	]) {
		assert.equal(isCommonPassword(password), true, password);
	}
});

test('runs and repeats are refused however long they are', () => {
	for (const password of ['12345678', '1234567890a', '987654321', 'aaaaaaa1', 'abcd1234', 'abcdefgh', '11112222']) {
		assert.equal(isCommonPassword(password), true, password);
	}
});

test('ordinary good passwords and passphrases get through', () => {
	for (const password of [
		'correct horse battery', 'tractor-lamp-42-river', 'Xk7#pq9Lm2', 'my dog eats socks 9', '9mV2tLq8',
		'firstlight-canoe', 'Hydro-Vault-1974-blue', 'ñandú volador 7', 'a brand new one 1',
	]) {
		assert.equal(isCommonPassword(password), false, password);
		assert.equal(validatePassword(password), null, password);
	}
});

test('their own name, email or the app name is refused, but a word that merely contains it is not', () => {
	const who = { email: 'sam.rivers@example.com', name: 'Sam Rivers' };
	for (const password of ['rivers1987', 'SamRivers!', 'sam.rivers1', 'R1vers2024', 'freemannotes1']) {
		assert.equal(isAboutThem(password, who), true, password);
	}
	assert.equal(isAboutThem('riverside99x', who), false);
	assert.equal(isAboutThem('rivers1987', {}), false, 'nothing to compare against');
});

test('validatePassword says which rule, as something ready to send', () => {
	assert.equal(validatePassword('short1!').code, 'PASSWORD_TOO_SHORT');
	assert.equal(validatePassword('password1').code, 'PASSWORD_TOO_COMMON');
	assert.equal(validatePassword('Rivers-2024', { name: 'Sam Rivers' }).code, 'PASSWORD_IS_YOUR_NAME');
	const refusal = validatePassword('P@ssw0rd!!');
	assert.match(refusal.error, /three or four words/);
	assert.deepEqual(Object.keys(refusal).sort(), ['code', 'error']);
});

test('the demo script still makes passwords that pass', () => {
	for (let n = 1000; n <= 9999; n += 397) assert.equal(validatePassword(`Campfire-${n}`), null);
});

test('the list is hashes, not the words themselves', () => {
	const text = fs.readFileSync(path.join(__dirname, '..', 'server', 'commonPasswords.txt'), 'utf8');
	assert.doesNotMatch(text, /password|qwerty|dragon/i);
	assert.ok(text.split(/\s+/).filter(Boolean).length > 10000);
});
