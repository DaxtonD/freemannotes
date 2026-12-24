'use strict';

// The secret sign-in cookies are signed with is never a placeholder. A usable AUTH_JWT_SECRET wins;
// otherwise the server makes one on first start and keeps it in the database, so it's the same after
// a restart. If the database can't be used, it makes one that lasts until the next restart, and
// still never falls back to the public placeholder.

const test = require('node:test');
const assert = require('node:assert/strict');
const { settleSigningSecret, whySecretWontDo } = require('../server/signingSecret');

/** Just enough of Prisma's serverSetting table, shared between "restarts". */
function database() {
	const rows = new Map();
	return {
		rows,
		serverSetting: {
			findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
			create: async ({ data }) => {
				if (rows.has(data.key)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
				rows.set(data.key, data.value);
				return data;
			},
		},
	};
}
const quiet = { log: () => undefined };
const GOOD = 'f3b0c4d2e9a14c7b8d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c';

test('a usable AUTH_JWT_SECRET is used as it is, and nothing is written', async () => {
	const db = database();
	assert.deepEqual(await settleSigningSecret(db, { ...quiet, env: GOOD }), { secret: GOOD, source: 'environment' });
	assert.equal(db.rows.size, 0);
});

test('every placeholder our own files handed out is refused, and so is a short one', () => {
	for (const placeholder of [
		'change-me-before-beta', 'change-me-in-production', 'replace-with-a-long-random-secret',
		'replace-this-with-something-long-and-random', 'any-random-string-for-local-dev', 'local-testing-secret',
		'  CHANGE-ME-BEFORE-BETA  ', 'short', '',
	]) {
		assert.notEqual(whySecretWontDo(placeholder), null, placeholder);
	}
	assert.equal(whySecretWontDo(GOOD), null);
});

test('without a usable one, the server makes its own once and keeps using it after a restart', async () => {
	const db = database();
	const messages = [];
	const first = await settleSigningSecret(db, { env: 'change-me-before-beta', log: (message) => messages.push(message) });
	assert.equal(first.source, 'made-now');
	assert.equal(first.secret.length, 64);
	assert.notEqual(first.secret, 'change-me-before-beta');
	assert.match(messages[0], /placeholder/);
	assert.match(messages[0], /sign in again/);

	const afterRestart = await settleSigningSecret(db, { ...quiet, env: '' });
	assert.deepEqual(afterRestart, { secret: first.secret, source: 'database' });
});

test('two copies starting at once end up with the same secret', async () => {
	const db = database();
	const [a, b] = await Promise.all([settleSigningSecret(db, { ...quiet, env: '' }), settleSigningSecret(db, { ...quiet, env: '' })]);
	assert.equal(a.secret, b.secret);
});

test('with no database, or one that fails, it still never signs with the placeholder', async () => {
	const none = await settleSigningSecret(null, { ...quiet, env: 'change-me-before-beta' });
	assert.equal(none.source, 'memory');
	assert.notEqual(none.secret, 'change-me-before-beta');

	const broken = { serverSetting: { findUnique: async () => { throw new Error('relation "server_setting" does not exist'); } } };
	const messages = [];
	const fallback = await settleSigningSecret(broken, { env: 'change-me-before-beta', log: (message) => messages.push(message) });
	assert.equal(fallback.source, 'memory');
	assert.notEqual(fallback.secret, 'change-me-before-beta');
	assert.match(messages[0], /until the next restart/);
});
