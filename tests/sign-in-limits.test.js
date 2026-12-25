'use strict';

// Set before anything reads them. Four rounds of hashing, so a test can afford to guess.
process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.AUTH_BCRYPT_ROUNDS = '4';
process.env.APP_URL = 'https://notes.test';
require('ts-node/register/transpile-only');

const { beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const bcrypt = require('bcryptjs');
const { makeWorld, table } = require('./helpers/shareWorld');

// Guessing a password. Somebody trying to has as many addresses as they like and can write any
// header; the person whose account it is still has to be able to sign in.

const mail = { sent: [], works: true };
const mailer = require.resolve('../server/mailer');
require.cache[mailer] = { id: mailer, filename: mailer, loaded: true, exports: {
	isSmtpConfigured: () => mail.works,
	sendNotificationEmail: async (message) => { mail.sent.push(message); if (mail.hang) await new Promise(() => {}); },
} };

/** The reset email goes out after the answer (so a real account answers no slower), so wait for it. */
const emailsSent = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); return mail.sent; };

const { COOKIE_NAME, deriveKey } = require('../server/auth');
const { isValidEmail } = require('../server/emailAddress');
const { createLoginGuard } = require('../server/loginGuard');

const PASSWORD = 'correct horse battery';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const MINUTE = 60 * 1000;

mock.method(console, 'warn', () => undefined);

/** A fresh copy of the router and its limits, with Alice and Bob's accounts. */
function setUp() {
	for (const file of ['authRouter', 'loginGuard']) delete require.cache[require.resolve(`../server/${file}`)];
	const { createApiAuthRouter } = require('../server/authRouter');
	const world = makeWorld();
	for (const user of world.users) Object.assign(user, { passwordHash: HASH, role: 'USER', createdAt: new Date() });
	world.prisma.userDevicePreference = table([]);
	world.prisma.passwordResetToken = table([]);
	const router = createApiAuthRouter({ prisma: world.prisma });

	/** Somebody's browser: it keeps its cookies. Every request from it can claim any address. */
	const browser = (peer = '203.0.115.7') => {
		const jar = new Map();
		const send = (method, path, body, headers = {}) => new Promise((resolve) => {
			const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body ?? {}))]);
			Object.assign(req, {
				method,
				url: `/api/auth/${path}`,
				socket: { remoteAddress: peer },
				headers: { host: 'notes.test', origin: 'http://notes.test', cookie: [...jar].map((pair) => pair.join('=')).join('; '), ...headers },
			});
			const out = {};
			const res = {
				headersSent: false,
				getHeader: (name) => out[name],
				setHeader: (name, value) => { out[name] = value; },
				writeHead(status) { this.statusCode = status; this.headersSent = true; },
				end(text) {
					for (const cookie of [].concat(out['Set-Cookie'] ?? [])) {
						const [pair, ...attrs] = cookie.split('; ');
						const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
						if (attrs.includes('Max-Age=0')) jar.delete(name);
						else jar.set(name, value);
					}
					resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null, retryAfter: out['Retry-After'] });
				},
			};
			assert.equal(router(req, res), true, `${method} ${path} was not handled`);
		});
		const signIn = (email, password, headers) => send('POST', 'login', { email, password }, headers);
		return { jar, send, signIn };
	};
	return { ...world, browser };
}

const guess = (from, email, times, headers = () => ({})) => {
	return Array.from({ length: times }).reduce(async (all, _, i) => [...await all, await from.signIn(email, `guess ${i}`, headers(i))], Promise.resolve([]));
};
const codes = (answers) => answers.map(({ status, body }) => body.code ?? status);
const times = (count, value) => Array(count).fill(value);

let app;
beforeEach(() => {
	app = setUp();
	mail.sent.length = 0;
	mail.works = true;
});

