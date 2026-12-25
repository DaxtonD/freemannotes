'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Access key routes. Two kinds, kept apart on purpose:
//
//   Signed in (the cookie), from Preferences — managing your own keys:
//     GET  /api/access-keys                    your keys, working and stopped
//     POST /api/access-keys                    { name, workspaceId, password } → the key, once
//     POST /api/access-keys/:id/revoke         switch one off
//
//   With a key (Authorization: Bearer fnk_...), from a program — the notes:
//     GET  /api/key/notes                      server/accessKeyNotes.js says what each does
//     GET  /api/key/notes/:noteId
//     POST /api/key/notes                      { state }
//     POST /api/key/notes/:noteId/update       { update }
//     GET  /api/key/images/:imageId
//
// The key routes never look at the cookie and the cookie routes never accept a key, so a key can't
// be used to manage keys and a browser session can't be passed off as a program.
// ─────────────────────────────────────────────────────────────────────────────

const fs = require('node:fs');
const path = require('node:path');
const { AccessKeyError, authenticateKey, createKey, listKeyWorkspaces, listKeys, readKeyFromRequest, revokeAllKeys, revokeKey } = require('./accessKeys');
const { enforceSameOrigin } = require('./auth');
const { createNote, findImage, listNotes, readNote, updateNote } = require('./accessKeyNotes');
const { readJsonBody } = require('./jsonBody');
const { createRateLimiter } = require('./rateLimit');
const { createRoomWriter } = require('./roomWriter');
const { onSessionsEnded } = require('./sessionState');

const MINUTE = 60 * 1000;
// A note is a few kilobytes; a big one with a long checklist maybe a few hundred. Base64 adds a third.
const KEY_BODY_MAX_BYTES = 3 * 1024 * 1024;

