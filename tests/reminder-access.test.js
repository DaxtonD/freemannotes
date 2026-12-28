'use strict';

// A reminder reads the note when it goes off: a preview of the text and the workspace's name, in the
// push and in the email. So setting one has to be limited to notes the person can open, and the
// check has to be made again when it goes off, because access can be taken away in between.
//
// Run individually:  node --test tests/reminder-access.test.js

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const Y = require('yjs');

const { canonicalUuid } = require('../server/canonicalUuid');
const { createPushRouter } = require('../server/pushRouter');
const { loadReminderMetadata, createReminderNotificationPayload } = require('../server/pushService');

const SECRET_TEXT = 'Surprise party for Kael, Saturday at 7, his sister has the key';

function noteState(title, content) {
	const doc = new Y.Doc();
	doc.getMap('metadata').set('type', 'text');
	doc.getText('title').insert(0, title);
	doc.getText('content').insert(0, content);
	const state = Buffer.from(Y.encodeStateAsUpdate(doc));
	doc.destroy();
	return state;
}

/**
 * Just enough of Prisma for the reminder route and the reminder's wording. Fresh ids per world,
 * because workspaceAccess caches memberships for the life of the process.
 */
function makeWorld() {
	const world = {
		memberships: [], // [userId, workspaceId, role]
		collaborators: [], // { docId, userId, role, revokedAt }
		workspaces: new Map(), // id -> { name, systemKind }
		users: new Map(), // id -> { name, email, disabled }
		documents: new Map(), // docId -> state
		reminders: [],
		documentReads: 0,
	};
	world.prisma = {
		workspaceMember: {
			// UUID columns: Prisma finds the row whatever the id's spelling, so this does too.
			findFirst: async ({ where }) => {
				const hit = world.memberships.find(([u, w]) => canonicalUuid(u) === canonicalUuid(where.userId) && canonicalUuid(w) === canonicalUuid(where.workspaceId));
				return hit ? { role: hit[2] } : null;
			},
		},
		noteCollaborator: {
			// Revoked rows are only left out when the query asks.
			findFirst: async ({ where }) =>
				world.collaborators.find((row) => row.docId === where.docId && row.userId === where.userId && (!('revokedAt' in where) || row.revokedAt == null)) ?? null,
		},
		workspace: { findUnique: async ({ where }) => world.workspaces.get(where.id) ?? null },
		user: { findUnique: async ({ where }) => world.users.get(where.id) ?? null },
		document: {
			findUnique: async ({ where }) => {
				world.documentReads += 1;
				const state = world.documents.get(where.docId);
				return state ? { state } : null;
			},
		},
		noteReminder: {
			upsert: async ({ where, create, update }) => {
				const at = world.reminders.findIndex((r) => r.userId === where.userId_docId.userId && r.docId === where.userId_docId.docId);
				if (at >= 0) world.reminders[at] = { ...world.reminders[at], ...update };
				else world.reminders.push({ ...create });
				return {};
			},
			deleteMany: async ({ where }) => {
				const before = world.reminders.length;
				world.reminders = world.reminders.filter((r) => !(r.userId === where.userId && r.docId === where.docId));
				return { count: before - world.reminders.length };
			},
		},
	};
	world.person = (name, { disabled = false } = {}) => {
		const id = randomUUID();
		world.users.set(id, { name, email: `${name.toLowerCase()}@example.test`, disabled });
		return id;
	};
	world.workspace = (name) => {
		const id = randomUUID();
		world.workspaces.set(id, { name, systemKind: null });
		return id;
	};
	world.join = (userId, workspaceId, role = 'EDITOR') => world.memberships.push([userId, workspaceId, role]);
	world.leave = (userId, workspaceId) => {
		world.memberships = world.memberships.filter(([u, w]) => !(u === userId && w === workspaceId));
	};
	return world;
}

/** PUT /api/push/reminder through the real router. */
async function putReminder(world, userId, body) {
	const router = createPushRouter({ prisma: world.prisma, redis: null });
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	Object.assign(req, {
		method: 'PUT',
		url: '/api/push/reminder',
		headers: { host: 'app.test', origin: 'http://app.test', 'content-type': 'application/json' },
		auth: { userId },
		socket: {},
	});
	return new Promise((resolve) => {
		const res = {
			statusCode: 0,
			headersSent: false,
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(text) {
				resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null });
			},
		};
		assert.equal(router(req, res), true);
	});
}

const DUE = '2027-01-04T09:00:00.000Z';

let world;
let alice; // owns the Family workspace and its note
let family;
let docId;
beforeEach(() => {
	world = makeWorld();
	alice = world.person('Alice');
	family = world.workspace('Family');
	world.join(alice, family, 'OWNER');
	docId = `${family}:${randomUUID()}`;
	world.documents.set(docId, noteState('Kael', SECRET_TEXT));
});