describe('guessing a password', () => {
	it('is stopped after ten, however the address is dressed up', async () => {
		const stranger = app.browser('172.18.0.4');
		const answers = await guess(stranger, app.alice.email, 12, (i) => ({ 'x-forwarded-for': `9.9.9.${i}`, 'cf-connecting-ip': `8.8.8.${i}` }));
		assert.deepEqual(codes(answers), [...times(10, 401), 'WRONG_PASSWORDS', 'WRONG_PASSWORDS']);
		// Even the right one, or they'd know they had it.
		assert.equal((await stranger.signIn(app.alice.email, PASSWORD, { 'x-forwarded-for': '7.7.7.7' })).status, 429);
	});

	it('is stopped when every guess comes from somewhere else', async () => {
		const answers = [];
		for (let i = 0; i < 12; i += 1) answers.push(await app.browser(`198.18.${i}.1`).signIn(app.alice.email, `guess ${i}`));
		assert.deepEqual(codes(answers).slice(9), [401, 'WRONG_PASSWORDS', 'WRONG_PASSWORDS']);
	});

	it('is stopped when they all arrive at once', async () => {
		const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => app.browser(`8.8.${i}.1`).signIn(app.alice.email, `guess ${i}`)));
		assert.equal(answers.filter(({ status }) => status === 401).length, 10);
	});

	it('is stopped when it\'s one password on many accounts', async () => {
		const stranger = app.browser();
		const answers = [];
		for (let i = 0; i < 32; i += 1) answers.push(await stranger.signIn(`person${i}@example.com`, 'password1'));
		assert.deepEqual(codes(answers), [...times(30, 401), 'TOO_MANY_ATTEMPTS', 'TOO_MANY_ATTEMPTS']);
	});

	it('doesn\'t show which accounts exist', async () => {
		const real = await guess(app.browser('8.8.1.1'), app.alice.email, 12);
		const madeUp = await guess(app.browser('8.8.2.1'), 'nobody@example.com', 12);
		assert.deepEqual(codes(madeUp), codes(real));
		assert.deepEqual(madeUp[0].body, real[0].body);
	});

	it('a disabled account answers like a wrong password, even with the right one', async () => {
		app.users[0].disabled = true;
		assert.deepEqual(await app.browser().signIn(app.alice.email, PASSWORD), await app.browser().signIn('nobody@example.com', PASSWORD));
	});

	it('says how long to wait', async () => {
		const [last] = (await guess(app.browser(), app.alice.email, 11)).slice(-1);
		assert.ok(last.body.retryAfterSeconds > 14 * 60 && last.body.retryAfterSeconds <= 15 * 60, String(last.body.retryAfterSeconds));
		assert.equal(last.retryAfter, String(last.body.retryAfterSeconds));
	});
});

describe('the person whose account it is', () => {
	it('can still sign in on a device they\'ve used, whatever anybody else is doing', async () => {
		const laptop = app.browser();
		assert.equal((await laptop.signIn(app.alice.email, PASSWORD)).status, 200);
		assert.equal((await laptop.send('POST', 'logout')).status, 204);
		await guess(app.browser('8.8.1.1'), app.alice.email, 12);
		// From the very address the guesses came from, too: a stranger on the same wifi.
		const home = app.browser();
		await guess(home, app.bob.email, 30);
		assert.equal((await laptop.signIn(app.alice.email, PASSWORD)).status, 200);
		// A device they haven't used has to wait.
		assert.equal((await app.browser('8.8.3.1').signIn(app.alice.email, PASSWORD)).body.code, 'WRONG_PASSWORDS');
	});

	it('gets that on a device that was signed in before any of this existed', async () => {
		const laptop = app.browser();
		await laptop.signIn(app.alice.email, PASSWORD);
		for (const name of [...laptop.jar.keys()]) if (name !== COOKIE_NAME) laptop.jar.delete(name);
		assert.equal((await laptop.send('GET', 'me')).body.authenticated, true);
		await laptop.send('POST', 'logout');
		await guess(app.browser('8.8.1.1'), app.alice.email, 12);
		assert.equal((await laptop.signIn(app.alice.email, PASSWORD)).status, 200);
	});

	it('is stopped on their own device as well, which says it was them', async () => {
		const laptop = app.browser();
		await laptop.signIn(app.alice.email, PASSWORD);
		assert.deepEqual(codes(await guess(laptop, app.alice.email, 11)).slice(-2), [401, 'WRONG_PASSWORDS_HERE']);
	});

	it('is never held up by signing in too often', async () => {
		const office = '203.0.115.7';
		for (let i = 0; i < 40; i += 1) assert.equal((await app.browser(office).signIn(app.alice.email, PASSWORD)).status, 200);
	});

	it('can reset the password and get straight in, with the guessing still going on', async () => {
		await guess(app.browser('8.8.1.1'), app.alice.email, 12);
		const phone = app.browser('8.8.3.1');
		assert.equal((await phone.send('POST', 'forgot-password', { email: app.alice.email })).status, 200);
		const token = decodeURIComponent((await emailsSent())[0].text.match(/resetPassword=(\S+)/)[1]);
		assert.equal((await phone.send('POST', 'reset-password', { token, password: 'a brand new one 1' })).status, 200);
		await guess(app.browser('8.8.4.1'), app.alice.email, 12);
		assert.equal((await phone.signIn(app.alice.email, 'a brand new one 1')).status, 200);
	});
});

