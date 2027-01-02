'use strict';

// Encrypted workspaces: keys, devices and the check between devices (server/e2eeKeys.js,
// server/e2eePairing.js; encrypted-workspaces-plan.md decisions 35 and 46-49).
//
//   GET  /api/e2ee/me                                  your identity row and your devices
//   POST /api/e2ee/setup                               set up encrypted workspaces with no workspace
//                                                      of your own, to join someone else's (decision 66)
//   GET  /api/workspaces/:id/e2ee-keys?device=<keyId>  your wrapped keys for one workspace
//   POST /api/workspaces/:id/e2ee-keys                 add your own device's copy of its key
//   POST /api/workspaces/:id/e2ee-keys/recovery        let in to someone else's: your first recovery copy
//   POST /api/e2ee/devices                             register another of your devices
//   POST /api/e2ee/devices/:keyId/revoke               remove one of your devices
//   GET  /api/e2ee/pairing                             requests from your devices nobody answered yet
//   POST /api/e2ee/pairing                             this device asks for the keys
//   POST /api/e2ee/pairing/:id/accept                  this device answers
//   GET  /api/e2ee/pairing/:id/messages?after=<seq>    the other side's messages (token in X-Pairing-Token)
//   POST /api/e2ee/pairing/:id/messages                this side's next message
//   POST /api/e2ee/pairing/:id/abort                   end the check (or say no to a request)
//   GET  /api/e2ee/trash?workspace=<id>                which notes the server thinks are trashed
//   POST /api/e2ee/trash {room, trashed}               an encrypted note went into or out of the
//                                                      trash; the server stamps the time
//                                                      (server/encryptedNoteFacts.js)
//   GET  /api/e2ee/passkey-wraps                       your passkeys' sealed copies of your keys
//   PUT  /api/e2ee/passkey-wraps/:credentialId         one passkey's copy, after it unlocked here
//   GET  /api/e2ee/recovery?device=<keyId>             a new recovery key waiting for this device
//   POST /api/e2ee/recovery                            a new recovery phrase (server/e2eeRecovery.js)
//   POST /api/e2ee/start-over {password}               lost every way in: start again, the encrypted
//                                                      workspaces kept locked (server/e2eeStartOver.js)
//   GET  /api/e2ee/archives                            what Start over locked, and the old kits
//   POST /api/e2ee/archives/:id/restore                the old phrase found, nothing set up since
//   POST /api/e2ee/archives/:id/move                   the old phrase found after setting up again
//
// Workspaces' first keys are written with the workspace itself (POST /api/workspaces, decision 32).
// Nothing here ever returns or changes another person's rows: every query is keyed on the session's
// user, and a request for someone else's check reads as gone.

const { enforceSameOrigin } = require('./auth');
const { canonicalUuid } = require('./canonicalUuid');
const { isWorkspaceEncrypted, isWorkspaceLocked } = require('./encryptedWorkspaces');
const { E2eeRequestError, addOwnDeviceWrap, addOwnRecoveryCopy, keyIdField, readOwnE2ee, readOwnWorkspaceKeys, registerOwnDevice, revokeOwnDevice, setUpIdentity } = require('./e2eeKeys');
const { acceptPairing, createPairing, endPairing, listPairingRequests, pairingLabel, postPairingMessage, readPairingMessages } = require('./e2eePairing');
const { listOwnPasskeyWraps, putOwnPasskeyWrap, readOwnDelivery, replaceRecovery } = require('./e2eeRecovery');
const { listEncryptedTrash, setEncryptedNoteTrashed } = require('./encryptedNoteFacts');
const { isSetupGrantValid, issueSetupGrant } = require('./e2eeSetupGrant');
const { listOwnArchives, moveArchive, restoreArchive, startOver } = require('./e2eeStartOver');
const { readJsonBody } = require('./jsonBody');
const { createRateLimiter } = require('./rateLimit');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');

const WORKSPACE_KEYS_PATH = /^\/api\/workspaces\/([^/]+)\/e2ee-keys$/;
const WORKSPACE_RECOVERY_COPY_PATH = /^\/api\/workspaces\/([^/]+)\/e2ee-keys\/recovery$/;
const DEVICE_REVOKE_PATH = /^\/api\/e2ee\/devices\/([^/]+)\/revoke$/;
const PAIRING_PATH = /^\/api\/e2ee\/pairing\/([^/]+)\/(accept|messages|abort)$/;
const PASSKEY_WRAP_PATH = /^\/api\/e2ee\/passkey-wraps\/([^/]+)$/;
const ARCHIVE_PATH = /^\/api\/e2ee\/archives\/([^/]+)\/(restore|move)$/;