describe('setting a reminder', () => {
	it('works on a note in your own workspace, filed under it', async () => {
		const result = await putReminder(world, alice, { docId, noteId: docId.split(':')[1], workspaceId: family, reminderAt: DUE, noteTitle: 'Kael' });
		assert.equal(result.status, 200);
		assert.equal(world.reminders.length, 1);
		assert.equal(world.reminders[0].workspaceId, family);
	});

	it('works on a note shared with you, filed under your own workspace', async () => {
		const bob = world.person('Bob');
		const bobsOwn = world.workspace('Personal');
		world.join(bob, bobsOwn, 'OWNER');
		world.collaborators.push({ docId, userId: bob, role: 'VIEWER', revokedAt: null });
		const result = await putReminder(world, bob, { docId, noteId: 'n', workspaceId: bobsOwn, reminderAt: DUE });
		assert.equal(result.status, 200);
		assert.equal(world.reminders[0].workspaceId, bobsOwn);
	});

	it('is refused on a note you were never given, and nothing is kept', async () => {
		const mallory = world.person('Mallory');
		const own = world.workspace('Personal');
		world.join(mallory, own, 'OWNER');
		const result = await putReminder(world, mallory, { docId, noteId: 'n', workspaceId: own, reminderAt: DUE });
		assert.equal(result.status, 404);
		assert.equal(result.body.code, 'REMINDER_REFUSED');
		assert.equal(world.reminders.length, 0);
	});

	it('is refused once you have been taken off the note, or out of its workspace', async () => {
		const bob = world.person('Bob');
		const own = world.workspace('Personal');
		world.join(bob, own, 'OWNER');
		world.collaborators.push({ docId, userId: bob, role: 'EDITOR', revokedAt: new Date() });
		const revoked = await putReminder(world, bob, { docId, noteId: 'n', workspaceId: own, reminderAt: DUE });
		assert.equal(revoked.status, 404);
		assert.equal(revoked.body.code, 'REMINDER_REFUSED');

		const carol = world.person('Carol');
		world.join(carol, family, 'EDITOR');
		world.leave(carol, family);
		const removed = await putReminder(world, carol, { docId, noteId: 'n', workspaceId: family, reminderAt: DUE });
		assert.equal(removed.status, 404);
		assert.equal(world.reminders.length, 0);
	});

	it('is refused when filed under a workspace you are not in', async () => {
		const elsewhere = world.workspace('Not yours');
		const result = await putReminder(world, alice, { docId, noteId: 'n', workspaceId: elsewhere, reminderAt: DUE });
		assert.equal(result.status, 400);
		assert.equal(result.body.code, 'REMINDER_REFUSED');
		assert.equal(world.reminders.length, 0);
	});

	it('with no workspace sent, takes the note\'s own only for a member of it', async () => {
		const member = await putReminder(world, alice, { docId, noteId: 'n', reminderAt: DUE });
		assert.equal(member.status, 200);
		assert.equal(world.reminders[0].workspaceId, family);

		const bob = world.person('Bob');
		world.collaborators.push({ docId, userId: bob, role: 'VIEWER', revokedAt: null });
		const collaborator = await putReminder(world, bob, { docId, noteId: 'n', reminderAt: DUE });
		assert.equal(collaborator.status, 400);
		assert.equal(collaborator.body.code, 'REMINDER_REFUSED');
	});

	it('is refused for a room that spells its workspace differently', async () => {
		const shouted = `${family.toUpperCase()}:${docId.split(':')[1]}`;
		const result = await putReminder(world, alice, { docId: shouted, noteId: 'n', workspaceId: family, reminderAt: DUE });
		assert.equal(result.status, 404);
		assert.equal(result.body.code, 'REMINDER_REFUSED');
	});

	it('can always be cleared, access or not: it is your own reminder', async () => {
		const bob = world.person('Bob');
		world.reminders.push({ userId: bob, docId, workspaceId: family, noteId: 'n', reminderAt: new Date(DUE) });
		const result = await putReminder(world, bob, { docId, noteId: 'n', workspaceId: family, reminderAt: null });
		assert.equal(result.status, 200);
		assert.equal(world.reminders.length, 0);
	});
});