describe('the cookie that says a device has been used', () => {
	const knownCookie = (from) => [...from.jar].find(([name]) => name !== COOKIE_NAME);

	it('is no use for another account, or changed', async () => {
		const bobs = app.browser();
		await bobs.signIn(app.bob.email, PASSWORD);
		await guess(app.browser('8.8.1.1'), app.alice.email, 12);
		const [, value] = knownCookie(bobs);
		const alices = app.browser('8.8.2.1');
		await alices.signIn(app.bob.email, PASSWORD);
		const nameFor = (user) => `${COOKIE_NAME}_known_${crypto.createHash('sha256').update(user.id).digest('hex').slice(0, 16)}`;
		assert.equal(knownCookie(bobs)[0], nameFor(app.bob));
		for (const attempt of [value, `${value}x`, 'x.y', '', '%', '.', `${value}.z`]) {
			alices.jar.set(nameFor(app.alice), attempt);
			assert.equal((await alices.signIn(app.alice.email, PASSWORD)).status, 429, attempt);
		}
	});

	it('is not a session', async () => {
		const laptop = app.browser();
		await laptop.signIn(app.alice.email, PASSWORD);
		const thief = app.browser();
		thief.jar.set(COOKIE_NAME, knownCookie(laptop)[1]);
		assert.equal((await thief.send('GET', 'me')).body.authenticated, false);
		// Nor signed with anything that signs one.
		assert.notDeepEqual(deriveKey('known-device'), deriveKey('something else'));
		assert.notEqual(deriveKey('known-device').toString(), process.env.AUTH_JWT_SECRET);
	});

	it('is not handed out for a wrong password', async () => {
		const stranger = app.browser();
		await stranger.signIn(app.alice.email, 'nope');
		assert.equal(stranger.jar.size, 0);
	});
});

describe('reset emails', () => {
	it('answers before the email goes out, so a real account is no slower than a made-up one', async () => {
		mail.hang = true;
		try {
			const answer = await Promise.race([
				app.browser().send('POST', 'forgot-password', { email: app.alice.email }),
				new Promise((resolve) => setTimeout(() => resolve('still waiting on the email'), 2000)),
			]);
			assert.equal(answer.status, 200);
			assert.equal((await emailsSent()).length, 1, 'and the email still goes');
		} finally {
			mail.hang = false;
		}
	});

	it('stop after five to one address, the same for one that has no account', async () => {
		for (const email of [app.alice.email, 'nobody@example.com']) {
			const answers = [];
			for (let i = 0; i < 6; i += 1) answers.push(await app.browser(`8.8.${i}.1`).send('POST', 'forgot-password', { email }));
			assert.deepEqual(codes(answers), [...times(5, 200), 'RESET_EMAILS_SENT']);
		}
		assert.equal((await emailsSent()).length, 5);
	});

	it('the newest link still works once they\'ve stopped', async () => {
		for (let i = 0; i < 6; i += 1) await app.browser().send('POST', 'forgot-password', { email: app.alice.email });
		const token = decodeURIComponent((await emailsSent()).at(-1).text.match(/resetPassword=(\S+)/)[1]);
		assert.equal((await app.browser().send('POST', 'reset-password', { token, password: 'a brand new one 1' })).status, 200);
	});

	it('a server that can\'t send any says so, to everybody', async () => {
		mail.works = false;
		for (const email of [app.alice.email, 'nobody@example.com', 'not an address']) {
			const { status, body } = await app.browser().send('POST', 'forgot-password', { email });
			assert.deepEqual([status, body.code], [503, 'EMAIL_NOT_SET_UP']);
		}
	});
});