// Nothing legitimate comes near these. A room id and a flag; device keys (1218 bytes) and a
// signature; a sealed workspace key (at most 8 KiB, as stored); a check's largest message (the
// 1216-byte reveal, or a hand-over of at most 4 KiB) with its token.
const TRASH_BODY_MAX_BYTES = 4 * 1024;
const PASSWORD_BODY_MAX_BYTES = 4 * 1024;
const DEVICE_BODY_MAX_BYTES = 4 * 1024;
// A first setup: device keys (1218 bytes) and a signature, plus a wrapped identity key and a recovery
// kit of at most 4 KiB each, all base64: under 13 KiB at the caps.
const SETUP_BODY_MAX_BYTES = 16 * 1024;
const WRAP_BODY_MAX_BYTES = 16 * 1024;
const PAIRING_BODY_MAX_BYTES = 8 * 1024;
// A passkey's copy is about 80 bytes. A new phrase carries every workspace's recovery copy (about
// 200 bytes each with its id) and a key sealed to each other device (about 1.7 KB): 512 KB covers
// the module's caps of 1000 workspaces and 100 devices.
const PASSKEY_WRAP_BODY_MAX_BYTES = 8 * 1024;
const RECOVERY_BODY_MAX_BYTES = 512 * 1024;
// A move carries, per locked workspace, a recovery copy and a key sealed to this device (about 1.4 KB
// with its id): 2 MB covers the module's cap of 1000. A restore is one signature.
const ARCHIVE_MOVE_BODY_MAX_BYTES = 2 * 1024 * 1024;

function sendJson(res, status, body) {
	if (res.headersSent) return;
	// Keys, even wrapped ones, never sit in a cache.
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

function decodeSegment(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		// A malformed escape names nothing.
		return '';
	}
}

/** Over the cap, or not JSON, reads as null (jsonBody.js): a 400 either way. */
async function readObjectBody(req, maxBytes) {
	const body = await readJsonBody(req, { maxBytes });
	if (!body || typeof body !== 'object' || Array.isArray(body)) throw new E2eeRequestError('Request body must be a JSON object');
	return body;
}

/**
 * @param {{
 *   prisma: any,
 *   onPairingChanged?: (userId: string) => void,
 *   onPairingRequested?: (request: { userId: string, appDeviceId: string, label: string }) => void,
 *   onPairingEnded?: (ending: { userId: string, sessionId: string, label: string, outcome: 'set-up' | 'not-me' }) => void,
 *   onDeviceRemoved?: (userId: string) => void,
 *   onLockChanged?: (userId: string, workspaceIds: string[]) => void,
 *   now?: () => number,
 * }} options
 *   onPairingChanged wakes the person's other devices (a /ws/metadata event naming no session);
 *   onPairingRequested pushes the request to them.
 */