function sendJson(res, status, body) {
	if (res.headersSent) return;
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

function sendError(res, error) {
	if (error instanceof AccessKeyError) {
		sendJson(res, error.status, { error: error.message, code: error.code });
		return;
	}
	sendJson(res, 500, { error: 'Internal server error' });
}

function tooMany(res, retryAfterMs, message) {
	if (res.headersSent) return;
	res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
	sendJson(res, 429, { error: message, code: 'TOO_MANY_REQUESTS' });
}

/**
 * @param {{
 *   prisma: any, persistence: any, uploadDir: string,
 *   subscribeSessionsEnded?: typeof onSessionsEnded, now?: () => number,
 * }} options
 */
function createAccessKeyRouter({ prisma, persistence, uploadDir, subscribeSessionsEnded = onSessionsEnded, now = Date.now }) {
	const writer = createRoomWriter({ prisma, persistence });
	// Wrong keys, per network. A key is 32 random bytes, so this isn't about guessing one: it stops
	// somebody making the database look up junk as fast as they can send it.
	const wrongKeyLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: 30, now });
	// Per key. A script reading a workspace of a few hundred notes stays well under; a runaway loop doesn't.
	const keyLimiter = createRateLimiter({ windowMs: MINUTE, max: 300, now });
	const keyWriteLimiter = createRateLimiter({ windowMs: MINUTE, max: 60, now });
	// Making a key checks the password, so it gets the sign-in's limit.
	const createLimiter = createRateLimiter({ windowMs: 15 * MINUTE, max: 10, now });

	// Signed out everywhere: the keys go too, marked with why, so Preferences can say so.
	subscribeSessionsEnded((userId, reason) => {
		revokeAllKeys(prisma, userId, reason).catch((error) => console.warn('[access-key] could not switch off keys after sign-out:', error?.message || error));
	});

	// ── Signed in: your own keys ────────────────────────────────────────────

	async function handleManage(req, res, match) {
		// The same guard every other signed-in change gets (it answers the request when it says no).
		// This router runs before the one that does it for everybody else.
		if (!enforceSameOrigin(req, res)) return;
		const userId = req.auth?.userId;
		if (!userId) {
			sendJson(res, 401, { error: 'Unauthorized' });
			return;
		}
		if (req.method === 'GET' && match.kind === 'list') {
			const [keys, workspaces] = await Promise.all([listKeys(prisma, userId), listKeyWorkspaces(prisma, userId)]);
			sendJson(res, 200, { keys, workspaces });
			return;
		}
		if (req.method === 'POST' && match.kind === 'list') {
			const attempt = createLimiter.take(`user:${userId}`);
			if (!attempt.ok) {
				tooMany(res, attempt.retryAfterMs, 'Too many tries. Wait a few minutes and try again.');
				return;
			}
			const body = await readJsonBody(req, { maxBytes: 16 * 1024 });
			if (!body || typeof body !== 'object') {
				sendJson(res, 400, { error: 'Invalid JSON' });
				return;
			}
			const made = await createKey(prisma, { userId, workspaceId: body.workspaceId, name: body.name, password: body.password });
			console.info('[access-key] made', JSON.stringify({ userId, keyId: made.accessKey.id, prefix: made.accessKey.prefix, workspaceId: made.accessKey.workspaceId }));
			sendJson(res, 201, made);
			return;
		}
		if (req.method === 'POST' && match.kind === 'revoke') {
			const accessKey = await revokeKey(prisma, userId, match.id);
			console.info('[access-key] switched off', JSON.stringify({ userId, keyId: accessKey.id, prefix: accessKey.prefix }));
			sendJson(res, 200, { accessKey });
			return;
		}
		sendJson(res, 405, { error: 'Method not allowed' });
	}

	// ── With a key: the notes ───────────────────────────────────────────────

	async function authenticate(req, res) {
		const attempt = wrongKeyLimiter.takeRequest(req);
		if (!attempt.ok) {
			tooMany(res, attempt.retryAfterMs, 'Too many requests with a wrong key from here. Wait a while before trying again.');
			return null;
		}
		const key = await authenticateKey(prisma, readKeyFromRequest(req), { now });
		// Only wrong keys count against the address.
		attempt.undo();
		const perKey = keyLimiter.take(key.keyId);
		if (!perKey.ok) {
			tooMany(res, perKey.retryAfterMs, 'Too many requests with this key. Slow down and try again in a minute.');
			return null;
		}
		return key;
	}

	async function handleKey(req, res, match) {
		const key = await authenticate(req, res);
		if (!key) return;
		const context = { prisma, persistence, writer, userId: key.userId, workspaceId: key.workspaceId };
		const isWrite = req.method === 'POST';
		if (isWrite) {
			const write = keyWriteLimiter.take(key.keyId);
			if (!write.ok) {
				tooMany(res, write.retryAfterMs, 'Too many changes with this key. Slow down and try again in a minute.');
				return;
			}
		}
		const body = isWrite ? await readJsonBody(req, { maxBytes: KEY_BODY_MAX_BYTES }) : {};
		if (!body || typeof body !== 'object') {
			sendJson(res, 400, { error: 'Expected a JSON body of up to 3 MB.', code: 'BAD_BODY' });
			return;
		}

		if (req.method === 'GET' && match.kind === 'notes') {
			sendJson(res, 200, await listNotes(context));
			return;
		}
		if (req.method === 'GET' && match.kind === 'note') {
			sendJson(res, 200, await readNote({ ...context, noteId: match.id }));
			return;
		}
		if (req.method === 'POST' && match.kind === 'notes') {
			const made = await createNote({ ...context, body });
			console.info('[access-key] note made', JSON.stringify({ keyId: key.keyId, prefix: key.prefix, noteId: made.noteId }));
			sendJson(res, 201, made);
			return;
		}
		if (req.method === 'POST' && match.kind === 'update') {
			const changed = await updateNote({ ...context, noteId: match.id, body });
			console.info('[access-key] note changed', JSON.stringify({ keyId: key.keyId, prefix: key.prefix, noteId: changed.noteId }));
			sendJson(res, 200, changed);
			return;
		}
		if (req.method === 'GET' && match.kind === 'image') {
			await sendImage(res, await findImage({ prisma, workspaceId: key.workspaceId, imageId: match.id }));
			return;
		}
		sendJson(res, 405, { error: 'Method not allowed' });
	}

	async function sendImage(res, image) {
		const notFound = () => sendJson(res, 404, { error: 'No such photo in this workspace.', code: 'IMAGE_NOT_FOUND' });
		if (!image) {
			notFound();
			return;
		}
		const base = path.resolve(uploadDir);
		const file = path.resolve(base, `.${path.sep}${String(image.relativePath || '')}`);
		if (!file.startsWith(base + path.sep)) {
			notFound();
			return;
		}
		let stat;
		try {
			stat = await fs.promises.stat(file);
		} catch {
			notFound();
			return;
		}
		if (!stat.isFile()) {
			notFound();
			return;
		}
		res.writeHead(200, {
			'Content-Type': image.mimeType,
			'Content-Length': String(stat.size),
			'Cache-Control': 'no-store',
			'X-Content-Type-Options': 'nosniff',
			'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(String(image.fileName).replace(/[\r\n"]/g, ''))}`,
		});
		await new Promise((resolve) => {
			fs.createReadStream(file).on('error', () => { res.end(); resolve(); }).on('end', resolve).pipe(res);
		});
	}

	function matchRoute(pathname) {
		if (pathname === '/api/access-keys') return { area: 'manage', kind: 'list' };
		let found = pathname.match(/^\/api\/access-keys\/([^/]+)\/revoke$/);
		if (found) return { area: 'manage', kind: 'revoke', id: decodeURIComponent(found[1]) };
		if (pathname === '/api/key/notes') return { area: 'key', kind: 'notes' };
		found = pathname.match(/^\/api\/key\/notes\/([^/]+)$/);
		if (found) return { area: 'key', kind: 'note', id: decodeURIComponent(found[1]) };
		found = pathname.match(/^\/api\/key\/notes\/([^/]+)\/update$/);
		if (found) return { area: 'key', kind: 'update', id: decodeURIComponent(found[1]) };
		found = pathname.match(/^\/api\/key\/images\/([^/]+)$/);
		if (found) return { area: 'key', kind: 'image', id: decodeURIComponent(found[1]) };
		return null;
	}

	return function handleAccessKeyRequest(req, res) {
		let match;
		try {
			match = matchRoute(new URL(req.url || '/', 'http://localhost').pathname);
		} catch {
			match = null;
		}
		if (!match) return false;
		const handle = match.area === 'key' ? handleKey : handleManage;
		handle(req, res, match).catch((error) => {
			if (!(error instanceof AccessKeyError)) console.error(`[access-key] ${req.method} ${req.url} failed:`, error);
			sendError(res, error);
		});
		return true;
	};
}

module.exports = { createAccessKeyRouter };
