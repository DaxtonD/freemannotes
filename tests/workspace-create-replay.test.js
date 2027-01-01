'use strict';

// A workspace made while the server couldn't be reached is queued on the device with an id it chose
// itself, and sent again later. If the first try got through and only its answer was lost (a slow
// link, a timeout), the replay asks for a workspace that already exists, with the same name. That
// must hand back the same workspace, not refuse it as a name clash: the replay queue stops at its
// first failure, so a refusal here would block every rename and delete queued behind it, for good.
//
// Run individually:  node --test tests/workspace-create-replay.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { createWorkspaceRouter } = require('../server/workspaceRouter');

function makeWorld(existing = []) {
	// encrypted defaults to false, as the column does: a replay must ask for what it asked for first.
	const rows = new Map(existing.map((ws) => [ws.id, { systemKind: null, deletedAt: null, encrypted: false, createdAt: new Date(), updatedAt: new Date(), ...ws }]));
	const members = [];
	const pick = (row, select) => (row && select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row ?? null);
	const prisma = {
		rows,
		members,
		workspace: {
			findUnique: async ({ where, select }) => pick(rows.get(where.id), select),
			// Only the name check asks this: live rows, case-insensitive, one owner's, optionally leaving one id out.
			findFirst: async ({ where, select }) => {
				const wanted = String(where.name?.equals ?? '').toLowerCase();
				for (const row of rows.values()) {
					if (row.deletedAt !== null) continue;
					if (where.ownerUserId !== undefined && row.ownerUserId !== where.ownerUserId) continue;
					if (where.id?.not && row.id === where.id.not) continue;
					if (row.name.toLowerCase() === wanted) return pick(row, select);
				}
				return null;
			},
			update: async ({ where, data, select }) => {
				const row = rows.get(where.id);
				for (const other of rows.values()) {
					if (other !== row && other.ownerUserId === row.ownerUserId && other.name === data.name) {
						throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
					}
				}
				Object.assign(row, data);
				return pick(row, select);
			},
			create: async ({ data, select }) => {
				const id = data.id || randomUUID();
				if (rows.has(id)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
				// The database's own rule: unique per owner (migration 20261227120000).
				for (const other of rows.values()) {
					if (other.ownerUserId === data.ownerUserId && other.name === data.name) {
						throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
					}
				}
				const row = { id, name: data.name, ownerUserId: data.ownerUserId, systemKind: null, deletedAt: null, encrypted: data.encrypted === true, createdAt: new Date(), updatedAt: new Date() };
				rows.set(id, row);
				return pick(row, select);
			},
		},
		workspaceMember: {
			// The rename route's role check: the members listed in the world, by workspace.
			findFirst: async ({ where }) => members.find((m) => m.userId === where.userId && m.workspaceId === where.workspaceId) ?? null,
			findMany: async ({ where }) => members.filter((m) => m.workspaceId === where.workspaceId),
			create: async ({ data }) => {
				members.push(data);
				return data;
			},
			upsert: async ({ create }) => {
				if (!members.some((m) => m.userId === create.userId && m.workspaceId === create.workspaceId)) members.push(create);
				return create;
			},
		},
	};
	prisma.$transaction = async (work) => work(prisma);
	return prisma;
}

function send(router, { userId, body, method = 'POST', url = '/api/workspaces' }) {
	return new Promise((resolve) => {
		const req = Readable.from([Buffer.from(JSON.stringify(body))]);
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

describe('replaying a workspace create', () => {
	it('hands back the same workspace when the first try got through', async () => {
		const owner = randomUUID();
		const id = randomUUID();
		const prisma = makeWorld();
		const router = createWorkspaceRouter({ prisma });

		const first = await send(router, { userId: owner, body: { id, name: 'Groceries' } });
		assert.equal(first.status, 201);
		assert.equal(first.body.workspace.id, id);

		const replay = await send(router, { userId: owner, body: { id, name: 'Groceries' } });
		assert.equal(replay.status, 201, 'the replay finds its own workspace, not a clash');
		assert.equal(replay.body.workspace.id, id);
		assert.equal(prisma.rows.size, 1, 'no second workspace');
	});

	it('still refuses a second workspace of yours with the same name', async () => {
		const owner = randomUUID();
		const prisma = makeWorld([{ id: randomUUID(), name: 'Groceries', ownerUserId: owner }]);
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: owner, body: { id: randomUUID(), name: 'groceries' } });
		assert.equal(answer.status, 409);
		assert.equal(prisma.rows.size, 1);
	});

	it("doesn't hand anyone a workspace that isn't theirs by asking for its id", async () => {
		const theirs = { id: randomUUID(), name: 'Private', ownerUserId: randomUUID() };
		const prisma = makeWorld([theirs]);
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: theirs.id, name: 'Private' } });
		assert.equal(answer.status, 409);
		assert.equal(prisma.members.length, 0, 'nobody was made a member of it');
		assert.equal(prisma.rows.get(theirs.id).ownerUserId, theirs.ownerUserId);
	});

	it('refuses a name that is too long, as renaming does', async () => {
		const prisma = makeWorld();
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: randomUUID(), name: 'x'.repeat(121) } });
		assert.equal(answer.status, 400);
		assert.equal(prisma.rows.size, 0);
	});
});

