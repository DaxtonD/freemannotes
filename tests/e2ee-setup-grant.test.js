'use strict';

// The first encrypted workspace takes the account password (encrypted-workspaces-plan.md decision 63,
// server review #5). Whoever stores an account's first identity owns its encryption from then on, and
// a stolen sign-in cookie used to be enough. Now the device trades the password for a short pass
// (server/e2eeSetupGrant.js), and the server stores no first identity without one.
//
// Run individually:  node --test tests/e2ee-setup-grant.test.js

process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || 'only-for-tests-0123456789abcdef0123456789';
require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomBytes, randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const identityKeys = require('../src/core/crypto/identityKeys.ts');
const deviceKeys = require('../src/core/crypto/deviceKeys.ts');
const e2ee = require('../server/e2eeKeys');
const grants = require('../server/e2eeSetupGrant');
const { createE2eeRouter } = require('../server/e2eeRouter');
const { createRateLimiter } = require('../server/rateLimit');
const { makeDb } = require('./helpers/e2eeDb');

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const PASSWORD = 'correct horse battery';
const HASH = bcrypt.hashSync(PASSWORD, 4);

async function makePerson() {
	const userId = randomUUID();
	const identity = await identityKeys.generateIdentityKey();
	const device = await deviceKeys.generateDeviceKeys();
	const signature = await identityKeys.signDeviceKeys(identity, userId, device.encoded);
	return { userId, identity, device, signature };
}

function setupPayload(person, grant) {
	return {
		setup: {
			identityPublicKey: b64(person.identity.publicKey),
			identityWrapped: b64(randomBytes(80)),
			recoveryKit: b64(randomBytes(96)),
			devicePublicKeys: b64(person.device.encoded),
			deviceSignature: b64(person.signature),
			appDeviceId: 'phone-1',
			...(grant === undefined ? {} : { grant }),
		},
		workspaceKey: { forDevice: b64(randomBytes(1248)), forRecovery: b64(randomBytes(80)) },
	};
}

/** The key tables, plus the user rows the pass is checked against. */
function dbWith(users) {
	const db = makeDb();
	const rows = new Map(users.map((user) => [user.id, { disabled: false, ...user }]));
	db.users = rows;
	db.user = { findUnique: async ({ where }) => rows.get(where.id) ?? null };
	return db;
}

async function rejectsWith(promise, code) {
	await assert.rejects(promise, (error) => error.code === code);
}

describe('the pass', () => {
	const user = randomUUID();
	const now = Date.UTC(2026, 11, 28, 12);

	it('is good for its account, its password, and half an hour', () => {
		const { grant, expiresAt } = grants.mintSetupGrant({ userId: user, passwordHash: HASH, now });
		assert.equal(Date.parse(expiresAt), now + 30 * 60 * 1000);
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: HASH, now }), true);
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: HASH, now: now + 30 * 60 * 1000 }), true, 'to the last moment');
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: HASH, now: now + 30 * 60 * 1000 + 1 }), false, 'not after');
	});

	it('is worthless for another account, after a new password, or altered in any way', () => {
		const { grant } = grants.mintSetupGrant({ userId: user, passwordHash: HASH, now });
		assert.equal(grants.checkSetupGrant({ grant, userId: randomUUID(), passwordHash: HASH, now }), false, 'another account');
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: bcrypt.hashSync('new password!', 4), now }), false, 'a new password');
		const [expires, mac] = grant.split('.');
		assert.equal(grants.checkSetupGrant({ grant: `${Number(expires) + 60_000}.${mac}`, userId: user, passwordHash: HASH, now }), false, 'a longer life');
		const flipped = `${expires}.${mac[0] === 'A' ? 'B' : 'A'}${mac.slice(1)}`;
		assert.equal(grants.checkSetupGrant({ grant: flipped, userId: user, passwordHash: HASH, now }), false, 'a changed signature');
		for (const junk of ['', 'x', `${expires}.`, `.${mac}`, `${expires}.${mac}.extra`, null, undefined, 42, {}]) {
			assert.equal(grants.checkSetupGrant({ grant: junk, userId: user, passwordHash: HASH, now }), false, String(junk));
		}
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: '', now }), false, 'an account with no password');
	});

	it('is never one from further ahead than this server makes them', () => {
		const { grant } = grants.mintSetupGrant({ userId: user, passwordHash: HASH, now: now + 2 * 60 * 60 * 1000 });
		assert.equal(grants.checkSetupGrant({ grant, userId: user, passwordHash: HASH, now }), false);
	});

	it('is checked against the account as it is now: a switched-off one gets nothing', async () => {
		const { grant } = grants.mintSetupGrant({ userId: user, passwordHash: HASH });
		const db = dbWith([{ id: user, passwordHash: HASH }]);
		assert.equal(await grants.isSetupGrantValid(db, { userId: user, grant }), true);
		db.users.get(user).disabled = true;
		assert.equal(await grants.isSetupGrantValid(db, { userId: user, grant }), false);
		assert.equal(await grants.isSetupGrantValid(db, { userId: randomUUID(), grant }), false);
		assert.equal(await grants.isSetupGrantValid(db, { userId: user, grant: '' }), false);
	});
});

