'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// What the app does with a sharing change the server won't make.
//
// Changes made offline are sent on reconnect, by which time the person may not be
// allowed to make them any more. "No" has to end it (it used to be retried for
// ever, holding up everything behind it) and whoever made the change has to hear
// about it. "Couldn't get through" has to do neither.
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
const network = { answer: async () => ({ status: 200, body: {} }), requests: [] };
const told = [];
const target = new EventTarget();

Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
globalThis.window = {
	localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
	setTimeout: () => 0,
	clearTimeout: () => undefined,
	addEventListener: (...args) => target.addEventListener(...args),
	removeEventListener: (...args) => target.removeEventListener(...args),
	dispatchEvent: (event) => target.dispatchEvent(event),
};
globalThis.fetch = async (url, init = {}) => {
	const request = `${init.method || 'GET'} ${url}`;
	network.requests.push(request);
	const { status, body } = await network.answer(request, init);
	return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body };
};

// The queue lives in IndexedDB, which Node hasn't got. What matters here is what gets taken off it.
let queue = [];
const stub = (file, exports) => {
	const id = require.resolve(file);
	require.cache[id] = { id, filename: id, loaded: true, exports };
};
stub('../src/core/noteShareCollaboratorStore', {
	readPendingCollaboratorActions: async () => [...queue],
	removePendingCollaboratorAction: async (id) => { queue = queue.filter((item) => item.id !== id); },
	cacheCollaboratorSnapshot: async () => undefined,
	clearCollaboratorSnapshot: async () => undefined,
	readCachedCollaboratorSnapshot: async () => null,
});
stub('../src/core/pwa', { requestPwaBackgroundSync: async () => undefined });
// Reaches the debug logger, which uses import.meta and can't be loaded from here.
stub('../src/core/moveDebugTrace', { appendMoveDebugQuery: (url) => url, getMoveDebugTraceIdForDocId: () => null });

const { flushPendingCollaboratorActions } = require('../src/core/noteShareApi');
const { flushPendingShareLinkRequests } = require('../src/core/shareLinks');
const { describeDroppedSharingChange, onDroppedSharingChange, sharingRefusalMessageKey } = require('../src/core/sharingRefusal');
const { canProbablyManageSharing } = require('../src/core/workspaceRoles');

const REFUSED = { status: 403, body: { error: 'Only the owner…', code: 'CANNOT_MANAGE_SHARING' } };
const OK = { status: 200, body: {} };
const invite = (docId, identifier = 'sam') => ({ id: `invite:${docId}:${identifier}`, kind: 'invite', docId, identifier, role: 'EDITOR' });
const revoke = (docId) => ({ id: `revoke:${docId}`, kind: 'revoke', docId, collaboratorId: `c-${docId}` });
const changeRole = (docId) => ({ id: `role:${docId}`, kind: 'update-role', docId, collaboratorId: `c-${docId}`, role: 'EDITOR' });
const left = () => queue.map((item) => item.id);

onDroppedSharingChange((change) => told.push(change));

beforeEach(() => {
	storage.clear();
	told.length = 0;
	network.requests.length = 0;
	network.answer = async () => OK;
	queue = [];
});