// Names are unique per owner: two people can each have a "Groceries".
describe('workspace names are per owner', () => {
	it('lets two people make workspaces with the same name', async () => {
		const prisma = makeWorld([{ id: randomUUID(), name: 'Groceries', ownerUserId: randomUUID() }]);
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: randomUUID(), name: 'Groceries' } });
		assert.equal(answer.status, 201);
		assert.equal(prisma.rows.size, 2);
	});

	it("lets you rename yours to a name only somebody else uses", async () => {
		const me = randomUUID();
		const mine = { id: randomUUID(), name: 'Shopping', ownerUserId: me };
		const prisma = makeWorld([mine, { id: randomUUID(), name: 'Groceries', ownerUserId: randomUUID() }]);
		prisma.members.push({ userId: me, workspaceId: mine.id, role: 'OWNER' });
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { method: 'PATCH', url: `/api/workspaces/${mine.id}`, userId: me, body: { name: 'Groceries' } });
		assert.equal(answer.status, 200);
		assert.equal(prisma.rows.get(mine.id).name, 'Groceries');
	});

	it("an admin's rename is checked against the owner's workspaces, not the admin's", async () => {
		const owner = randomUUID();
		const admin = randomUUID();
		const family = { id: randomUUID(), name: 'Family', ownerUserId: owner };
		const prisma = makeWorld([
			family,
			{ id: randomUUID(), name: 'Holidays', ownerUserId: owner },
			{ id: randomUUID(), name: 'Camping', ownerUserId: admin },
		]);
		prisma.members.push({ userId: admin, workspaceId: family.id, role: 'ADMIN' });
		const router = createWorkspaceRouter({ prisma });
		const clash = await send(router, { method: 'PATCH', url: `/api/workspaces/${family.id}`, userId: admin, body: { name: 'holidays' } });
		assert.equal(clash.status, 409, "the owner already has a Holidays");
		const fine = await send(router, { method: 'PATCH', url: `/api/workspaces/${family.id}`, userId: admin, body: { name: 'Camping' } });
		assert.equal(fine.status, 200, "the admin's own Camping is no clash for the owner's workspace");
	});
});

