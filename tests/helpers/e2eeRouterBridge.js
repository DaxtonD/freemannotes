'use strict';

// Lets the app's e2ee client code (src/core/e2ee/pairingApi.ts and anything over it) talk to the
// real e2ee router on the stand-in database, in-process: src/core/network.ts's fetch helper is
// replaced with one that hands each request straight to the router, as whoever is signed in.
// Call installRouterBridge() BEFORE requiring anything that imports network.ts.

const path = require('node:path');
const { Readable } = require('node:stream');
const { makeDb } = require('./e2eeDb');
const { createE2eeRouter } = require('../../server/e2eeRouter');

// The workspace queries the key routes make (server/workspaceAccess.js findLiveWorkspaceMembership,
// server/encryptedWorkspaces.js isWorkspaceEncrypted, Start over's), on the stand-in's own workspace
// and member tables: one copy of each, so a transaction rolls them back with the rest and Start over's
// joins see the same rows. `db.workspaces` stays as the tests' handle on the rows.
function withWorkspaces(db) {
	db.workspaces = db.workspace.rows;
	db.workspaceMember.findFirst = async ({ where = {}, select } = {}) => {
		const rows = await db.workspaceMember.findMany({ where });
		if (rows.length === 0) return null;
		return select ? Object.fromEntries(Object.keys(select).map((key) => [key, rows[0][key]])) : rows[0];
	};
	return db;
}

function installRouterBridge({ now = () => Date.now() } = {}) {
	const bridge = {
		db: null,
		handle: null,
		signedIn: null,
		/** A failed fetch, as the browser reports a dead connection. */
		serverDown: false,
		reset() {
			bridge.db = withWorkspaces(makeDb());
			bridge.handle = createE2eeRouter({ prisma: bridge.db, now });
			bridge.signedIn = null;
			bridge.serverDown = false;
		},
		/** An encrypted workspace with this person as its owner, as the key routes' membership check needs. */
		addEncryptedWorkspace(workspaceId, userId) {
			bridge.db.workspace.rows.set(workspaceId, { id: workspaceId, ownerUserId: userId, encrypted: true, deletedAt: null, e2eeLockedArchiveId: null });
			bridge.db.workspaceMember.rows.set(`${userId}|${workspaceId}`, { userId, workspaceId, role: 'OWNER' });
		},
	};
	bridge.reset();

	const route = ({ method, url, body, headers }) => new Promise((resolve, reject) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
		Object.assign(req, { method, url, headers: { host: 'localhost', origin: 'http://localhost', ...headers }, auth: bridge.signedIn ? { userId: bridge.signedIn, knownDeviceId: bridge.browser || undefined } : null });
		const res = {
			headersSent: false,
			setHeader() {},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(data) {
				resolve({ status: this.statusCode, body: data ? String(data) : null });
			},
		};
		if (!bridge.handle(req, res)) reject(new Error(`no route: ${method} ${url}`));
	});

	const networkPath = path.join(__dirname, '..', '..', 'src', 'core', 'network.ts');
	require.cache[networkPath] = {
		id: networkPath,
		filename: networkPath,
		loaded: true,
		exports: {
			fetchWithTimeout: async (input, init = {}) => {
				if (bridge.serverDown) throw new TypeError('Failed to fetch');
				const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([name, value]) => [name.toLowerCase(), value]));
				const answer = await route({ method: init.method || 'GET', url: String(input), body: init.body, headers });
				return new Response(answer.body, { status: answer.status, headers: { 'content-type': 'application/json' } });
			},
		},
	};
	return bridge;
}

module.exports = { installRouterBridge };