describe('a sharing change made offline', () => {
	for (const make of [invite, revoke, changeRole]) {
		it(`${make('a').kind}: turned down because they can't share any more, so it's dropped and they're told`, async () => {
			queue = [make('a')];
			network.answer = async (request) => (request.startsWith('GET') ? OK : REFUSED);
			await flushPendingCollaboratorActions('u1');
			assert.deepEqual(left(), []);
			assert.deepEqual(told, [{ reason: 'not-allowed' }]);
		});

		it(`${make('a').kind}: kept, and nothing said, when we couldn't get through or are signed out`, async () => {
			for (const answer of [{ status: 503, body: null }, { status: 401, body: { error: 'Not authenticated' } }, null]) {
				queue = [make('a')];
				network.answer = async () => { if (!answer) throw new TypeError('Failed to fetch'); return answer; };
				await flushPendingCollaboratorActions('u1');
				assert.deepEqual(left(), [make('a').id]);
			}
			assert.deepEqual(told, []);
		});
	}

	it('an invitation to a name nobody has is dropped, and says which name', async () => {
		queue = [invite('a', 'smam')];
		network.answer = async (request) => (request.startsWith('GET') ? OK : { status: 404, body: { error: 'User not found', code: 'PERSON_NOT_FOUND' } });
		await flushPendingCollaboratorActions('u1');
		assert.deepEqual(left(), []);
		assert.deepEqual(told, [{ reason: 'person-not-found', name: 'smam' }]);
		assert.equal(describeDroppedSharingChange({ reason: 'person-not-found', name: '$& Co' }, () => 'for {name}.'), 'for $& Co.');
	});

	it('one that has to wait (its note isn\'t on the server yet) holds up that note only', async () => {
		queue = [invite('new'), revoke('new'), revoke('other')];
		network.answer = async (request) => (request.startsWith('POST') ? { status: 403, body: { error: 'Forbidden' } } : OK);
		await flushPendingCollaboratorActions('u1');
		assert.deepEqual(left(), ['invite:new:sam', 'revoke:new'], 'a removal on another note goes out');
		assert.deepEqual(told, []);
	});
});

describe('a link asked for offline', () => {
	const request = (id, entityId) => ({ id, userId: 'u1', entityType: 'note', entityId, permission: 'EDITOR', expiresInDays: 7, createdAt: '' });
	const queued = () => JSON.parse(storage.get('freemannotes.share.pending-links.v1')).map((item) => item.id);

	it('is dropped when it\'s turned down, says so, and lets the next one through', async () => {
		storage.set('freemannotes.share.pending-links.v1', JSON.stringify([request('1', 'ws:a'), request('2', 'ws:b')]));
		network.answer = async (_, init) => (JSON.parse(init.body).entityId === 'ws:a' ? REFUSED : { status: 201, body: { shareUrl: 'https://notes.test/share/x' } });
		await flushPendingShareLinkRequests('u1');
		assert.deepEqual(queued(), []);
		assert.deepEqual(told, [{ reason: 'not-allowed' }]);
	});

	it('is kept while the note hasn\'t reached the server', async () => {
		storage.set('freemannotes.share.pending-links.v1', JSON.stringify([request('1', 'ws:a')]));
		network.answer = async () => ({ status: 404, body: { error: 'Document not found' } });
		await flushPendingShareLinkRequests('u1');
		assert.deepEqual(queued(), ['1']);
		assert.deepEqual(told, []);
	});
});

describe('what to show', () => {
	it('has words of its own for the refusals it knows, and only those', () => {
		assert.equal(sharingRefusalMessageKey({ code: 'CANNOT_MANAGE_SHARING' }), 'share.cannotManage');
		assert.equal(sharingRefusalMessageKey({ code: 'PERSON_NOT_FOUND' }), 'share.personNotFound');
		for (const other of [new Error('Forbidden'), { code: 7 }, null, undefined]) assert.equal(sharingRefusalMessageKey(other), null);
	});

	it('only offers sharing up front to somebody who can do it', () => {
		const workspaces = [{ id: 'mine', role: 'OWNER' }, { id: 'admin', role: 'ADMIN' }, { id: 'edit', role: 'EDITOR' }, { id: 'view', role: 'VIEWER' }];
		const offered = (roomId) => canProbablyManageSharing(roomId, workspaces);
		assert.deepEqual(['mine:n', 'admin:n'].map(offered), [true, true]);
		// 'elsewhere' is a note shared with them: its workspace isn't one of theirs.
		assert.deepEqual(['edit:n', 'view:n', 'elsewhere:n', '', null].map(offered), [false, false, false, false, false]);
	});
});
