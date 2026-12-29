'use strict';

// A sign-in cookie can be ended from somewhere else now: a password reset, an admin setting a new
// password, "Sign out other devices". The cookie records the second it was made, and the account
// records a cut-off; anything older is refused, and /api/auth/me says why. Open sockets are closed
// so they come back through the same check.

process.env.AUTH_JWT_SECRET = 'only-for-tests-0123456789abcdef0123456789';
process.env.AUTH_BCRYPT_ROUNDS = '4';
process.env.APP_URL = 'https://notes.test';

const { after, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const bcrypt = require('bcryptjs');
const { makeWorld, table } = require('./helpers/shareWorld');

const mail = { sent: [] };
const mailer = require.resolve('../server/mailer');
require.cache[mailer] = { id: mailer, filename: mailer, loaded: true, exports: {
	isSmtpConfigured: () => true,
	sendNotificationEmail: async (message) => { mail.sent.push(message); },
} };

/** The reset email goes out after the answer (so a real account answers no slower), so wait for it. */
const emailsSent = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); return mail.sent; };

const sessionState = require('../server/sessionState');
const { CHECK_AGAIN_CODE, accessChanged, closeConnectionsOf, trackConnection } = require('../server/liveConnections');

const PASSWORD = 'correct horse battery';
const HASH = bcrypt.hashSync(PASSWORD, 4);

mock.method(console, 'warn', () => undefined);

// Cookies count whole seconds, so each step of a story happens a couple of seconds after the last.
const realNow = Date.now;
let offset = 0;
Date.now = () => realNow() + offset;
const later = () => { offset += 2000; };
after(() => { Date.now = realNow; });

/** The router plus, in front of it, the same session check server.js makes. */
function setUp() {
	delete require.cache[require.resolve('../server/authRouter')];
	const { createApiAuthRouter } = require('../server/authRouter');
	const world = makeWorld();
	for (const user of world.users) {
		Object.assign(user, { passwordHash: HASH, role: 'USER', createdAt: new Date(), disabled: false, sessionsValidAfter: null, sessionsEndedReason: null });
		sessionState.forgetSessionState(user.id);
	}
	world.prisma.userDevicePreference = table([]);
	world.prisma.passwordResetToken = table([]);
	world.prisma.browserSignOut = table([]);
	const router = createApiAuthRouter({ prisma: world.prisma });

	const browser = () => {
		const jar = new Map();
		const send = async (method, path, body) => {
			const req = Readable.from([Buffer.from(JSON.stringify(body ?? {}))]);
			Object.assign(req, {
				method,
				url: `/api/auth/${path}`,
				socket: { remoteAddress: '203.0.115.7' },
				headers: { host: 'notes.test', origin: 'http://notes.test', cookie: [...jar].map((pair) => pair.join('=')).join('; ') },
			});
			const live = await sessionState.readLiveSession(world.prisma, req);
			req.auth = live.session;
			req.sessionEndedBecause = live.endedBecause;
			return new Promise((resolve) => {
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
						resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null });
					},
				};
				assert.equal(router(req, res), true, `${method} ${path} was not handled`);
			});
		};
		const me = async () => (await send('GET', 'me')).body;
		const signIn = (password = PASSWORD) => send('POST', 'login', { email: world.alice.email, password });
		return { jar, send, me, signIn };
	};
	return { ...world, browser };
}

let app;
beforeEach(() => {
	offset += 2000;
	app = setUp();
	mail.sent.length = 0;
});