function createE2eeRouter({ prisma, onPairingChanged = null, onPairingRequested = null, onPairingEnded = null, onDeviceRemoved = null, onLockChanged = null, now = Date.now }) {
	// A check that gave a device the keys, or a Not me: the inbox keeps a line (decision 51). After the
	// answer, and never in its way.
	function pairingEnded(userId, sessionId, outcome) {
		if (typeof onPairingEnded !== 'function') return;
		void pairingLabel(prisma, userId, sessionId)
			.then((found) => { if (found) onPairingEnded({ userId, sessionId: found.sessionId, label: found.label, outcome }); })
			.catch((error) => console.warn('[e2ee] could not record how a check ended:', error?.message || error));
	}

	// Each request buzzes the person's other devices (decision 47f).
	const pairingRequests = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
	// The first-setup password (server/e2eeSetupGrant.js). Stricter than the lock's own check: it's asked
	// once per account, so five tries in a quarter of an hour is plenty for a person and little for a guesser.
	// Start over's password counts against the same five: two doors mustn't mean twice the guesses.
	const setupGrantTries = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, now });

	// Workspaces were locked or opened again: their open sockets reconnect through the check, which
	// makes them read-only or lets them write again (server/encryptedRelay.js).
	function lockChanged(userId, workspaceIds) {
		pairingChanged(userId);
		if (typeof onLockChanged !== 'function' || workspaceIds.length === 0) return;
		try {
			onLockChanged(userId, workspaceIds);
		} catch (error) {
			console.warn('[e2ee] could not re-admit the workspaces whose lock changed:', error?.message || error);
		}
	}

	function pairingChanged(userId) {
		if (typeof onPairingChanged !== 'function') return;
		try {
			onPairingChanged(userId);
		} catch (error) {
			console.warn('[e2ee] could not wake the other devices:', error?.message || error);
		}
	}

	async function liveEncryptedMember(userId, rawWorkspaceId) {
		const workspaceId = canonicalUuid(rawWorkspaceId);
		if (!workspaceId) throw new E2eeRequestError('Invalid workspace id');
		// Live membership: someone removed, or a deleted workspace, gets nothing.
		const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
		if (!member) throw new E2eeRequestError('Forbidden', 403, 'FORBIDDEN');
		if (!(await isWorkspaceEncrypted(prisma, workspaceId))) {
			throw new E2eeRequestError('This workspace is not encrypted', 409, 'WORKSPACE_NOT_ENCRYPTED');
		}
		return workspaceId;
	}

	async function handle(req, res, route, url) {
		try {
			if (!enforceSameOrigin(req, res)) return;
			const userId = req.auth?.userId;
			if (!userId) {
				sendJson(res, 401, { error: 'Unauthorized' });
				return;
			}
			const method = req.method;
			const t = now();

			if (route.kind === 'trash') {
				if (method === 'GET') {
					const result = await listEncryptedTrash({ prisma, session: req.auth, workspaceId: url.searchParams.get('workspace') || '' });
					sendJson(res, result.status, result.body);
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, TRASH_BODY_MAX_BYTES);
				const result = await setEncryptedNoteTrashed({ prisma, session: req.auth, room: body.room, trashed: body.trashed });
				sendJson(res, result.status, result.body);
				return;
			}

			if (route.kind === 'setup-grant') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PASSWORD_BODY_MAX_BYTES);
				const result = await issueSetupGrant(prisma, { userId, password: body.password, limiter: setupGrantTries, now: t });
				if (result.headers && !res.headersSent) for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
				sendJson(res, result.status, result.body);
				return;
			}

			if (route.kind === 'setup') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, SETUP_BODY_MAX_BYTES);
				const result = await setUpIdentity(prisma, {
					userId,
					raw: body,
					knownDeviceId: req.auth.knownDeviceId,
					mayCreateIdentity: (tx, grant) => isSetupGrantValid(tx, { userId, grant, now: t }),
				});
				// The person's other devices, if any, hear that encryption is set up now.
				pairingChanged(userId);
				sendJson(res, 200, result);
				return;
			}

			if (route.kind === 'start-over') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PASSWORD_BODY_MAX_BYTES);
				const result = await startOver(prisma, { userId, password: body.password, limiter: setupGrantTries, now: t });
				if (result.headers && !res.headersSent) for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
				sendJson(res, result.status, result.body);
				if (result.status === 200) lockChanged(userId, result.lockedWorkspaceIds || []);
				return;
			}

			if (route.kind === 'archives') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				sendJson(res, 200, await listOwnArchives(prisma, userId));
				return;
			}

			if (route.kind === 'archive-restore' || route.kind === 'archive-move') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, route.kind === 'archive-move' ? ARCHIVE_MOVE_BODY_MAX_BYTES : PASSWORD_BODY_MAX_BYTES);
				const result = route.kind === 'archive-move'
					? await moveArchive(prisma, { userId, archiveId: route.archiveId, raw: body })
					: await restoreArchive(prisma, { userId, archiveId: route.archiveId, raw: body });
				sendJson(res, 200, result);
				lockChanged(userId, result.workspaceIds);
				return;
			}

			if (route.kind === 'me') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				sendJson(res, 200, await readOwnE2ee(prisma, userId));
				return;
			}

			if (route.kind === 'passkey-wraps') {
				if (method !== 'GET') return void sendJson(res, 405, { error: 'Method not allowed' });
				sendJson(res, 200, await listOwnPasskeyWraps(prisma, userId));
				return;
			}

			if (route.kind === 'passkey-wrap') {
				if (method !== 'PUT') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PASSKEY_WRAP_BODY_MAX_BYTES);
				sendJson(res, 200, await putOwnPasskeyWrap(prisma, { userId, credentialId: route.credentialId, raw: body }));
				return;
			}

			if (route.kind === 'recovery') {
				if (method === 'GET') {
					sendJson(res, 200, await readOwnDelivery(prisma, { userId, deviceKeyId: url.searchParams.get('device') || '' }));
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, RECOVERY_BODY_MAX_BYTES);
				const result = await replaceRecovery(prisma, { userId, raw: body });
				// The other devices pick the new key up as soon as they hear (the same nudge a check sends).
				pairingChanged(userId);
				sendJson(res, 200, result);
				return;
			}

			if (route.kind === 'workspace-keys') {
				if (method === 'GET') {
					const workspaceId = await liveEncryptedMember(userId, route.workspaceId);
					const deviceParam = url.searchParams.get('device');
					const deviceKeyId = deviceParam ? keyIdField(deviceParam) : null;
					sendJson(res, 200, { keys: await readOwnWorkspaceKeys(prisma, { userId, workspaceId, deviceKeyId }) });
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const workspaceId = await liveEncryptedMember(userId, route.workspaceId);
				// Its keys wait for the old phrase (server/e2eeStartOver.js moves them, all at once).
				if (await isWorkspaceLocked(prisma, workspaceId)) throw new E2eeRequestError('this workspace is locked until your old recovery phrase opens it', 409, 'E2EE_WORKSPACE_LOCKED');
				const body = await readObjectBody(req, WRAP_BODY_MAX_BYTES);
				const result = await addOwnDeviceWrap(prisma, { userId, workspaceId, raw: body });
				sendJson(res, result.created ? 201 : 200, result);
				return;
			}

			if (route.kind === 'workspace-recovery-copy') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const workspaceId = await liveEncryptedMember(userId, route.workspaceId);
				if (await isWorkspaceLocked(prisma, workspaceId)) throw new E2eeRequestError('this workspace is locked until your old recovery phrase opens it', 409, 'E2EE_WORKSPACE_LOCKED');
				const body = await readObjectBody(req, WRAP_BODY_MAX_BYTES);
				const result = await addOwnRecoveryCopy(prisma, { userId, workspaceId, raw: body });
				sendJson(res, result.created ? 201 : 200, result);
				return;
			}

			if (route.kind === 'devices') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, DEVICE_BODY_MAX_BYTES);
				const result = await registerOwnDevice(prisma, { userId, raw: body, knownDeviceId: req.auth.knownDeviceId });
				sendJson(res, result.created ? 201 : 200, result);
				return;
			}

			if (route.kind === 'device-revoke') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				// Signed by one of the person's devices (decision 55); a stolen session has nothing to sign with.
				const body = await readObjectBody(req, 4 * 1024);
				const result = await revokeOwnDevice(prisma, { userId, keyId: route.keyId, raw: body });
				pairingChanged(userId);
				// Its browser was signed out: the session cache forgets, and open sockets reconnect through the check.
				if (result.signedOut && typeof onDeviceRemoved === 'function') onDeviceRemoved(userId);
				sendJson(res, 200, result);
				return;
			}

			if (route.kind === 'pairing') {
				if (method === 'GET') {
					sendJson(res, 200, { requests: await listPairingRequests({ prisma, userId, now: t }) });
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PAIRING_BODY_MAX_BYTES);
				const allowed = pairingRequests.take(userId);
				if (!allowed.ok) {
					res.setHeader('Retry-After', String(Math.ceil(allowed.retryAfterMs / 1000)));
					sendJson(res, 429, { error: 'Too many requests from your devices; try again later', code: 'E2EE_PAIRING_RATE_LIMITED' });
					return;
				}
				let result;
				try {
					result = await createPairing({
						prisma,
						userId,
						sessionId: body.sessionId,
						appDeviceId: body.appDeviceId,
						label: body.label,
						commitment: body.commitment,
						now: t,
					});
				} catch (error) {
					// A request refused for what it carried doesn't count against the person.
					allowed.undo();
					throw error;
				}
				pairingChanged(userId);
				if (typeof onPairingRequested === 'function') {
					try {
						onPairingRequested({ userId, appDeviceId: String(body.appDeviceId || ''), label: String(body.label || '') });
					} catch (error) {
						console.warn('[e2ee] could not push the request:', error?.message || error);
					}
				}
				sendJson(res, 201, result);
				return;
			}

			if (route.kind === 'pairing-accept') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PAIRING_BODY_MAX_BYTES);
				const result = await acceptPairing({ prisma, userId, sessionId: route.sessionId, deviceKeyId: body.deviceKeyId, now: t });
				pairingChanged(userId);
				sendJson(res, 200, result);
				return;
			}

			if (route.kind === 'pairing-messages') {
				if (method === 'GET') {
					const token = req.headers['x-pairing-token'];
					const result = await readPairingMessages({
						prisma,
						userId,
						sessionId: route.sessionId,
						token: typeof token === 'string' ? token : '',
						after: url.searchParams.get('after'),
						now: t,
					});
					sendJson(res, 200, result);
					return;
				}
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PAIRING_BODY_MAX_BYTES);
				const result = await postPairingMessage({ prisma, userId, sessionId: route.sessionId, token: body.token, type: body.type, body: body.body, now: t });
				pairingChanged(userId);
				sendJson(res, 201, result);
				if (result.status === 'done') pairingEnded(userId, route.sessionId, 'set-up');
				return;
			}

			if (route.kind === 'pairing-abort') {
				if (method !== 'POST') return void sendJson(res, 405, { error: 'Method not allowed' });
				const body = await readObjectBody(req, PAIRING_BODY_MAX_BYTES);
				const result = await endPairing({ prisma, userId, sessionId: route.sessionId, token: body.token, reason: body.reason, now: t });
				pairingChanged(userId);
				sendJson(res, 200, result);
				if (result.abortReason === 'not-me') pairingEnded(userId, route.sessionId, 'not-me');
				return;
			}

			sendJson(res, 404, { error: 'Not found' });
		} catch (error) {
			if (error instanceof E2eeRequestError) {
				sendJson(res, error.status, { error: error.message, code: error.code });
				return;
			}
			console.error('[e2ee]', req.method, route.kind, 'failed:', error?.message || error);
			sendJson(res, 500, { error: 'Internal server error' });
		}
	}

	function routeFor(pathname) {
		if (pathname === '/api/e2ee/me') return { kind: 'me' };
		if (pathname === '/api/e2ee/setup-grant') return { kind: 'setup-grant' };
		if (pathname === '/api/e2ee/setup') return { kind: 'setup' };
		if (pathname === '/api/e2ee/trash') return { kind: 'trash' };
		if (pathname === '/api/e2ee/devices') return { kind: 'devices' };
		if (pathname === '/api/e2ee/pairing') return { kind: 'pairing' };
		if (pathname === '/api/e2ee/passkey-wraps') return { kind: 'passkey-wraps' };
		if (pathname === '/api/e2ee/recovery') return { kind: 'recovery' };
		if (pathname === '/api/e2ee/start-over') return { kind: 'start-over' };
		if (pathname === '/api/e2ee/archives') return { kind: 'archives' };
		let match = ARCHIVE_PATH.exec(pathname);
		if (match) return { kind: `archive-${match[2]}`, archiveId: decodeSegment(match[1]) };
		match = PASSKEY_WRAP_PATH.exec(pathname);
		if (match) return { kind: 'passkey-wrap', credentialId: decodeSegment(match[1]) };
		match = WORKSPACE_RECOVERY_COPY_PATH.exec(pathname);
		if (match) return { kind: 'workspace-recovery-copy', workspaceId: decodeSegment(match[1]) };
		match = WORKSPACE_KEYS_PATH.exec(pathname);
		if (match) return { kind: 'workspace-keys', workspaceId: decodeSegment(match[1]) };
		match = DEVICE_REVOKE_PATH.exec(pathname);
		if (match) return { kind: 'device-revoke', keyId: decodeSegment(match[1]) };
		match = PAIRING_PATH.exec(pathname);
		if (match) return { kind: `pairing-${match[2]}`, sessionId: decodeSegment(match[1]) };
		return null;
	}

	// Synchronous on purpose: it says whether the request is ours straight away, so the router chain
	// in server.js moves on when it isn't.
	return function handleE2eeRequest(req, res) {
		const url = new URL(req.url || '/', 'http://localhost');
		const route = routeFor(url.pathname);
		if (!route) return false;
		void handle(req, res, route, url);
		return true;
	};
}

module.exports = { createE2eeRouter };
