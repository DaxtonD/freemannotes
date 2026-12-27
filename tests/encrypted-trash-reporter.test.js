'use strict';

// Telling the server about trash in an encrypted workspace (src/core/e2ee/encryptedTrashReporter.ts).
// Offline-first: what can't be sent waits, the latest state per note, and nothing is lost when the
// note changes again while a send is on its way.
//
// Run individually:  node --test tests/encrypted-trash-reporter.test.js

require('ts-node/register/transpile-only');

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// src/core/network.ts loads the debug logger, which only loads in a browser; plain fetch stands in.
const networkPath = path.join(__dirname, '..', 'src', 'core', 'network.ts');
require.cache[networkPath] = { id: networkPath, filename: networkPath, loaded: true, exports: { fetchWithTimeout: (input, init = {}) => globalThis.fetch(input, init) } };

const reporter = require('../src/core/e2ee/encryptedTrashReporter.ts');

let realFetch;
let sent;
let respond;

beforeEach(() => {
	const store = new Map();
	globalThis.localStorage = {
		getItem: (key) => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => store.set(key, String(value)),
		removeItem: (key) => store.delete(key),
	};
	realFetch = globalThis.fetch;
	sent = [];
	respond = async () => new Response('{}', { status: 200 });
	globalThis.fetch = async (url, init = {}) => {
		sent.push({ url, body: init.body ? JSON.parse(init.body) : null });
		return respond();
	};
});

afterEach(() => {
	globalThis.fetch = realFetch;
	delete globalThis.localStorage;
});

describe('reporting trash in an encrypted workspace', () => {
	it('sends the room and a yes or no, and keeps nothing once the server has it', async () => {
		const user = randomUUID();
		reporter.reportEncryptedTrash(user, 'ws:note-1', true);
		await reporter.flushEncryptedTrash(user);
		assert.deepEqual(sent, [{ url: '/api/e2ee/trash', body: { room: 'ws:note-1', trashed: true } }]);
		assert.equal(reporter.hasPendingEncryptedTrash(user), false);
	});

	it('waits while the server is out of reach, then sends only the latest state', async () => {
		const user = randomUUID();
		globalThis.fetch = async () => {
			throw new TypeError('Failed to fetch');
		};
		reporter.reportEncryptedTrash(user, 'ws:note-1', true);
		reporter.reportEncryptedTrash(user, 'ws:note-1', false);
		await reporter.flushEncryptedTrash(user);
		// The second report queued another try behind the first; let it fail too before the network returns.
		await new Promise((resolve) => setTimeout(resolve, 0));
		await reporter.flushEncryptedTrash(user);
		assert.equal(reporter.hasPendingEncryptedTrash(user), true);

		globalThis.fetch = async (url, init) => {
			sent.push({ url, body: JSON.parse(init.body) });
			return new Response('{}', { status: 200 });
		};
		await reporter.flushEncryptedTrash(user);
		assert.deepEqual(sent.map((entry) => entry.body), [{ room: 'ws:note-1', trashed: false }]);
		assert.equal(reporter.hasPendingEncryptedTrash(user), false);
	});

	it('drops what will never be accepted, and keeps what might be later', async () => {
		const user = randomUUID();
		for (const status of [400, 403, 409, 410]) {
			respond = async () => new Response('{}', { status });
			reporter.reportEncryptedTrash(user, `ws:${status}`, true);
			await reporter.flushEncryptedTrash(user);
			assert.equal(reporter.hasPendingEncryptedTrash(user), false, String(status));
		}
		for (const status of [401, 500, 503]) {
			respond = async () => new Response('{}', { status });
			reporter.reportEncryptedTrash(user, `ws:${status}`, true);
			await reporter.flushEncryptedTrash(user);
			assert.equal(reporter.hasPendingEncryptedTrash(user), true, String(status));
			// Tidy for the next status.
			respond = async () => new Response('{}', { status: 200 });
			await reporter.flushEncryptedTrash(user);
		}
	});

	it("doesn't lose a change made while a send is on its way", async () => {
		const user = randomUUID();
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		respond = async () => {
			await gate;
			return new Response('{}', { status: 200 });
		};
		reporter.reportEncryptedTrash(user, 'ws:note-1', true);
		// Restored while "trashed" is still in flight.
		reporter.reportEncryptedTrash(user, 'ws:note-1', false);
		release();
		await reporter.flushEncryptedTrash(user);
		await reporter.flushEncryptedTrash(user);
		assert.deepEqual(sent.map((entry) => entry.body.trashed), [true, false]);
		assert.equal(reporter.hasPendingEncryptedTrash(user), false);
	});

	it('corrects the server from this device, both ways, and never from a copy that has not loaded', () => {
		const { trashDifferences } = require('../src/core/e2ee/encryptedTrashReconcile.ts');
		const server = new Set(['ws:restored-here', 'ws:both-trashed', 'ws:not-loaded']);
		const local = [
			{ room: 'ws:restored-here', trashed: false },
			{ room: 'ws:both-trashed', trashed: true },
			{ room: 'ws:trashed-here', trashed: true },
			{ room: 'ws:live', trashed: false },
			// An empty stub reads as "not trashed": it must not "restore" anything.
			{ room: 'ws:not-loaded', trashed: null },
		];
		assert.deepEqual(trashDifferences(server, local), [
			{ room: 'ws:restored-here', trashed: false },
			{ room: 'ws:trashed-here', trashed: true },
		]);
	});

	it('reports the differences it finds, and nothing when the server cannot be asked', async () => {
		const { reconcileEncryptedTrash } = require('../src/core/e2ee/encryptedTrashReconcile.ts');
		const user = randomUUID();
		respond = async () => new Response(JSON.stringify({ trashed: [{ room: 'ws:a', trashedAt: '2026-12-01T00:00:00.000Z' }] }), { status: 200 });
		const readLocal = async () => [{ room: 'ws:a', trashed: false }];
		assert.equal(await reconcileEncryptedTrash({ userId: user, workspaceId: 'ws', readLocal }), 1);
		await reporter.flushEncryptedTrash(user);
		assert.deepEqual(sent.find((entry) => entry.url === '/api/e2ee/trash')?.body, { room: 'ws:a', trashed: false });

		respond = async () => new Response('{}', { status: 503 });
		assert.equal(await reconcileEncryptedTrash({ userId: randomUUID(), workspaceId: 'ws', readLocal }), 0);
	});

	it("keeps each person's waiting changes to themselves", async () => {
		const alice = randomUUID();
		const bob = randomUUID();
		globalThis.fetch = async () => {
			throw new TypeError('offline');
		};
		reporter.reportEncryptedTrash(alice, 'ws:a', true);
		await reporter.flushEncryptedTrash(alice);
		assert.equal(reporter.hasPendingEncryptedTrash(alice), true);
		assert.equal(reporter.hasPendingEncryptedTrash(bob), false);
	});
});