describe('when a reminder goes off', () => {
	function reminderFor(userId, workspaceId) {
		return { userId, docId, noteId: docId.split(':')[1], workspaceId, reminderAt: new Date(DUE), noteTitle: 'Kael', deviceId: 'd' };
	}
	function everythingSaid(payload) {
		return [payload.title, payload.body, payload.emailSubject, payload.emailText, payload.emailHtml, JSON.stringify(payload.data)].join('\n');
	}

	it('says what is in the note and where, for someone who can still open it', async () => {
		const reminder = reminderFor(alice, family);
		const payload = createReminderNotificationPayload(reminder, await loadReminderMetadata(world.prisma, reminder));
		const said = everythingSaid(payload);
		assert.match(said, /Surprise party for Kael/);
		assert.match(payload.body, /Workspace: Family/);
		assert.match(payload.emailHtml, /ready for your attention in Family\./);
		assert.doesNotMatch(said, /no longer have access/);
	});

	it('reads nothing from the note for a collaborator taken off it since, and says why', async () => {
		const bob = world.person('Bob');
		const own = world.workspace('Bob\'s place');
		world.join(bob, own, 'OWNER');
		world.collaborators.push({ docId, userId: bob, role: 'EDITOR', revokedAt: new Date() });
		const reminder = reminderFor(bob, own);
		const readsBefore = world.documentReads;
		const payload = createReminderNotificationPayload(reminder, await loadReminderMetadata(world.prisma, reminder));
		const said = everythingSaid(payload);
		assert.equal(world.documentReads, readsBefore, 'the note itself is never read');
		assert.doesNotMatch(said, /Surprise party/);
		assert.doesNotMatch(said, /Bob's place|Family/, 'no workspace named');
		assert.match(payload.body, /You no longer have access to this note\./);
		assert.match(payload.emailText, /You no longer have access to this note\./);
		assert.match(payload.emailHtml, /You no longer have access to this note\./);
		assert.equal(payload.title, 'Kael', 'their own title for their own reminder');
	});

	it('reads nothing for someone removed from the workspace since', async () => {
		const carol = world.person('Carol');
		world.join(carol, family, 'EDITOR');
		const reminder = reminderFor(carol, family);
		world.leave(carol, family);
		const payload = createReminderNotificationPayload(reminder, await loadReminderMetadata(world.prisma, reminder));
		const said = everythingSaid(payload);
		assert.doesNotMatch(said, /Surprise party/);
		assert.doesNotMatch(said, /Family/);
		assert.match(payload.body, /no longer have access/);
	});

	it('reads nothing for a disabled account', async () => {
		const dave = world.person('Dave', { disabled: true });
		world.join(dave, family, 'EDITOR');
		const reminder = reminderFor(dave, family);
		const payload = createReminderNotificationPayload(reminder, await loadReminderMetadata(world.prisma, reminder));
		assert.doesNotMatch(everythingSaid(payload), /Surprise party/);
	});

	it('names no workspace a reminder was filed under that is not theirs (set before this check)', async () => {
		const elsewhere = world.workspace('Not yours');
		const reminder = reminderFor(alice, elsewhere);
		const payload = createReminderNotificationPayload(reminder, await loadReminderMetadata(world.prisma, reminder));
		const said = everythingSaid(payload);
		assert.doesNotMatch(said, /Not yours/);
		assert.doesNotMatch(payload.body, /Workspace:/);
		assert.match(payload.emailHtml, /ready for your attention\./);
		assert.match(said, /Surprise party/, 'the note is still theirs to read');
	});
});

describe('the app, when the server refuses a reminder', () => {
	require('ts-node/register/transpile-only');
	// network.ts brings debugLogger.ts, which won't load under ts-node: fetch is all pushApi needs.
	const networkPath = require.resolve(path.join(__dirname, '..', 'src', 'core', 'network.ts'));
	require.cache[networkPath] = {
		id: networkPath,
		filename: networkPath,
		loaded: true,
		exports: { fetchWithTimeout: (input, init) => globalThis.fetch(input, init) },
	};
	const { syncNoteReminder, ReminderRefusedError } = require('../src/core/pushApi.ts');
	const opts = { deviceId: 'd', docId: 'w:n', noteId: 'n', workspaceId: 'w', reminderAt: DUE };
	const realFetch = globalThis.fetch;
	const answer = (status, body) => {
		globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
	};

	it('tells a refusal apart by its code, so the queue can drop it', async (t) => {
		t.after(() => { globalThis.fetch = realFetch; });
		answer(404, { error: 'Note not found', code: 'REMINDER_REFUSED' });
		await assert.rejects(syncNoteReminder(opts), (error) => error instanceof ReminderRefusedError);
		answer(400, { error: 'Not a workspace you are in', code: 'REMINDER_REFUSED' });
		await assert.rejects(syncNoteReminder(opts), (error) => error instanceof ReminderRefusedError);
	});

	it('treats anything else as a failure worth retrying', async (t) => {
		t.after(() => { globalThis.fetch = realFetch; });
		for (const [status, body] of [[404, { error: 'Not found' }], [500, { error: 'Internal server error' }], [401, { error: 'Authentication required' }]]) {
			answer(status, body);
			await assert.rejects(syncNoteReminder(opts), (error) => !(error instanceof ReminderRefusedError) && error instanceof Error);
		}
		answer(200, { ok: true });
		await syncNoteReminder(opts);
	});
});
