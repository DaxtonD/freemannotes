'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Is this one of the passwords everybody tries first?
//
// Length and "add a number" rules let through `password1`, `Summer2024!` and `12345678`, which are
// the first things anybody guesses. So we look past the decoration: case, digits and symbols on
// either end, and letters swapped for lookalikes (`p@ssw0rd`).
//
// The list is SecLists' 10,000 most common (MIT, github.com/danielmiessler/SecLists), made by
// scripts/build-common-passwords.cjs. It's stored as short hashes because the real thing is a page
// and a half of swearing. A hash that short matches a good password by accident about once in
// twenty thousand, and all that costs somebody is picking another.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const HASH_LENGTH = 5;
const SHORTEST_WORD = 4;

const hashOf = (text) => crypto.createHash('sha256').update(text).digest('base64url').slice(0, HASH_LENGTH);

const LOOKALIKES = { '@': 'a', 4: 'a', 3: 'e', 0: 'o', 5: 's', $: 's', 7: 't' };
const readLookalikes = (text, one) => text.replace(/[@4305$71]/g, (char) => (char === '1' ? one : LOOKALIKES[char]));

/** What somebody might have started from to end up with this. */
function wordsBehind(password) {
	const text = String(password).toLowerCase();
	const noEnding = text.replace(/[^\p{L}]{1,64}$/u, '');
	const bare = noEnding.replace(/^[^\p{L}]{1,64}/u, '');
	return new Set([text, noEnding, bare, ...['i', 'l'].flatMap((one) => [readLookalikes(text, one), readLookalikes(noEnding, one)])]
		.filter((word) => word.length >= SHORTEST_WORD));
}

/** `12345678`, `aaaaaaa1`, `abcd4321`: long, but only because of what comes after what. */
function isMostlyRuns(password) {
	const codes = [...String(password).toLowerCase()].map((char) => char.codePointAt(0));
	let counted = 0;
	for (let i = 0; i < codes.length; ) {
		const step = codes[i + 1] - codes[i];
		let end = i + 1;
		if (Math.abs(step) <= 1) while (end < codes.length && codes[end] - codes[end - 1] === step) end += 1;
		// Three in a row happens in ordinary words ("first"). Four doesn't.
		if (end - i < 4) end = i + 1;
		counted += 1;
		i = end;
	}
	return counted < 6;
}

let common = null;
function loadCommon() {
	common ??= new Set(fs.readFileSync(path.join(__dirname, 'commonPasswords.txt'), 'utf8').split(/\s+/).filter(Boolean));
	return common;
}

function isCommonPassword(password) {
	if (isMostlyRuns(password)) return true;
	return [...wordsBehind(password)].some((word) => loadCommon().has(hashOf(word)));
}

/** Is it their name or email address with a bit added? Those are guessed before anything else. */
function isAboutThem(password, { email = '', name = '' } = {}) {
	const mailbox = String(email).toLowerCase().split('@')[0];
	const full = String(name).toLowerCase();
	const theirs = [String(email).toLowerCase(), mailbox, full, full.replace(/\s+/g, ''), ...full.split(/\s+/), ...mailbox.split(/[^\p{L}]+/u), 'freemannotes', 'freeman notes'];
	const words = wordsBehind(password);
	return theirs.some((word) => word.length >= SHORTEST_WORD && words.has(word));
}

module.exports = { hashOf, isAboutThem, isCommonPassword, wordsBehind };