describe('getting the pass', () => {
	const limiter = () => createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });

	it('takes the right password, and only for an account with no identity yet (said after the password)', async () => {
		const person = await makePerson();
		const db = dbWith([{ id: person.userId, passwordHash: HASH }]);
		const tries = limiter();
		assert.equal((await grants.issueSetupGrant(db, { userId: person.userId, password: 'wrong', limiter: tries })).body.code, 'PASSWORD_WRONG');
		const ok = await grants.issueSetupGrant(db, { userId: person.userId, password: PASSWORD, limiter: tries });
		assert.equal(ok.status, 200);
		assert.equal(grants.checkSetupGrant({ grant: ok.body.grant, userId: person.userId, passwordHash: HASH }), true);

		await e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId: randomUUID(), payload: e2ee.parseCreatePayload(setupPayload(person, ok.body.grant)), mayCreateIdentity: () => grants.isSetupGrantValid(db, { userId: person.userId, grant: ok.body.grant }) });
		assert.equal((await grants.issueSetupGrant(db, { userId: person.userId, password: PASSWORD, limiter: tries })).body.code, 'E2EE_IDENTITY_EXISTS');
		assert.equal((await grants.issueSetupGrant(db, { userId: person.userId, password: 'wrong', limiter: tries })).body.code, 'PASSWORD_WRONG', 'not E2EE_IDENTITY_EXISTS');
	});

	it('five tries in a quarter of an hour, then a wait', async () => {
		const id = randomUUID();
		const db = dbWith([{ id, passwordHash: HASH }]);
		const tries = limiter();
		for (let i = 0; i < 5; i += 1) assert.equal((await grants.issueSetupGrant(db, { userId: id, password: 'guess', limiter: tries })).status, 403);
		const sixth = await grants.issueSetupGrant(db, { userId: id, password: PASSWORD, limiter: tries });
		assert.equal(sixth.status, 429);
		assert.equal(sixth.body.code, 'TOO_MANY_REQUESTS');
		assert.ok(Number(sixth.headers['Retry-After']) > 0);
	});

	it('nothing for a switched-off account, or a password that isn\'t text', async () => {
		const id = randomUUID();
		const db = dbWith([{ id, passwordHash: HASH, disabled: true }]);
		assert.equal((await grants.issueSetupGrant(db, { userId: id, password: PASSWORD, limiter: limiter() })).body.code, 'ACCOUNT_DISABLED');
		const other = randomUUID();
		const db2 = dbWith([{ id: other, passwordHash: HASH }]);
		for (const password of [undefined, null, '', 42, [PASSWORD]]) {
			assert.equal((await grants.issueSetupGrant(db2, { userId: other, password, limiter: limiter() })).body.code, 'PASSWORD_WRONG');
		}
	});

	it('POST /api/e2ee/setup-grant: signed in, from our own pages, and capped', async () => {
		const person = await makePerson();
		const db = dbWith([{ id: person.userId, passwordHash: HASH }]);
		const router = createE2eeRouter({ prisma: db });
		const post = (body, { userId = person.userId, method = 'POST', origin = 'http://notes.test' } = {}) => new Promise((resolve) => {
			const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
			Object.assign(req, { method, url: '/api/e2ee/setup-grant', headers: { host: 'notes.test', origin }, auth: userId ? { userId } : null });
			const res = {
				headersSent: false,
				extra: {},
				setHeader(name, value) { this.extra[name] = value; },
				writeHead(status, headers) { this.status = status; this.headers = headers; },
				end(text) { this.headersSent = true; resolve({ status: this.status, headers: { ...this.headers, ...this.extra }, body: text ? JSON.parse(text) : null }); },
			};
			assert.equal(router(req, res), true);
		});
		const ok = await post({ password: PASSWORD });
		assert.equal(ok.status, 200);
		assert.equal(ok.headers['Cache-Control'], 'no-store');
		assert.ok(grants.checkSetupGrant({ grant: ok.body.grant, userId: person.userId, passwordHash: HASH }));
		assert.equal((await post({ password: 'nope' })).status, 403);
		assert.equal((await post({ password: PASSWORD }, { userId: null })).status, 401);
		assert.equal((await post({ password: PASSWORD }, { method: 'GET' })).status, 405);
		assert.equal((await post({ password: 'x'.repeat(5000) })).status, 400, 'over the cap reads as no body');
	});
});

