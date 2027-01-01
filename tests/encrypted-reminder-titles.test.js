'use strict';

// Reminders on an encrypted workspace's notes (attack review T1b). A note's title is part of what's
// encrypted, but setting a reminder used to send it to the server, which kept it and put it in the
// push notification and the email subject. Now: the device never sends it, the server keeps none
// even if sent, and the notification says "An encrypted note" with no preview. The details screen's
// promise holds: the server knows when reminders are due, not what they say.
//
// Run individually:  node --test tests/encrypted-reminder-titles.test.js

require('ts-node/register/transpile-only');
const path = require('node:path');
const { Readable } = require('node:stream');
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const ALICE = '11111111-1111-4111-8111-111111111111';
const FAMILY = '22222222-2222-4222-8222-222222222222';
const PLAIN = '44444444-4444-4444-8444-444444444444';

// ── Server ──────────────────────────────────────────────────────────────────

const { createPushRouter } = require('../server/pushRouter');
const { loadReminderMetadata, createReminderNotificationPayload } = require('../server/pushService');

function fakePrisma() {
	const reminders = [];
	return {
		reminders,
		workspace: {
			findUnique: async ({ where }) => {
				if (where.id === FAMILY) return { encrypted: true, name: 'Family', systemKind: null };
				if (where.id === PLAIN) return { encrypted: false, name: 'Groceries', systemKind: null };
				return null;
			},
		},
		// Alice is in both workspaces: a reminder is only taken, and only read when it goes off, for a
		// note its person can open (tests/reminder-access.test.js).
		workspaceMember: {
			findFirst: async ({ where }) => (where.userId === ALICE && [FAMILY, PLAIN].includes(where.workspaceId) ? { role: 'OWNER' } : null),
		},
		noteCollaborator: { findFirst: async () => null },
		user: { findUnique: async () => ({ name: 'Alice', email: 'alice@example.test' }) },
		// No readable copy of an encrypted room exists on the server; an ordinary one has none here either.
		document: { findUnique: async () => null },
		noteReminder: {
			upsert: async ({ create, update }) => {
				reminders.push({ create, update });
				return create;
			},
		},
	};
}

function put(router, body) {
	return new Promise((resolve) => {
		const req = Readable.from([Buffer.from(JSON.stringify(body))]);
		Object.assign(req, {
			method: 'PUT',
			url: '/api/push/reminder',
			headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json' },
			auth: { userId: ALICE },
		});
		const res = {
			headersSent: false,
			setHeader() {},
			writeHead(status) { this.statusCode = status; this.headersSent = true; },
			end(data) { resolve({ status: this.statusCode, body: data ? JSON.parse(String(data)) : null }); },
		};
		router(req, res);
	});
}

describe('the server keeps no title for an encrypted note\u2019s reminder', () => {
	it('a title sent anyway (an older app, a hand-made request) is dropped', async () => {
		const prisma = fakePrisma();
		const router = createPushRouter({ prisma });
		const answer = await put(router, { docId: `${FAMILY}:n1`, noteId: 'n1', workspaceId: FAMILY, reminderAt: new Date(Date.now() + 3600_000).toISOString(), noteTitle: 'Surprise party for Mum', deviceId: 'phone' });
		assert.equal(answer.status, 200);
		assert.equal(prisma.reminders.length, 1);
		assert.equal(prisma.reminders[0].create.noteTitle, null);
		assert.equal(prisma.reminders[0].update.noteTitle, null);
	});

	it('an ordinary workspace\u2019s reminder keeps its title as before', async () => {
		const prisma = fakePrisma();
		const router = createPushRouter({ prisma });
		await put(router, { docId: `${PLAIN}:n2`, noteId: 'n2', workspaceId: PLAIN, reminderAt: new Date(Date.now() + 3600_000).toISOString(), noteTitle: 'Milk', deviceId: 'phone' });
		assert.equal(prisma.reminders[0].create.noteTitle, 'Milk');
	});

	it('the notification says what kind of note it is, with no preview, even if a title was stored before', async () => {
		const prisma = fakePrisma();
		const reminder = { userId: ALICE, docId: `${FAMILY}:n1`, noteId: 'n1', workspaceId: FAMILY, reminderAt: new Date(), noteTitle: 'Surprise party for Mum' };
		const metadata = await loadReminderMetadata(prisma, reminder);
		assert.equal(metadata.encrypted, true);
		const payload = createReminderNotificationPayload(reminder, { ...metadata, notePreviewText: 'balloons, cake' });
		const everything = JSON.stringify(payload);
		assert.equal(payload.title, 'An encrypted note');
		assert.doesNotMatch(everything, /Surprise party|balloons/, 'neither the old title nor any preview anywhere: push, email subject, text or HTML');
		assert.match(payload.emailSubject, /An encrypted note/);
	});

	it('an ordinary note\u2019s notification is unchanged', async () => {
		const prisma = fakePrisma();
		const reminder = { userId: ALICE, docId: `${PLAIN}:n2`, noteId: 'n2', workspaceId: PLAIN, reminderAt: new Date(), noteTitle: 'Milk' };
		const metadata = await loadReminderMetadata(prisma, reminder);
		const payload = createReminderNotificationPayload(reminder, { ...metadata, notePreviewText: 'two litres' });
		assert.equal(payload.title, 'Milk');
		assert.match(payload.body, /two litres/);
	});
});