describe('something enormous', () => {
	it('an email address is refused before it can take any time', async () => {
		const started = process.hrtime.bigint();
		assert.equal(isValidEmail(`a@${'.'.repeat(1_000_000)}@`), false);
		assert.ok(Number(process.hrtime.bigint() - started) < 200e6);
		assert.equal(isValidEmail(`${'a'.repeat(242)}@example.com`), true);
		assert.equal(isValidEmail(`${'a'.repeat(243)}@example.com`), false);
	});

	it('a request is refused without being kept', async () => {
		const { status } = await app.browser().send('POST', 'login', JSON.stringify({ email: app.alice.email, password: 'x'.repeat(5_000_000) }));
		assert.equal(status, 400);
	});
});

describe('the counts over time', () => {
	it('ten in a quarter of an hour, fifty in a day', () => {
		let t = 0;
		const guard = createLoginGuard({ now: () => t });
		const request = (i) => ({ headers: {}, socket: { remoteAddress: `8.8.${i % 250}.1` } });
		let tried = 0;
		for (; t < 23 * 60 * MINUTE; t += MINUTE) for (let i = 0; i < 5; i += 1) if (guard.begin(request(t / MINUTE), { userId: 'alice', email: 'a@b.c' }).ok) tried += 1;
		assert.equal(tried, 50);
		t = 24 * 60 * MINUTE + 1;
		assert.equal(guard.begin(request(1), { userId: 'alice', email: 'a@b.c' }).ok, true);
		assert.equal(guard.begin(request(1), { userId: 'bob', email: 'b@b.c' }).ok, true);
	});

	it('a new password starts them again, for that account only', () => {
		const guard = createLoginGuard();
		const tryOne = (userId) => guard.begin({ headers: {}, socket: { remoteAddress: `8.8.${Math.floor(Math.random() * 250)}.1` } }, { userId, email: 'a@b.c' }).ok;
		for (const userId of ['alice', 'bob']) for (let i = 0; i < 11; i += 1) tryOne(userId);
		guard.forgetAccount('alice');
		assert.equal(tryOne('alice'), true);
		assert.equal(tryOne('bob'), false);
	});
});

describe('what the sign-in screen says', () => {
	const { describeAuthRefusal } = require('../src/core/authRefusal.ts');
	const messages = Object.fromEntries(['en', 'es'].map((code) => [code, require(`../src/locales/${code}.json`)]));
	const say = (body, locale = 'en') => describeAuthRefusal(body, (key) => key.split('.').reduce((at, part) => at[part], messages[locale]), locale);

	it('says when to try again, in both languages', () => {
		assert.match(say({ code: 'WRONG_PASSWORDS', retryAfterSeconds: 700 }), /Try again in 12 minutes, or reset your password/);
		assert.match(say({ code: 'WRONG_PASSWORDS', retryAfterSeconds: 20 * 3600 }), /Try again in 20 hours/);
		assert.match(say({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 5 }), /Try again in 1 minute\./);
		assert.match(say({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: 700 }, 'es'), /intentarlo dentro de 12 minutos\./);
	});

	it('has words for every code the server sends, and leaves other errors alone', () => {
		for (const code of ['WRONG_PASSWORDS', 'WRONG_PASSWORDS_HERE', 'TOO_MANY_ATTEMPTS', 'RESET_EMAILS_SENT', 'EMAIL_NOT_SET_UP']) {
			for (const locale of ['en', 'es']) assert.doesNotMatch(say({ code, retryAfterSeconds: 60 }, locale), /\{|undefined/);
		}
		for (const body of [null, {}, { error: 'Invalid credentials' }, { code: 'constructor' }]) assert.equal(say(body), null);
	});
});