describe('ending sessions', () => {
	it('leaves the cookies people already have alone until something ends them', async () => {
		const phone = app.browser();
		assert.equal((await phone.signIn()).status, 200);
		later();
		assert.equal((await phone.me()).authenticated, true);
	});

	it('signs every device out when the password is reset by email, and says why', async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		later();
		await laptop.send('POST', 'forgot-password', { email: app.alice.email });
		const token = decodeURIComponent((await emailsSent())[0].text.match(/resetPassword=(\S+)/)[1]);
		assert.equal((await laptop.send('POST', 'reset-password', { token, password: 'tractor-lamp-42-river' })).status, 200);

		const answer = await phone.me();
		assert.equal(answer.authenticated, false);
		assert.equal(answer.code, 'SIGNED_OUT_PASSWORD_RESET');
		assert.equal(phone.jar.has('freemannotes_session'), false, 'the dead cookie is cleared');
		assert.equal((await laptop.me()).code, 'SIGNED_OUT_PASSWORD_RESET', 'the laptop too: the reset signs nobody in');

		later();
		assert.equal((await phone.signIn('tractor-lamp-42-river')).status, 200);
		assert.equal((await phone.me()).authenticated, true, 'signing in again works');
	});

	it('"sign out other devices" keeps this one in and signs the rest out', async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		later();
		assert.equal((await laptop.send('POST', 'sign-out-others')).status, 200);
		assert.equal((await laptop.me()).authenticated, true);
		const answer = await phone.me();
		assert.equal(answer.authenticated, false);
		assert.equal(answer.code, 'SIGNED_OUT_ELSEWHERE');
	});

	it('refuses "sign out other devices" without a live session', async () => {
		const phone = app.browser();
		assert.equal((await phone.send('POST', 'sign-out-others')).status, 401);
	});

	it('says so when the account has been turned off or deleted', async () => {
		const phone = app.browser();
		await phone.signIn();
		app.alice.disabled = true;
		sessionState.forgetSessionState(app.alice.id);
		assert.equal((await phone.me()).code, 'ACCOUNT_DISABLED');

		const laptop = app.browser();
		app.alice.disabled = false;
		sessionState.forgetSessionState(app.alice.id);
		await laptop.signIn();
		app.users.splice(app.users.indexOf(app.alice), 1);
		sessionState.forgetSessionState(app.alice.id);
		assert.equal((await laptop.me()).code, 'ACCOUNT_GONE');
	});
});

describe('the cut-off itself', () => {
	const fakePrisma = (user) => ({ user: {
		findUnique: async () => (user ? { ...user } : null),
		update: async ({ data }) => Object.assign(user, data),
	} });

	it('lets through a cookie made in the same second as the cut-off, and refuses older ones', async () => {
		const user = { disabled: false, sessionsValidAfter: null, sessionsEndedReason: null };
		const prisma = fakePrisma(user);
		const id = 'cut-off-user';
		sessionState.forgetSessionState(id);
		const heard = [];
		const stop = sessionState.onSessionsEnded((userId, reason) => heard.push([userId, reason]));
		await sessionState.endSessions(prisma, id, 'SIGNED_OUT_ELSEWHERE');
		stop();
		const now = Math.floor(Date.now() / 1000);
		assert.equal(await sessionState.whySessionEnded(prisma, { userId: id, issuedAt: now }), null);
		assert.equal(await sessionState.whySessionEnded(prisma, { userId: id, issuedAt: now - 1 }), 'SIGNED_OUT_ELSEWHERE');
		assert.equal(await sessionState.whySessionEnded(prisma, { userId: id }), 'SIGNED_OUT_ELSEWHERE', 'no issue time counts as old');
		assert.deepEqual(heard, [[id, 'SIGNED_OUT_ELSEWHERE']]);
	});

	it("won't end sessions for a reason the app can't explain", () => {
		assert.throws(() => sessionState.endSessionsData('BECAUSE'));
	});
});

describe('open sockets', () => {
	const socket = () => {
		const conn = new EventEmitter();
		conn.closedWith = null;
		conn.close = (code, reason) => { conn.closedWith = [code, reason]; conn.emit('close'); };
		return conn;
	};

	it('closes all of somebody\'s sockets so they reconnect and get checked again', () => {
		const note = socket();
		const metadata = socket();
		const someoneElse = socket();
		trackConnection(note, { userId: 'u1', kind: 'yjs', room: 'w1:n1' });
		trackConnection(metadata, { userId: 'u1', kind: 'metadata' });
		trackConnection(someoneElse, { userId: 'u2', kind: 'yjs', room: 'w1:n1' });
		assert.equal(closeConnectionsOf('u1', { reason: 'session-ended' }), 2);
		assert.deepEqual(note.closedWith, [CHECK_AGAIN_CODE, 'session-ended']);
		assert.deepEqual(metadata.closedWith, [CHECK_AGAIN_CODE, 'session-ended']);
		assert.equal(someoneElse.closedWith, null);
		assert.equal(closeConnectionsOf('u1'), 0, 'closed sockets are forgotten');
	});

	it('on an access change, closes only that workspace\'s rooms (and markup, which hangs off notes)', () => {
		const inside = socket();
		const markup = socket();
		const elsewhere = socket();
		const metadata = socket();
		trackConnection(inside, { userId: 'u3', kind: 'yjs', room: 'w1:n1' });
		trackConnection(markup, { userId: 'u3', kind: 'yjs', room: 'markup:v1' });
		trackConnection(elsewhere, { userId: 'u3', kind: 'yjs', room: 'w2:n1' });
		trackConnection(metadata, { userId: 'u3', kind: 'metadata' });
		assert.equal(accessChanged('u3', 'w1'), 2);
		assert.ok(inside.closedWith && markup.closedWith);
		assert.equal(elsewhere.closedWith, null);
		assert.equal(metadata.closedWith, null);
		assert.equal(accessChanged('u3', 'w1:'), 0, 'a workspace id that merely starts the same matches nothing');
	});
});