// ── Device ──────────────────────────────────────────────────────────────────

const sent = [];
function standIn(relative, exports) {
	const filename = path.join(__dirname, '..', 'src', 'core', relative);
	require.cache[filename] = { id: filename, filename, loaded: true, exports };
}
// What the server lists back: an encrypted note's reminder with no title, as it now keeps none.
const serverLists = { reminders: [] };
standIn('network.ts', {
	__esModule: true,
	fetchWithTimeout: async (input, init = {}) => {
		sent.push({ url: String(input), body: init.body ? JSON.parse(init.body) : null });
		const answer = String(input).startsWith('/api/push/reminders') ? serverLists : {};
		return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
	},
});
const backing = new Map();
Object.defineProperty(globalThis, 'localStorage', {
	value: {
		getItem: (key) => (backing.has(key) ? backing.get(key) : null),
		setItem: (key, value) => backing.set(key, String(value)),
		removeItem: (key) => backing.delete(key),
		key: (index) => [...backing.keys()][index] ?? null,
		get length() { return backing.size; },
	},
	configurable: true,
	writable: true,
});
globalThis.window = {
	localStorage: globalThis.localStorage,
	navigator: { userAgent: 'node', onLine: true },
	location: { hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost' },
	matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
	dispatchEvent() {},
	addEventListener() {},
	removeEventListener() {},
};
globalThis.CustomEvent = globalThis.CustomEvent || class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
const set = require('../src/core/e2ee/encryptedWorkspaceSet.ts');
const { syncNoteReminder, fetchFiredReminders, fetchNoteReminderStates } = require('../src/core/pushApi.ts');
// The grid's snapshot module draws through components: their CSS module names stand for themselves.
const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};
standIn('debugLogger.ts', new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : () => undefined) }));
const { writeWorkspaceRenderSnapshot } = require('../src/core/workspaceRenderSnapshot.ts');

describe('the device never sends an encrypted note\u2019s title with its reminder', () => {
	beforeEach(() => {
		sent.length = 0;
		backing.clear();
		set.resetEncryptedWorkspaceSetForTests();
		set.setEncryptedWorkspaceOwner(ALICE);
		set.rememberEncryptedWorkspaces([FAMILY]);
	});

	it('an encrypted note: when, not what', async () => {
		await syncNoteReminder({ deviceId: 'phone', docId: `${FAMILY}:n1`, noteId: 'n1', workspaceId: FAMILY, reminderAt: '2027-01-01T09:00:00.000Z', noteTitle: 'Surprise party for Mum' });
		assert.equal(sent.length, 1);
		assert.equal('noteTitle' in sent[0].body, false);
		assert.equal(sent[0].body.reminderAt, '2027-01-01T09:00:00.000Z');
	});

	it('an ordinary note still sends its title', async () => {
		await syncNoteReminder({ deviceId: 'phone', docId: `${PLAIN}:n2`, noteId: 'n2', workspaceId: PLAIN, reminderAt: '2027-01-01T09:00:00.000Z', noteTitle: 'Milk' });
		assert.equal(sent[0].body.noteTitle, 'Milk');
	});

	it('the bell and the Inbox get the title back from this device\u2019s own copy, not "Untitled note"', async () => {
		// Through the grid's own writer, so the reader in reminderLocalTitles.ts can't drift from it.
		writeWorkspaceRenderSnapshot({
			workspaceId: FAMILY,
			orderedIds: ['n1'],
			notes: [{ id: 'n1', type: 'text', title: 'Surprise party for Mum', content: '', richContent: null, checklistItems: [], createdAt: 1, updatedAt: 1 }],
		});
		assert.equal(backing.size > 0, true, 'the snapshot was written');
		serverLists.reminders = [
			{ id: 'r1', docId: `${FAMILY}:n1`, noteId: 'n1', workspaceId: FAMILY, noteTitle: null, reminderAt: '2027-01-01T09:00:00.000Z', firedAt: null },
			{ id: 'r2', docId: `${FAMILY}:gone`, noteId: 'gone', workspaceId: FAMILY, noteTitle: null, reminderAt: '2027-01-01T09:00:00.000Z', firedAt: null },
			{ id: 'r3', docId: `${PLAIN}:n2`, noteId: 'n2', workspaceId: PLAIN, noteTitle: 'Milk', reminderAt: '2027-01-01T09:00:00.000Z', firedAt: null },
		];
		const fired = await fetchFiredReminders();
		assert.deepEqual(fired.reminders.map((reminder) => reminder.noteTitle), ['Surprise party for Mum', null, 'Milk']);
		const states = await fetchNoteReminderStates();
		assert.equal(states.reminders[0].noteTitle, 'Surprise party for Mum');
		assert.equal(sent.some((request) => JSON.stringify(request.body || '').includes('Surprise')), false, 'and nothing was sent with it');
	});
});
