'use strict';

// Personal can't be renamed or deleted, whatever sends the request (server/workspaceRouter.js). The
// server knows Personal only by its name, "Personal (<owner's id>)": renamed, it would look like any
// other workspace, and the next request could delete it with everything in it. The app's window
// already hid both; this makes the server agree.
//
// Run individually:  node --test tests/workspace-personal-protection.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { createWorkspaceRouter, isPersonalWorkspaceRow } = require('../server/workspaceRouter');

function makeWorld(workspaces) {
	const rows = new Map(workspaces.map((ws) => [ws.id, { systemKind: null, deletedAt: null, ...ws }]));
	const changed = [];
	const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row ?? null);
	const prisma = {
		changed,
		workspaceMember: {
			// Everyone asking owns the workspace: the refusal under test isn't about roles.
			findFirst: async ({ where }) => (rows.get(where.workspaceId)?.ownerUserId === where.userId ? { role: 'OWNER' } : null),
		},
		workspace: {
			findUnique: async ({ where, select }) => pick(rows.get(where.id), select),
			findFirst: async ({ where, select }) => {
				const row = rows.get(where.id);
				return row && row.deletedAt === null ? pick(row, select) : null;
			},
			update: async ({ where, data }) => {
				changed.push({ id: where.id, data });
				return { ...rows.get(where.id), ...data };
			},
		},
	};
	prisma.$transaction = async (work) => work(prisma);
	return prisma;
}

function send(router, { method, url, userId, body }) {
	return new Promise((resolve) => {
		const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
		// Same origin, as the app's own requests are (changes from anywhere else are refused first).
		Object.assign(req, { method, url, headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' }, auth: { userId } });
		const res = {
			headersSent: false,
			statusCode: 0,
			setHeader() {},
			getHeader() {},
			writeHead(status) {
				this.statusCode = status;
			},
			end(text) {
				resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null });
			},
		};
		assert.equal(router(req, res), true);
	});
}

describe("Personal can't be renamed or deleted", () => {
	it('recognises Personal by its name and owner, and nothing else', () => {
		const owner = randomUUID();
		assert.equal(isPersonalWorkspaceRow({ name: `Personal (${owner})`, ownerUserId: owner }), true);
		assert.equal(isPersonalWorkspaceRow({ name: `personal (${owner.toUpperCase()})`, ownerUserId: owner }), true);
		// Somebody else's id in the name, a workspace merely called Personal, or Shared With Me.
		assert.equal(isPersonalWorkspaceRow({ name: `Personal (${randomUUID()})`, ownerUserId: owner }), false);
		assert.equal(isPersonalWorkspaceRow({ name: 'Personal stuff', ownerUserId: owner }), false);
		assert.equal(isPersonalWorkspaceRow({ name: `Personal (${owner})`, ownerUserId: owner, systemKind: 'SHARED_WITH_ME' }), false);
		assert.equal(isPersonalWorkspaceRow(null), false);
	});

	it('refuses to rename it, and changes nothing', async () => {
		const owner = randomUUID();
		const personal = { id: randomUUID(), name: `Personal (${owner})`, ownerUserId: owner };
		const prisma = makeWorld([personal]);
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { method: 'PATCH', url: `/api/workspaces/${personal.id}`, userId: owner, body: { name: 'Mine now' } });
		assert.equal(answer.status, 400);
		assert.match(answer.body.error, /Personal/);
		assert.deepEqual(prisma.changed, []);
	});

	it('refuses to delete it, and changes nothing', async () => {
		const owner = randomUUID();
		const personal = { id: randomUUID(), name: `Personal (${owner})`, ownerUserId: owner };
		const prisma = makeWorld([personal]);
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { method: 'DELETE', url: `/api/workspaces/${personal.id}`, userId: owner, body: { deviceId: 'd' } });
		assert.equal(answer.status, 400);
		assert.match(answer.body.error, /Personal/);
		assert.deepEqual(prisma.changed, []);
	});
});
