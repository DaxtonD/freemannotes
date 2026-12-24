'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The secret every sign-in cookie is signed with.
//
// Whoever knows it can make a cookie for any account, admin included, so it has to be long, random
// and private. It used to be whatever AUTH_JWT_SECRET said, and the Compose file filled in
// `change-me-before-beta` when nobody set it: a secret printed in a public repository. The server
// warned and started anyway.
//
// Now a usable AUTH_JWT_SECRET still wins, so nothing changes for anyone who set one. Otherwise
// (unset, one of the placeholders from our own examples, or too short to be safe) the server makes
// its own the first time it starts and keeps it in the database, so it's the same after a restart
// and for every copy of the app sharing that database. Anyone who can read the database can
// already read everything in it, so it's no worse kept there.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('node:crypto');

const SETTING_KEY = 'auth_signing_secret';

// 32 characters: `openssl rand -hex 16`, the least we'd suggest. Anything shorter could be guessed
// offline from a single cookie.
const SHORTEST_SECRET = 32;

// Every placeholder our own files have handed out. Case doesn't matter; neither do spaces around it.
const PLACEHOLDERS = [
	/^change-me/i,
	/^replace-?(with|this)/i,
	/^any-random-string/i,
	/^local-testing-secret$/i,
];

/** Why this AUTH_JWT_SECRET won't do, or null when it's fine. */
function whySecretWontDo(value) {
	const secret = String(value || '').trim();
	if (!secret) return 'not set';
	if (PLACEHOLDERS.some((pattern) => pattern.test(secret))) return 'one of the example placeholders, which anyone can look up';
	if (secret.length < SHORTEST_SECRET) return `shorter than ${SHORTEST_SECRET} characters`;
	return null;
}

const makeSecret = () => crypto.randomBytes(32).toString('hex');

/**
 * Settles the signing secret before the server takes requests, and says which one it used.
 * @param {import('@prisma/client').PrismaClient | null} prisma
 * @param {{ env?: string, log?: (message: string) => void }} [options]
 * @returns {Promise<{ secret: string, source: 'environment' | 'database' | 'made-now' | 'memory' }>}
 */
async function settleSigningSecret(prisma, { env = process.env.AUTH_JWT_SECRET, log = (message) => console.warn(message) } = {}) {
	const problem = whySecretWontDo(env);
	if (!problem) return { secret: String(env).trim(), source: 'environment' };

	const told = String(env || '').trim()
		? `[auth] AUTH_JWT_SECRET is ${problem}, so it isn't used.`
		: '[auth] AUTH_JWT_SECRET is not set.';

	if (!prisma) {
		// Nowhere to keep one, so everybody is signed out each time the server restarts.
		log(`${told} With no database to keep one in, a new secret is made at every start, which signs everybody out each time.`);
		return { secret: makeSecret(), source: 'memory' };
	}

	try {
		const saved = await prisma.serverSetting.findUnique({ where: { key: SETTING_KEY } });
		if (saved && whySecretWontDo(saved.value) === null) {
			log(`${told} Using the one this server made for itself and keeps in the database.`);
			return { secret: saved.value, source: 'database' };
		}

		// Two copies starting at once may both get here. Whichever writes first wins, and the other
		// reads that back instead of keeping its own.
		try {
			await prisma.serverSetting.create({ data: { key: SETTING_KEY, value: makeSecret() } });
		} catch (err) {
			if (err?.code !== 'P2002') throw err;
		}
		const kept = await prisma.serverSetting.findUnique({ where: { key: SETTING_KEY } });
		log(`${told} Made a new one and kept it in the database. Everybody signed in before will need to sign in again, this once.`);
		return { secret: kept.value, source: 'made-now' };
	} catch (err) {
		// Never fall back to the unusable one: a fresh secret only lasts until the next restart, but
		// it isn't public.
		log(`${told} Couldn't read or save one in the database (${err?.message || err}), so this start uses a new one that lasts until the next restart.`);
		return { secret: makeSecret(), source: 'memory' };
	}
}

module.exports = { SHORTEST_SECRET, settleSigningSecret, whySecretWontDo };
