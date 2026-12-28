'use strict';

// Lets the app's e2ee client code (src/core/e2ee/pairingApi.ts and anything over it) talk to the
// real e2ee router on the stand-in database, in-process: src/core/network.ts's fetch helper is
// replaced with one that hands each request straight to the router, as whoever is signed in.
// Call installRouterBridge() BEFORE requiring anything that imports network.ts.

const path = require('node:path');
const { Readable } = require('node:stream');
const { makeDb } = require('./e2eeDb');
const { createE2eeRouter } = require('../../server/e2eeRouter');

// The two workspace queries the key routes make (server/workspaceAccess.js findLiveWorkspaceMembership,
// server/encryptedWorkspaces.js isWorkspaceEncrypted), on a workspace map and a member list.
function withWorkspaces(db) {
	db.workspaces = new Map();
	db.members = [];
	const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row ?? null);
	db.workspace = {
		findUnique: async ({ where, select }) => pick(db.workspaces.get(where.id), select),
		// A new recovery phrase asks which of a person's workspaces are still live.
		findMany: async ({ where, select }) => [...db.workspaces.values()]
			.filter((row) => (!where?.id?.in || where.id.in.includes(row.id)) && (where?.deletedAt !== null || !row.deletedAt))
			.map((row) => pick(row, select)),
	};
	db.workspaceMember = {
		findFirst: async ({ where, select }) => {
			const member = db.members.find((row) => row.userId === where.userId && row.workspaceId === where.workspaceId);
			if (!member) return null;
			if (where.workspace?.is?.deletedAt === null && db.workspaces.get(member.workspaceId)?.deletedAt) return null;
			return pick(member, select);
		},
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
			bridge.db.workspaces.set(workspaceId, { id: workspaceId, encrypted: true, deletedAt: null });
			bridge.db.members.push({ userId, workspaceId, role: 'OWNER' });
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