describe('the role a request carries', () => {
	it('is the account\'s, not whatever the cookie said when it was made', async () => {
		const { COOKIE_NAME, signSession } = require('../server/auth');
		app.alice.role = 'USER';
		sessionState.forgetSessionState(app.alice.id);
		const req = { headers: { cookie: `${COOKIE_NAME}=${signSession({ userId: app.alice.id, role: 'ADMIN' })}` } };
		assert.equal((await sessionState.readLiveSession(app.prisma, req)).session.role, 'USER', 'a demoted admin is not an admin');
		app.alice.role = 'ADMIN';
		sessionState.forgetSessionState(app.alice.id);
		assert.equal((await sessionState.readLiveSession(app.prisma, req)).session.role, 'ADMIN');
	});
});

describe('changing your password', () => {
	const NEW = 'tractor-lamp-42-river';

	it('keeps this device in, signs the others out with the reason, and emails the account', async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		later();
		const changed = await laptop.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: NEW });
		assert.equal(changed.status, 200);
		assert.equal((await laptop.me()).authenticated, true, 'the device that changed it stays in');
		const answer = await phone.me();
		assert.equal(answer.authenticated, false);
		assert.equal(answer.code, 'SIGNED_OUT_PASSWORD_CHANGED');
		const sent = await emailsSent();
		assert.equal(sent.length, 1);
		assert.match(sent[0].subject, /password was changed/);
		assert.equal(sent[0].to, app.alice.email);

		later();
		assert.equal((await phone.signIn(PASSWORD)).status, 401, 'the old password is gone');
		assert.equal((await phone.signIn(NEW)).status, 200, 'the new one works');
	});

	it('refuses a wrong current password and changes nothing', async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		later();
		const refused = await laptop.send('POST', 'change-password', { currentPassword: 'not-it-at-all', newPassword: NEW });
		assert.equal(refused.status, 403, 'not 401, which the app reads as signed out');
		assert.equal(refused.body.code, 'CURRENT_PASSWORD_WRONG');
		assert.equal((await phone.me()).authenticated, true, 'nobody was signed out');
		later();
		assert.equal((await phone.signIn(PASSWORD)).status, 200, 'the password is unchanged');
		assert.equal((await emailsSent()).length, 0);
	});

	it('refuses the same password, a weak one, and anyone not signed in', async () => {
		const laptop = app.browser();
		await laptop.signIn();
		const same = await laptop.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: PASSWORD });
		assert.equal(same.status, 400);
		assert.equal(same.body.code, 'PASSWORD_UNCHANGED');
		const weak = await laptop.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: 'short' });
		assert.equal(weak.status, 400);
		assert.equal(weak.body.code, 'PASSWORD_TOO_SHORT');
		const stranger = app.browser();
		assert.equal((await stranger.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: NEW })).status, 401);
	});

	it('counts wrong current passwords against the sign-in limit', async () => {
		const laptop = app.browser();
		await laptop.signIn();
		let limited = null;
		for (let i = 0; i < 60 && !limited; i += 1) {
			const answer = await laptop.send('POST', 'change-password', { currentPassword: `wrong-${i}`, newPassword: NEW });
			if (answer.status === 429) limited = answer;
		}
		assert.ok(limited, 'guessing stops');
		assert.ok(limited.body.retryAfterSeconds > 0);
	});

	it('makes a reset link already in someone\'s email stop working', async () => {
		const laptop = app.browser();
		await laptop.signIn();
		await laptop.send('POST', 'forgot-password', { email: app.alice.email });
		const token = decodeURIComponent((await emailsSent())[0].text.match(/resetPassword=(\S+)/)[1]);
		later();
		assert.equal((await laptop.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: NEW })).status, 200);
		assert.equal((await laptop.send('POST', 'reset-password', { token, password: 'another-good-one-77' })).status, 400);
	});
});

