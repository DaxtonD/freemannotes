'use strict';

// The fingerprint lock's server side (server/appLockRouter.js). The lock itself is checked on the
// device; what the server must get right is who may change what: only your own setting and passkeys,
// never on with no passkey to unlock with, and a password check that can't be hammered.
//
// Run individually:  node --test tests/app-lock-router.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { createAppLockRouter } = require('../server/appLockRouter');

const PASSWORD = 'correct horse battery staple';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);

function makeWorld() {
	const users = new Map();
	const preferences = new Map();
	const passkeys = [];
	// Sealed copies of the encryption keys, one per passkey that has one (e2ee_passkey_wrap).
	const wraps = [];
	const matches = (row, where) => Object.entries(where).every(([key, value]) => row[key] === value);
	const prisma = {
		user: { findUnique: async ({ where }) => users.get(where.id) ?? null },
		userPreference: {
			findUnique: async ({ where }) => preferences.get(where.userId) ?? null,
			upsert: async ({ where, create, update }) => {
				const row = preferences.get(where.userId);
				const next = row ? { ...row, ...update } : { appLockEnabled: false, appLockAfter: 'open', ...create };
				preferences.set(where.userId, next);
				return next;
			},
		},
		e2eePasskeyWrap: {
			count: async ({ where }) => wraps.filter((row) => matches(row, where)).length,
		},
		userPasskey: {
			findMany: async ({ where }) => passkeys.filter((row) => matches(row, where)),
			findFirst: async ({ where }) => passkeys.find((row) => matches(row, where)) ?? null,
			findUnique: async ({ where }) => passkeys.find((row) => row.userId === where.userId_credentialId.userId && row.credentialId === where.userId_credentialId.credentialId) ?? null,
			count: async ({ where }) => passkeys.filter((row) => matches(row, where)).length,
			upsert: async ({ where, create, update }) => {
				const key = where.userId_credentialId;
				const row = passkeys.find((r) => r.userId === key.userId && r.credentialId === key.credentialId);
				if (row) return Object.assign(row, update);
				const created = { id: randomUUID(), createdAt: new Date(), ...create };
				passkeys.push(created);
				return created;
			},
			deleteMany: async ({ where }) => {
				const before = passkeys.length;
				for (let i = passkeys.length - 1; i >= 0; i--) if (matches(passkeys[i], where)) passkeys.splice(i, 1);
				return { count: before - passkeys.length };
			},
		},
	};
	const person = (extra = {}) => {
		const id = randomUUID();
		users.set(id, { id, passwordHash: PASSWORD_HASH, disabled: false, ...extra });
		return id;
	};
	return { prisma, passkeys, wraps, preferences, person, handle: createAppLockRouter({ prisma }) };
}

function request(handle, { method = 'GET', url, body, userId, origin = 'http://localhost' }) {
	return new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin }, auth: userId ? { userId } : null });
		const headers = {};
		const res = {
			headersSent: false,
			setHeader(name, value) {
				headers[name.toLowerCase()] = value;
			},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(data) {
				resolve({ status: this.statusCode, headers, body: data ? JSON.parse(String(data)) : null });
			},
		};
		if (!handle(req, res)) reject(new Error(`not ours: ${method} ${url}`));
	});
}

const CREDENTIAL = 'AQIDBAUGBwgJCgsMDQ4PEBESExQ';

