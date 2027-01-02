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
// So does the workspace-invite outbox (syncOutbox.ts), through the logger itself.
stub('../src/core/debugLogger', new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : () => undefined) }));

const { createNoteShareInvitation, flushPendingCollaboratorActions, queueNoteShareCollaboratorInviteAction } = require('../src/core/noteShareApi');
const { ensureNoteShareLink, ensureWorkspaceInviteLink, ensureWorkspaceShareLink, flushPendingShareLinkRequests, sendWorkspaceInviteEmail } = require('../src/core/shareLinks');
const { describeDroppedSharingChange, onDroppedSharingChange, sharingRefusalMessageKey } = require('../src/core/sharingRefusal');
const { explainShareLinkFailure } = require('../src/core/shareLinkFailure');
const { rememberEncryptedWorkspaces, setEncryptedWorkspaceOwner } = require('../src/core/e2ee/encryptedWorkspaceSet');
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

// No share links and no workspace invitations for an encrypted workspace yet (server/shareRouter.js,
// server/inviteRouter.js). The device doesn't ask when it knows; when it didn't know, the server's
// answer ends it like any other "no".
describe('an encrypted workspace', () => {
	const ENC = 'enc-ws';
	const request = (id, entityType, entityId) => ({ id, userId: 'u1', entityType, entityId, permission: 'EDITOR', expiresInDays: 7, createdAt: '' });
	const queued = () => JSON.parse(storage.get('freemannotes.share.pending-links.v1') || '[]').map((item) => item.id);
	const ENCRYPTED = { status: 409, body: { error: 'This workspace is end-to-end encrypted…', code: 'WORKSPACE_ENCRYPTED' } };
	const LINK = { status: 201, body: { shareUrl: 'https://notes.test/share/x', expiresAt: new Date(Date.now() + 86_400_000).toISOString() } };
	setEncryptedWorkspaceOwner('u1');
	rememberEncryptedWorkspaces([ENC]);

	it('a link to it queued before the device knew is dropped unasked, said once, and the rest go out', async () => {
		storage.set('freemannotes.share.pending-links.v1', JSON.stringify([
			request('1', 'note', `${ENC}:a`), request('2', 'workspace', ENC.toUpperCase()), request('3', 'note', 'ws:b'),
		]));
		network.answer = async () => LINK;
		await flushPendingShareLinkRequests('u1');
		assert.deepEqual(queued(), []);
		assert.deepEqual(network.requests, ['POST /api/share-links'], 'only the plain one was asked for');
		assert.deepEqual(told, [{ reason: 'encrypted' }]);
	});

	it('the server\'s "encrypted" ends a queued one too, and lets the next one through', async () => {
		storage.set('freemannotes.share.pending-links.v1', JSON.stringify([request('1', 'note', 'other:a'), request('2', 'note', 'ws:b')]));
		network.answer = async (_, init) => (JSON.parse(init.body).entityId === 'other:a' ? ENCRYPTED : LINK);
		await flushPendingShareLinkRequests('u1');
		assert.deepEqual(queued(), []);
		assert.equal(network.requests.length, 2);
		assert.deepEqual(told, [{ reason: 'encrypted' }]);
	});

	for (const online of [true, false]) {
		it(`a share link isn't asked for or queued (${online ? 'online' : 'offline'})`, async () => {
			navigator.onLine = online;
			try {
				const attempts = [
					() => ensureNoteShareLink({ userId: 'u1', docId: `${ENC}:a`, permission: 'EDITOR', expiresInDays: 7 }),
					() => ensureWorkspaceShareLink({ userId: 'u1', workspaceId: ENC, permission: 'EDITOR', expiresInDays: 7 }),
				];
				for (const attempt of attempts) {
					await assert.rejects(attempt(), (error) => sharingRefusalMessageKey(error) === 'share.encryptedNotYet');
				}
				assert.deepEqual(network.requests, []);
				assert.deepEqual(queued(), []);
			} finally {
				navigator.onLine = true;
			}
		});
	}

	// Phase 6 (plan decision 66): an invitation is for one address, the server checks the address on
	// accept, and whoever accepts waits to be checked in, so it goes out. The server refuses anyone
	// who couldn't then check them in (E2EE_CANT_INVITE); the device doesn't guess.
	it('an invitation into it by email or username goes to the server', async () => {
		network.answer = async () => ({
			status: 201,
			body: { inviteId: 'i1', inviteUrl: 'https://notes.test/invite/x', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), email: 'sam@example.com', role: 'EDITOR' },
		});
		const link = await sendWorkspaceInviteEmail({ workspaceId: ENC, identifier: 'sam@example.com', role: 'EDITOR' });
		assert.equal(link.inviteUrl, 'https://notes.test/invite/x');
		assert.deepEqual(network.requests, [`POST /api/workspaces/${encodeURIComponent(ENC)}/invites`]);
	});

	// A single note on its own, too (his answer 2026-12-29): not sent, not queued, not from a mention.
	it('an invitation to one of its notes isn\'t sent, queued, or sent from a mention card', async () => {
		const { inviteMentionedPerson } = require('../src/core/mentionPeople');
		const attempts = [
			() => createNoteShareInvitation({ docId: `${ENC}:a`, identifier: 'sam@example.com', role: 'EDITOR' }),
			() => queueNoteShareCollaboratorInviteAction({ userId: 'u1', docId: `${ENC}:a`, identifier: 'sam@example.com', role: 'EDITOR' }),
			() => inviteMentionedPerson(`${ENC}:a`, 'sam@example.com', 'EDITOR'),
		];
		for (const attempt of attempts) {
			await assert.rejects(attempt(), (error) => sharingRefusalMessageKey(error) === 'share.encryptedNotYet');
		}
		assert.deepEqual(network.requests, []);
		assert.deepEqual(left(), []);
	});

	it('a note invitation queued before the device knew is dropped on the server\'s "encrypted", said once, and the next goes out', async () => {
		queue = [invite('other'), invite('ws:b')];
		network.answer = async (request, init) => (request.startsWith('POST') && JSON.parse(init.body).docId === 'other' ? ENCRYPTED : OK);
		await flushPendingCollaboratorActions('u1');
		assert.deepEqual(left(), []);
		assert.deepEqual(told, [{ reason: 'encrypted' }]);
	});

	// Greyed where they always are, with the reason above the buttons, rather than looking normal and
	// refusing on tap, or vanishing (his answer 2026-12-29). The windows are too big to draw here, so
	// the lines themselves.
	it('the share windows grey their invite and link controls in place, with the reason, for an encrypted workspace', () => {
		const fs = require('node:fs');
		const path = require('node:path');
		const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', 'src', 'components', ...parts), 'utf8');
		const count = (text, needle) => text.split(needle).length - 1;
		const note = read('Share', 'CollaboratorModal.tsx');
		assert.ok(note.includes("const sharingNotYet = isEncryptedSharingTarget('note', props.docId);"));
		assert.equal(count(note, 'disabled={busy || sharingNotYet}'), 4, 'the name, both role pickers and the expiry');
		assert.equal(count(note, 'disabled={busy || sharingNotYet || !identifier.trim()}'), 1, 'Send invite');
		assert.equal(count(note, 'disabled={busy || sharingNotYet || !shareRole}'), 2, 'Generate link, and Refresh in the QR window');
		assert.equal(count(note, "{sharingNotYet ? <p className={styles.rowMeta}>{t('share.encryptedNotYet')}</p> : null}"), 2);
		// The workspace window: invitations open since phase 6, share links still greyed.
		const workspace = read('Invites', 'SendInviteModal.tsx');
		assert.ok(workspace.includes("const isEncrypted = isEncryptedSharingTarget('workspace', props.workspaceId);"));
		assert.equal(count(workspace, '&& !sharingNotYet;'), 1, 'Generate link');
		assert.equal(count(workspace, '|| Boolean(actionBusyKey) || sharingNotYet}'), 2, 'the link role picker and the expiry');
		assert.equal(count(workspace, "{sharingNotYet ? <p className={styles.meta}>{props.t('share.encryptedNotYet')}</p> : null}"), 1, 'above the link buttons');
		assert.ok(workspace.includes("props.t('checkIn.inviteLine')"), 'the invite panel says they are checked in first');
		const mention = read('References', 'MentionCard.tsx');
		assert.ok(mention.includes("const sharingNotYet = Boolean(docId) && isEncryptedSharingTarget('note', docId);"));
		assert.ok(mention.includes("status?.status === 'none' && invitable && sharingNotYet ?"), 'the mention card greys its Invite first');
	});

	it('a plain workspace\'s link still goes out', async () => {
		network.answer = async () => LINK;
		const link = await ensureNoteShareLink({ userId: 'u1', docId: 'ws:a', permission: 'EDITOR', expiresInDays: 7 });
		assert.equal(link.shareUrl, 'https://notes.test/share/x');
	});

	it('has its own words: in the share screens, for a dropped one, and for a link that won\'t open', () => {
		assert.equal(sharingRefusalMessageKey({ code: 'WORKSPACE_ENCRYPTED' }), 'share.encryptedNotYet');
		assert.equal(describeDroppedSharingChange({ reason: 'encrypted' }, (key) => key), 'share.queuedEncrypted');
		assert.deepEqual(explainShareLinkFailure({ code: 'LINK_ENCRYPTED', entityType: 'note' }), { message: null, messageKey: 'share.linkEncrypted', canRetry: false, entityType: 'note' });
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