describe('signing out one browser (a removed device)', () => {
	const payloadOf = (browser) => JSON.parse(Buffer.from(browser.jar.get('freemannotes_session').split('.')[1], 'base64url').toString());

	it('puts the browser in the sign-in cookie, and signs out only that browser', async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		const kd = payloadOf(laptop).kd;
		assert.ok(kd, 'the cookie says which browser it is');
		assert.notEqual(payloadOf(phone).kd, kd, 'and each browser is its own');

		later();
		await app.prisma.browserSignOut.create({ data: { userId: app.alice.id, knownDeviceId: kd, signedOutAt: new Date(Date.now()) } });
		sessionState.forgetSessionState(app.alice.id);
		const answer = await laptop.me();
		assert.equal(answer.authenticated, false);
		assert.equal(answer.code, 'SIGNED_OUT_DEVICE_REMOVED');
		assert.equal((await phone.me()).authenticated, true, 'the other devices carry on');

		later();
		assert.equal((await laptop.signIn()).status, 200);
		assert.equal((await laptop.me()).authenticated, true, 'signing in again there works');
	});

	it('gives a cookie made before browsers were carried its browser on the next check', async () => {
		const phone = app.browser();
		await phone.signIn();
		const { signSession } = require('../server/auth');
		phone.jar.set('freemannotes_session', signSession({ userId: app.alice.id, role: 'USER' }));
		assert.equal(payloadOf(phone).kd, undefined);
		assert.equal((await phone.me()).authenticated, true);
		assert.ok(payloadOf(phone).kd, 'the refreshed cookie carries it');
	});

	const knownCookieOf = (browser) => [...browser.jar].find(([name]) => name.includes('_known_'))?.[1] ?? null;

	// A session carried somewhere without its browser's own cookie (copied out of a stolen laptop, say,
	// or a browser that lost that cookie) used to get a brand-new browser id on its next check, and
	// then removing the device signed out an id nobody carried any more.
	it('keeps the browser a session carries when a request leaves the browser cookie out, so removing it still signs it out', async () => {
		const laptop = app.browser();
		await laptop.signIn();
		const kd = payloadOf(laptop).kd;
		const elsewhere = app.browser();
		elsewhere.jar.set('freemannotes_session', laptop.jar.get('freemannotes_session'));
		assert.equal(knownCookieOf(elsewhere), null);

		later();
		assert.equal((await elsewhere.me()).authenticated, true);
		assert.equal(payloadOf(elsewhere).kd, kd, 'the same browser id, not a new one');
		assert.ok(String(knownCookieOf(elsewhere)).startsWith(`${kd}.`), 'the browser cookie comes back for that same id');

		later();
		await app.prisma.browserSignOut.create({ data: { userId: app.alice.id, knownDeviceId: kd, signedOutAt: new Date(Date.now()) } });
		sessionState.forgetSessionState(app.alice.id);
		const answer = await elsewhere.me();
		assert.equal(answer.authenticated, false, 'removing the device ends the copy too');
		assert.equal(answer.code, 'SIGNED_OUT_DEVICE_REMOVED');
		assert.equal((await laptop.me()).authenticated, false);
	});

	it("keeps the session's browser over a browser cookie that names another, and puts the cookie back in step", async () => {
		const phone = app.browser();
		const laptop = app.browser();
		await phone.signIn();
		await laptop.signIn();
		const phoneKd = payloadOf(phone).kd;
		assert.ok(!String(knownCookieOf(laptop)).startsWith(`${phoneKd}.`));
		laptop.jar.set('freemannotes_session', phone.jar.get('freemannotes_session'));

		later();
		assert.equal((await laptop.me()).authenticated, true);
		assert.equal(payloadOf(laptop).kd, phoneKd);
		assert.ok(String(knownCookieOf(laptop)).startsWith(`${phoneKd}.`), 'the browser cookie now names the same id');
	});

	it('keeps the browser when the password is changed and other devices are signed out', async () => {
		const phone = app.browser();
		await phone.signIn();
		const kd = payloadOf(phone).kd;
		later();
		await phone.send('POST', 'sign-out-others');
		assert.equal(payloadOf(phone).kd, kd);
		later();
		await phone.send('POST', 'change-password', { currentPassword: PASSWORD, newPassword: 'tractor-lamp-42-river' });
		assert.equal(payloadOf(phone).kd, kd);
	});
});