// Encryption isn't finished, so a server only makes NEW encrypted workspaces when ENCRYPTED_WORKSPACES
// says so (server/encryptionSwitch.js). Off never takes anything away: a replay of one made while it
// was on still finds its workspace.
describe('the encrypted-workspaces switch', () => {
	const { isEncryptedCreationEnabled } = require('../server/encryptionSwitch');
	const { randomBytes } = require('node:crypto');
	const blob = (n) => randomBytes(n).toString('base64url');
	// A later encrypted workspace's keys (the person has an identity and this device already).
	const e2ee = () => ({ workspaceKey: { forDevice: blob(1250), forRecovery: blob(80) }, deviceKeyId: randomBytes(16).toString('hex'), recoveryGeneration: 0 });
	/** The few key tables writeWorkspaceKeys touches for someone already set up. */
	function withKeyTables(prisma) {
		prisma.keys = [];
		prisma.e2eeIdentity = { findUnique: async () => ({ identityPublicKey: Buffer.alloc(32) }), updateMany: async () => ({ count: 1 }) };
		prisma.e2eeDevice = { findUnique: async () => ({ revokedAt: null }) };
		prisma.e2eeWorkspaceKey = { findUnique: async () => null, create: async ({ data }) => { prisma.keys.push(data); return data; } };
		return prisma;
	}
	async function withSwitch(value, run) {
		const before = process.env.ENCRYPTED_WORKSPACES;
		if (value === undefined) delete process.env.ENCRYPTED_WORKSPACES;
		else process.env.ENCRYPTED_WORKSPACES = value;
		try {
			await run();
		} finally {
			if (before === undefined) delete process.env.ENCRYPTED_WORKSPACES;
			else process.env.ENCRYPTED_WORKSPACES = before;
		}
	}

	it('is off unless it says 1, true, on or yes', () => {
		for (const on of ['1', 'true', 'on', 'yes', 'ON', ' True ']) assert.equal(isEncryptedCreationEnabled({ ENCRYPTED_WORKSPACES: on }), true, on);
		for (const off of [undefined, '', '0', 'false', 'off', 'no', 'enabled', 'onn']) assert.equal(isEncryptedCreationEnabled({ ENCRYPTED_WORKSPACES: off }), false, String(off));
	});

	it('off: a new encrypted workspace is refused, and nothing of it is kept', () => withSwitch(undefined, async () => {
		const prisma = withKeyTables(makeWorld());
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: randomUUID(), name: 'Family', encrypted: true, e2ee: e2ee() } });
		assert.equal(answer.status, 409);
		assert.equal(answer.body.code, 'ENCRYPTION_OFF');
		assert.equal(prisma.rows.size, 0);
		assert.equal(prisma.members.length, 0);
		assert.equal(prisma.keys.length, 0);
	}));

	it('off: an ordinary workspace is made as always', () => withSwitch('0', async () => {
		const prisma = makeWorld();
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: randomUUID(), name: 'Groceries' } });
		assert.equal(answer.status, 201);
		assert.equal(answer.body.workspace.encrypted, false);
	}));

	it('off: a replay of one made while it was on still finds its workspace', () => withSwitch(undefined, async () => {
		const owner = randomUUID();
		const id = randomUUID();
		const prisma = withKeyTables(makeWorld([{ id, name: 'Family', ownerUserId: owner, encrypted: true }]));
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: owner, body: { id, name: 'Family', encrypted: true, e2ee: e2ee() } });
		assert.equal(answer.status, 201, `got ${answer.body && answer.body.code}`);
		assert.equal(answer.body.workspace.id, id);
		assert.equal(prisma.rows.size, 1);
	}));

	it('on: a new encrypted workspace is made, with its keys', () => withSwitch('on', async () => {
		const prisma = withKeyTables(makeWorld());
		const router = createWorkspaceRouter({ prisma });
		const answer = await send(router, { userId: randomUUID(), body: { id: randomUUID(), name: 'Family', encrypted: true, e2ee: e2ee() } });
		assert.equal(answer.status, 201, `got ${answer.body && answer.body.code}`);
		assert.equal(answer.body.workspace.encrypted, true);
		assert.equal(prisma.keys.length, 2, "this device's copy and the recovery copy");
	}));

	it('the app is told, and offers the switch only when the server says so', () => {
		const fs = require('node:fs');
		const path = require('node:path');
		const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
		assert.ok(read('server', 'noteMediaRouter.js').includes('encryptedWorkspaces: isEncryptedCreationEnabled(),'), '/api/config carries it');
		const config = read('src', 'core', 'instanceConfig.ts');
		assert.ok(config.includes('encryptedWorkspaces: false,'), 'off until the server says otherwise');
		const window = read('src', 'components', 'Workspaces', 'WorkspaceSwitcherModal.tsx');
		assert.ok(window.includes('{encryptionOffered ? ('), 'the switch is drawn only when offered');
		assert.ok(window.includes('if (encryptOn && encryptionOffered) void continueEncrypted();'), 'and Make only goes encrypted when offered');
	});
});
