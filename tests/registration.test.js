'use strict';

// Signing up is closed unless AUTH_ALLOW_REGISTER=true, except for the very first account, so a new
// install works with nothing set and a server on the internet isn't a race to become its admin.

process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.AUTH_BCRYPT_ROUNDS = '4';
process.env.APP_URL = 'https://notes.test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { makeWorld, table } = require('./helpers/shareWorld');

// Past the sign-up check, the fake database can't make the account; that part isn't what's tested here.
test.mock.method(console, 'error', () => undefined);

const mailer = require.resolve('../server/mailer');
require.cache[mailer] = { id: mailer, filename: mailer, loaded: true, exports: { isSmtpConfigured: () => false, sendNotificationEmail: async () => undefined } };

function routerWith(setting, world) {
	if (setting === undefined) delete process.env.AUTH_ALLOW_REGISTER;
	else process.env.AUTH_ALLOW_REGISTER = setting;
	delete require.cache[require.resolve('../server/authRouter')];
	const { createApiAuthRouter } = require('../server/authRouter');
	world.prisma.userDevicePreference = table([]);
	world.prisma.passwordResetToken = table([]);
	world.prisma.userRegistrationInviteToken = table([]);
	return createApiAuthRouter({ prisma: world.prisma });
}

const register = (router, body) => new Promise((resolve) => {
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	Object.assign(req, { method: 'POST', url: '/api/auth/register', socket: { remoteAddress: '203.0.115.9' }, headers: { host: 'notes.test', origin: 'http://notes.test' } });
	const out = {};
	const res = {
		headersSent: false,
		getHeader: (name) => out[name],
		setHeader: (name, value) => { out[name] = value; },
		writeHead(status) { this.statusCode = status; this.headersSent = true; },
		end(text) { resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null }); },
	};
	router(req, res);
});

const sam = { email: 'sam@example.com', name: 'Sam Rivers', password: 'tractor-lamp-42-river' };

test('with accounts already there, a stranger is told sign-up is closed and what to do', async () => {
	const world = makeWorld();
	for (const setting of [undefined, '', 'false', 'nope']) {
		const answer = await register(routerWith(setting, world), sam);
		assert.equal(answer.status, 403, `AUTH_ALLOW_REGISTER=${setting}`);
		assert.equal(answer.body.code, 'REGISTRATION_CLOSED');
		assert.match(answer.body.error, /invitation/);
	}
});

test('AUTH_ALLOW_REGISTER=true opens it to anyone', async () => {
	const world = makeWorld();
	const answer = await register(routerWith('true', world), sam);
	assert.notEqual(answer.status, 403);
	assert.notEqual(answer.body?.code, 'REGISTRATION_CLOSED');
});

test('the very first account can always be made, with nothing set', async () => {
	const world = makeWorld();
	world.users.splice(0, world.users.length);
	const answer = await register(routerWith(undefined, world), sam);
	assert.notEqual(answer.status, 403);
	assert.notEqual(answer.body?.code, 'REGISTRATION_CLOSED');
});