describe('fingerprint lock: server', () => {
	it('answers only signed-in people, and only for its own paths', async () => {
		const { handle } = makeWorld();
		assert.equal((await request(handle, { url: '/api/app-lock' })).status, 401);
		const req = Readable.from([]);
		Object.assign(req, { method: 'GET', url: '/api/workspaces', headers: {} });
		assert.equal(handle(req, {}), false);
	});

	it('refuses a change made from another site', async () => {
		const { handle, person } = makeWorld();
		const userId = person();
		const answer = await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { after: '5m' }, userId, origin: 'https://evil.example' });
		assert.equal(answer.status, 403);
	});

	it('starts off, and won\'t switch on until there is a passkey to unlock with', async () => {
		const { handle, person } = makeWorld();
		const userId = person();
		assert.deepEqual((await request(handle, { url: '/api/app-lock', userId })).body, { enabled: false, after: 'open', passkeys: [] });
		const refused = await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { enabled: true }, userId });
		assert.equal(refused.status, 409);
		assert.equal(refused.body.code, 'NO_PASSKEY');

		const added = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL, transports: ['internal', 'telepathy'], prfEnabled: true, label: '  Pixel   8  ' }, userId });
		assert.equal(added.status, 201);
		assert.deepEqual(added.body.passkey.transports, ['internal']);
		assert.equal(added.body.passkey.label, 'Pixel 8');
		assert.equal(added.body.passkey.prfEnabled, true);

		const on = await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { enabled: true, after: '1h' }, userId });
		assert.equal(on.status, 200);
		assert.equal(on.body.enabled, true);
		assert.equal(on.body.after, '1h');
	});

	it('checks what it is sent', async () => {
		const { handle, person } = makeWorld();
		const userId = person();
		for (const credentialId of ['', 'short', 'has spaces in it!!!!!', 'x'.repeat(2000)]) {
			assert.equal((await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId }, userId })).status, 400, credentialId);
		}
		assert.equal((await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { after: 'forever' }, userId })).status, 400);
		assert.equal((await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { enabled: 'yes' }, userId })).status, 400);
		const long = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL, label: 'x'.repeat(500) }, userId });
		assert.equal(long.body.passkey.label.length, 80);
	});

	it('counts the same passkey once, and stops at twenty', async () => {
		const { handle, person, passkeys } = makeWorld();
		const userId = person();
		await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL, label: 'Phone' }, userId });
		await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL, label: 'Phone again' }, userId });
		assert.equal(passkeys.length, 1);
		assert.equal(passkeys[0].label, 'Phone again');
		for (let i = 1; i < 20; i++) await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: `${CREDENTIAL}${i}x` }, userId });
		const over = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: `${CREDENTIAL}over` }, userId });
		assert.equal(over.status, 409);
		assert.equal(over.body.code, 'TOO_MANY_PASSKEYS');
	});

	it('removes only your own passkeys, and the lock goes off with the last one', async () => {
		const { handle, person } = makeWorld();
		const alice = person();
		const mallory = person();
		const added = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL }, userId: alice });
		await request(handle, { method: 'PATCH', url: '/api/app-lock', body: { enabled: true }, userId: alice });
		const id = added.body.passkey.id;

		assert.equal((await request(handle, { method: 'DELETE', url: `/api/app-lock/passkeys/${id}`, userId: mallory })).status, 404);
		assert.equal((await request(handle, { url: '/api/app-lock', userId: alice })).body.passkeys.length, 1);
		assert.equal((await request(handle, { method: 'DELETE', url: '/api/app-lock/passkeys/%E0%A4%A', userId: alice })).status, 404);

		const removed = await request(handle, { method: 'DELETE', url: `/api/app-lock/passkeys/${id}`, userId: alice });
		assert.equal(removed.status, 200);
		assert.deepEqual(removed.body, { enabled: false, after: 'open', passkeys: [] });
	});

	it('removing a passkey that holds a copy of the encryption keys needs the password (decision 55)', async () => {
		const { handle, person, wraps } = makeWorld();
		const alice = person();
		const added = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL }, userId: alice });
		const id = added.body.passkey.id;
		wraps.push({ userId: alice, credentialId: CREDENTIAL });
		const remove = (body) => request(handle, { method: 'DELETE', url: `/api/app-lock/passkeys/${id}`, userId: alice, body });

		// A signed-in session alone (what a stolen cookie is) can't strip the keys copy.
		const noPassword = await remove(undefined);
		assert.equal(noPassword.status, 403);
		assert.equal(noPassword.body.code, 'PASSWORD_NEEDED');
		assert.equal((await remove({ password: 'wrong' })).body.code, 'PASSWORD_WRONG');
		assert.equal((await request(handle, { url: '/api/app-lock', userId: alice })).body.passkeys.length, 1, 'still there');

		const removed = await remove({ password: PASSWORD });
		assert.equal(removed.status, 200);
		assert.deepEqual(removed.body.passkeys, []);
	});

	it('a passkey with no keys copy is removed as before, with no body at all (older apps send none)', async () => {
		const { handle, person, wraps } = makeWorld();
		const alice = person();
		const added = await request(handle, { method: 'POST', url: '/api/app-lock/passkeys', body: { credentialId: CREDENTIAL }, userId: alice });
		// Someone else's copy for the same credential id doesn't count.
		wraps.push({ userId: person(), credentialId: CREDENTIAL });
		const removed = await request(handle, { method: 'DELETE', url: `/api/app-lock/passkeys/${added.body.passkey.id}`, userId: alice });
		assert.equal(removed.status, 200);
	});

	it('checks the password, refuses a switched-off account, and slows down after ten wrong tries', async () => {
		const { handle, person } = makeWorld();
		const userId = person();
		const check = (password, who = userId) => request(handle, { method: 'POST', url: '/api/app-lock/check-password', body: { password }, userId: who });
		assert.equal((await check(PASSWORD)).status, 200);
		assert.equal((await check('wrong')).body.code, 'PASSWORD_WRONG');
		assert.equal((await check(PASSWORD, person({ disabled: true }))).body.code, 'ACCOUNT_DISABLED');
		for (let i = 0; i < 8; i++) await check('wrong');
		const limited = await check(PASSWORD);
		assert.equal(limited.status, 429);
		assert.ok(Number(limited.headers['retry-after']) > 0);
	});
});