describe('storing a first identity', () => {
	it('is refused without a pass, whoever calls it, and nothing is kept', async () => {
		const person = await makePerson();
		const db = dbWith([{ id: person.userId, passwordHash: HASH }]);
		const payload = e2ee.parseCreatePayload(setupPayload(person));
		await rejectsWith(e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId: randomUUID(), payload }), 'E2EE_PASSWORD_NEEDED');
		await rejectsWith(e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId: randomUUID(), payload, mayCreateIdentity: async () => false }), 'E2EE_PASSWORD_NEEDED');
		assert.equal(await db.e2eeIdentity.findUnique({ where: { userId: person.userId } }), null);
		assert.equal(db.e2eeWorkspaceKey.rows.size, 0);
		assert.equal(db.e2eeDevice.rows.size, 0);
	});

	it('with a live pass, goes through; a replay of the same setup later doesn\'t ask again', async () => {
		const person = await makePerson();
		const db = dbWith([{ id: person.userId, passwordHash: HASH }]);
		const { grant } = grants.mintSetupGrant({ userId: person.userId, passwordHash: HASH });
		const workspaceId = randomUUID();
		const raw = setupPayload(person, grant);
		await e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId, payload: e2ee.parseCreatePayload(raw), mayCreateIdentity: () => grants.isSetupGrantValid(db, { userId: person.userId, grant }) });
		assert.ok(await db.e2eeIdentity.findUnique({ where: { userId: person.userId } }));
		let asked = false;
		await e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId, payload: e2ee.parseCreatePayload(raw), mayCreateIdentity: async () => { asked = true; return false; } });
		assert.equal(asked, false, 'an identity already there is compared, not re-checked');
	});

	it('a pass for someone else, or from before a password change, doesn\'t do', async () => {
		const person = await makePerson();
		const db = dbWith([{ id: person.userId, passwordHash: HASH }]);
		const theirs = grants.mintSetupGrant({ userId: randomUUID(), passwordHash: HASH }).grant;
		const old = grants.mintSetupGrant({ userId: person.userId, passwordHash: HASH }).grant;
		db.users.get(person.userId).passwordHash = bcrypt.hashSync('changed it', 4);
		for (const grant of [theirs, old]) {
			await rejectsWith(e2ee.writeWorkspaceKeys(db, { userId: person.userId, workspaceId: randomUUID(), payload: e2ee.parseCreatePayload(setupPayload(person, grant)), mayCreateIdentity: () => grants.isSetupGrantValid(db, { userId: person.userId, grant }) }), 'E2EE_PASSWORD_NEEDED');
		}
	});

	it('the pass travels in the setup, capped, and only there', async () => {
		const person = await makePerson();
		const parsed = e2ee.parseCreatePayload(setupPayload(person, `1${'2'.repeat(500)}`));
		assert.equal(parsed.setup.grant.length, 200);
		assert.equal(e2ee.parseCreatePayload(setupPayload(person)).setup.grant, '');
		assert.equal(e2ee.parseCreatePayload(setupPayload(person, 7)).setup.grant, '');
	});

	// The workspace route is where the real check is handed in; it can't be reached without a database
	// here, so the line itself.
	it('both of the workspace route\'s creates hand in the real check', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'server', 'workspaceRouter.js'), 'utf8');
		const wired = 'mayCreateIdentity: () => isSetupGrantValid(tx, { userId: session.userId, grant: e2eePayload.setup?.grant })';
		assert.equal(source.split(wired).length - 1, 2);
		assert.equal(source.split('writeWorkspaceKeys(tx,').length - 1, 2, 'and there are no others');
	});
});
