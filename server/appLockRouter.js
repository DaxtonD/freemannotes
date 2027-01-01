'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The fingerprint lock, server side (the app side is src/core/appLock.ts).
//
//   GET    /api/app-lock                         the setting and this person's passkeys
//   PATCH  /api/app-lock                         { enabled?, after? }
//   POST   /api/app-lock/passkeys                { credentialId, transports?, prfEnabled?, label? }
//   DELETE /api/app-lock/passkeys/:id
//   POST   /api/app-lock/check-password          { password }  ("use your password instead")
//
// A privacy lock, checked on the device: the phone asks for the fingerprint (or its screen lock)
// through WebAuthn and the app opens if it says yes. The server never verifies a passkey here and
// keeps no public keys, so nothing stored here can sign anyone in. It remembers that the lock is on
// (for every device this person signs in on), when to ask again, and which passkeys exist so each
// device can ask for the right one. Encrypted workspaces will later use the same passkeys to unlock
// their keys (their PRF output never comes near the server either).
// ─────────────────────────────────────────────────────────────────────────────

const bcrypt = require('bcryptjs');
const { enforceSameOrigin } = require('./auth');
const { readJsonBody } = require('./jsonBody');
const { createRateLimiter } = require('./rateLimit');

const MINUTE = 60_000;
const AFTER_CHOICES = new Set(['open', '5m', '1h']);
const TRANSPORTS = new Set(['internal', 'hybrid', 'usb', 'nfc', 'ble', 'smart-card']);
const MAX_PASSKEYS = 20;
const MAX_LABEL_LENGTH = 80;
// base64url of 12 to 1023 bytes: WebAuthn credential ids are at most 1023 bytes.
const CREDENTIAL_ID_PATTERN = /^[A-Za-z0-9_-]{16,1364}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASSKEY_PATH = /^\/api\/app-lock\/passkeys\/([^/]+)$/;

