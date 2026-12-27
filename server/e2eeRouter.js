'use strict';

// Reading your own encrypted-workspaces keys (server/e2eeKeys.js, plan decision 35):
//   GET /api/e2ee/me                                  your identity row and your devices
//   GET /api/workspaces/:id/e2ee-keys?device=<keyId>  your wrapped keys for one workspace
//   GET /api/e2ee/trash?workspace=<id>                which notes the server thinks are trashed
//   POST /api/e2ee/trash {room, trashed}              an encrypted note went into or out of the
//                                                     trash; the server stamps the time
//                                                     (server/encryptedNoteFacts.js)
//
// Writing happens with the workspace itself (POST /api/workspaces, decision 32). Nothing here ever
// returns another person's rows: every query is keyed on the session's user.

const { enforceSameOrigin } = require('./auth');
const { canonicalUuid } = require('./canonicalUuid');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { E2eeRequestError, keyIdField, readOwnE2ee, readOwnWorkspaceKeys } = require('./e2eeKeys');
const { listEncryptedTrash, setEncryptedNoteTrashed } = require('./encryptedNoteFacts');
const { readJsonBody } = require('./jsonBody');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');

const WORKSPACE_KEYS_PATH = /^\/api\/workspaces\/([^/]+)\/e2ee-keys$/;
// A room id and a flag: nothing legitimate comes near this.
const TRASH_BODY_MAX_BYTES = 4 * 1024;

function sendJson(res, status, body) {
	if (res.headersSent) return;
	// Keys, even wrapped ones, never sit in a cache.
	res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

/** @param {{ prisma: any }} options */
function createE2eeRouter({ prisma }) {
	async function handle(req, res, route, url) {
		try {
			if (!enforceSameOrigin(req, res)) return;
			const userId = req.auth?.userId;
			if (!userId) {
				sendJson(res, 401, { error: 'Unauthorized' });
				return;
			}
			if (route.kind === 'trash' && req.method === 'GET') {
				const result = await listEncryptedTrash({ prisma, session: req.auth, workspaceId: url.searchParams.get('workspace') || '' });
				sendJson(res, result.status, result.body);
				return;
			}
			if (route.kind === 'trash') {
				if (req.method !== 'POST') {
					sendJson(res, 405, { error: 'Method not allowed' });
					return;
				}
				const body = await readJsonBody(req, { maxBytes: TRASH_BODY_MAX_BYTES });
				if (!body || typeof body !== 'object') {
					sendJson(res, 400, { error: 'Request body must be a JSON object' });
					return;
				}
				const result = await setEncryptedNoteTrashed({ prisma, session: req.auth, room: body.room, trashed: body.trashed });
				sendJson(res, result.status, result.body);
				return;
			}
			if (req.method !== 'GET') {
				sendJson(res, 405, { error: 'Method not allowed' });
				return;
			}

			if (route.kind === 'me') {
				sendJson(res, 200, await readOwnE2ee(prisma, userId));
				return;
			}

			const workspaceId = canonicalUuid(route.workspaceId);
			if (!workspaceId) {
				sendJson(res, 400, { error: 'Invalid workspace id' });
				return;
			}
			// Live membership: someone removed, or a deleted workspace, gets nothing.
			const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
			if (!member) {
				sendJson(res, 403, { error: 'Forbidden' });
				return;
			}
			if (!(await isWorkspaceEncrypted(prisma, workspaceId))) {
				sendJson(res, 409, { error: 'This workspace is not encrypted', code: 'WORKSPACE_NOT_ENCRYPTED' });
				return;
			}
			const deviceParam = url.searchParams.get('device');
			const deviceKeyId = deviceParam ? keyIdField(deviceParam) : null;
			sendJson(res, 200, { keys: await readOwnWorkspaceKeys(prisma, { userId, workspaceId, deviceKeyId }) });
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
		if (pathname === '/api/e2ee/trash') return { kind: 'trash' };
		const match = WORKSPACE_KEYS_PATH.exec(pathname);
		if (!match) return null;
		let workspaceId = '';
		try {
			workspaceId = decodeURIComponent(match[1]);
		} catch {
			// A malformed escape names no workspace.
		}
		return { kind: 'workspace-keys', workspaceId };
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