function sendJson(res, status, body) {
	if (res.headersSent) return;
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

function describePasskey(row) {
	return {
		id: row.id,
		credentialId: row.credentialId,
		transports: row.transports,
		prfEnabled: row.prfEnabled,
		label: row.label,
		createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
	};
}

/**
 * @param {{ prisma: any, now?: () => number }} options
 */
function createAppLockRouter({ prisma, now = Date.now }) {
	// "Use your password instead" checks the password, so it gets the sign-in's kind of limit.
	const passwordLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: 10, now });

	async function readSettings(userId) {
		const [preference, passkeys] = await Promise.all([
			prisma.userPreference.findUnique({ where: { userId }, select: { appLockEnabled: true, appLockAfter: true } }),
			prisma.userPasskey.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
		]);
		return {
			enabled: preference?.appLockEnabled === true && passkeys.length > 0,
			after: AFTER_CHOICES.has(preference?.appLockAfter) ? preference.appLockAfter : 'open',
			passkeys: passkeys.map(describePasskey),
		};
	}

	async function saveSetting(userId, data) {
		await prisma.userPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data });
	}

	async function changeSettings(userId, body) {
		const data = {};
		if ('after' in body) {
			if (!AFTER_CHOICES.has(body.after)) return { status: 400, body: { error: 'Unknown choice for when to ask again', code: 'BAD_AFTER' } };
			data.appLockAfter = body.after;
		}
		if ('enabled' in body) {
			if (typeof body.enabled !== 'boolean') return { status: 400, body: { error: 'enabled must be true or false', code: 'BAD_ENABLED' } };
			// On with no passkey would lock the app with only the password as a way in.
			if (body.enabled && (await prisma.userPasskey.count({ where: { userId } })) === 0) {
				return { status: 409, body: { error: 'Set up your fingerprint on this device first.', code: 'NO_PASSKEY' } };
			}
			data.appLockEnabled = body.enabled;
		}
		if (Object.keys(data).length > 0) await saveSetting(userId, data);
		return { status: 200, body: await readSettings(userId) };
	}

	async function addPasskey(userId, body) {
		const credentialId = String(body.credentialId ?? '');
		if (!CREDENTIAL_ID_PATTERN.test(credentialId)) return { status: 400, body: { error: 'Not a passkey id', code: 'BAD_CREDENTIAL' } };
		const transports = Array.isArray(body.transports) ? [...new Set(body.transports.filter((t) => TRANSPORTS.has(t)))] : [];
		const label = String(body.label ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
		const prfEnabled = body.prfEnabled === true;
		const existing = await prisma.userPasskey.findUnique({ where: { userId_credentialId: { userId, credentialId } } });
		if (!existing && (await prisma.userPasskey.count({ where: { userId } })) >= MAX_PASSKEYS) {
			return { status: 409, body: { error: `You already have ${MAX_PASSKEYS} devices set up. Remove one first.`, code: 'TOO_MANY_PASSKEYS' } };
		}
		// The same passkey registered again (a re-setup on the same phone) updates its row.
		const row = await prisma.userPasskey.upsert({
			where: { userId_credentialId: { userId, credentialId } },
			create: { userId, credentialId, transports, prfEnabled, label },
			update: { transports, prfEnabled, label },
		});
		return { status: 201, body: { passkey: describePasskey(row), settings: await readSettings(userId) } };
	}

	async function removePasskey(userId, id, body) {
		if (!UUID_PATTERN.test(id)) return { status: 404, body: { error: 'No such passkey', code: 'NO_SUCH_PASSKEY' } };
		// Only this person's own; somebody else's is "no such passkey".
		const passkey = await prisma.userPasskey.findFirst({ where: { id, userId }, select: { credentialId: true } });
		if (!passkey) return { status: 404, body: { error: 'No such passkey', code: 'NO_SUCH_PASSKEY' } };
		// One holding a sealed copy of the encryption keys takes that copy with it (by the foreign key),
		// so removing it needs the password too (decision 55): a stolen session alone could otherwise
		// strip every way back in but the recovery phrase.
		const holdsKeys = (await prisma.e2eePasskeyWrap.count({ where: { userId, credentialId: passkey.credentialId } })) > 0;
		if (holdsKeys) {
			if (typeof body.password !== 'string' || !body.password) {
				return { status: 403, body: { error: 'This passkey also opens your encrypted workspaces. Type your password to remove it.', code: 'PASSWORD_NEEDED' } };
			}
			const checked = await checkPassword(userId, body);
			if (checked.status !== 200) return checked;
		}
		const { count } = await prisma.userPasskey.deleteMany({ where: { id, userId } });
		if (count === 0) return { status: 404, body: { error: 'No such passkey', code: 'NO_SUCH_PASSKEY' } };
		// The last one gone: the lock goes off rather than leaving only the password as a way in.
		if ((await prisma.userPasskey.count({ where: { userId } })) === 0) await saveSetting(userId, { appLockEnabled: false });
		return { status: 200, body: await readSettings(userId) };
	}

	async function checkPassword(userId, body) {
		const attempt = passwordLimiter.take(`user:${userId}`);
		if (!attempt.ok) {
			return {
				status: 429,
				headers: { 'Retry-After': String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))) },
				body: { error: 'Too many tries. Wait a few minutes and try again.', code: 'TOO_MANY_REQUESTS' },
			};
		}
		const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, disabled: true } });
		if (!user || user.disabled) return { status: 403, body: { error: 'This account is switched off.', code: 'ACCOUNT_DISABLED' } };
		const password = body.password;
		if (typeof password !== 'string' || !password || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
			return { status: 403, body: { error: 'That password is not right.', code: 'PASSWORD_WRONG' } };
		}
		return { status: 200, body: { ok: true } };
	}

	async function handle(req, res, route) {
		try {
			// The auth router, mounted ahead of this one, already refuses cross-site changes for every
			// request that reaches it. Checked again here so this router stays safe wherever it's mounted.
			if (!enforceSameOrigin(req, res)) return;
			const userId = req.auth?.userId;
			if (!userId) {
				sendJson(res, 401, { error: 'Unauthorized' });
				return;
			}
			// A DELETE may carry a password (a passkey holding encryption keys); older apps send none.
			const body = req.method === 'GET'
				? {}
				: req.method === 'DELETE'
					? ((await readJsonBody(req, { maxBytes: 8 * 1024 })) ?? {})
					: await readJsonBody(req, { maxBytes: 8 * 1024 });
			if (!body || typeof body !== 'object' || Array.isArray(body)) {
				sendJson(res, 400, { error: 'Invalid JSON' });
				return;
			}
			let result;
			if (route.kind === 'settings' && req.method === 'GET') result = { status: 200, body: await readSettings(userId) };
			else if (route.kind === 'settings' && req.method === 'PATCH') result = await changeSettings(userId, body);
			else if (route.kind === 'passkeys' && req.method === 'POST') result = await addPasskey(userId, body);
			else if (route.kind === 'passkey' && req.method === 'DELETE') result = await removePasskey(userId, route.id, body);
			else if (route.kind === 'password' && req.method === 'POST') result = await checkPassword(userId, body);
			else result = { status: 405, body: { error: 'Method not allowed' } };
			for (const [name, value] of Object.entries(result.headers || {})) res.setHeader(name, value);
			sendJson(res, result.status, result.body);
		} catch (error) {
			console.error('[app-lock]', req.method, route.kind, 'failed:', error?.message || error);
			sendJson(res, 500, { error: 'Internal server error' });
		}
	}

	function routeFor(pathname) {
		if (pathname === '/api/app-lock') return { kind: 'settings' };
		if (pathname === '/api/app-lock/passkeys') return { kind: 'passkeys' };
		if (pathname === '/api/app-lock/check-password') return { kind: 'password' };
		const match = PASSKEY_PATH.exec(pathname);
		if (!match) return null;
		let id = '';
		try {
			id = decodeURIComponent(match[1]);
		} catch {
			// A malformed escape is simply not one of their passkeys.
		}
		return { kind: 'passkey', id };
	}

	// Synchronous on purpose: it says whether the request is ours straight away, so the router chain
	// in server.js moves on when it isn't.
	return function handleAppLockRequest(req, res) {
		const route = routeFor(new URL(req.url || '/', 'http://localhost').pathname);
		if (!route) return false;
		void handle(req, res, route);
		return true;
	};
}

module.exports = { createAppLockRouter, AFTER_CHOICES };
