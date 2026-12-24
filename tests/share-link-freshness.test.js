'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Tests for the client side of share links (src/core/shareLinks.ts and
// src/core/shareLinkFailure.ts).
//
// Two promises. A link we hand somebody to share is one that works, or we say we
// couldn't check. And a link that doesn't work says why and what to do about it.
// The first one broke quietly: a saved link was reused without asking, so after it
// had been turned off, "Generate" kept giving out the same dead link.
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const storage = new Map();
const network = { online: true, answer: async () => ({ status: 200, body: {} }), requests: [] };

Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return network.online; } } });
globalThis.window = {
	localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
	setTimeout: (...args) => setTimeout(...args),
	clearTimeout: (id) => clearTimeout(id),
	dispatchEvent: () => true,
};
globalThis.fetch = async (url, init = {}) => {
	network.requests.push(`${init.method || 'GET'} ${url}`);
	const { status, body } = await network.answer(url, init);
	return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body };
};

const links = require('../src/core/shareLinks');
const { explainShareLinkFailure } = require('../src/core/shareLinkFailure');

const later = () => new Date(Date.now() + 86_400_000).toISOString();
const url = (token) => `https://notes.test/share/${token}`;
const hands = (token) => async () => ({ status: 200, body: { shareUrl: url(token), expiresAt: later(), label: 'x' } });
const unreachable = async () => { throw new TypeError('Failed to fetch'); };
const noteLink = () => links.ensureNoteShareLink({ userId: 'u1', docId: 'ws:note', permission: 'EDITOR', expiresInDays: 7 });
const workspaceLink = (permission = 'EDITOR') => links.ensureWorkspaceShareLink({ userId: 'u1', workspaceId: 'ws', permission, expiresInDays: 7 });
const queued = () => JSON.parse(storage.get('freemannotes.share.pending-links.v1') || '[]');

beforeEach(() => {
	storage.clear();
	network.online = true;
	network.requests.length = 0;
});

describe('getting a link to share', () => {
	for (const [kind, get] of [['note', noteLink], ['workspace', workspaceLink]]) {
		it(`${kind}: asks the server every time, so a link that was turned off is never handed out again`, async () => {
			network.answer = hands('old');
			assert.equal((await get()).shareUrl, url('old'));
			network.answer = hands('new');
			const next = await get();
			assert.equal(next.shareUrl, url('new'));
			assert.equal(Boolean(next.unchecked), false);
		});

		it(`${kind}: offers the saved link when the server can't be reached, says it's unchecked, and asks again later`, async () => {
			network.answer = hands('saved');
			await get();
			for (const cutOff of [() => { network.online = false; }, () => { network.online = true; network.answer = unreachable; }]) {
				cutOff();
				const link = await get();
				assert.equal(link.shareUrl, url('saved'));
				assert.equal(link.unchecked, true);
				assert.equal(link.pending, true);
				assert.equal(queued().length, 1);
			}
		});
	}

	it('has nothing to show, and says so, when offline with nothing saved', async () => {
		network.online = false;
		const link = await noteLink();
		assert.equal(link.shareUrl, null);
		assert.equal(link.pending, true);
		assert.equal(link.unchecked, false);
	});

	it('passes on a refusal instead of falling back to the saved link', async () => {
		network.answer = hands('saved');
		await workspaceLink();
		network.answer = async () => ({ status: 403, body: { error: 'Forbidden' } });
		await assert.rejects(workspaceLink(), /Forbidden/);
		assert.equal(queued().length, 0);
	});
});

describe('saved workspace links', () => {
	const saved = () => links.readAllCachedWorkspaceShareLinks('ws').map((link) => link.shareUrl).sort();
	beforeEach(async () => {
		network.answer = hands('editor');
		await workspaceLink('EDITOR');
		network.answer = hands('viewer');
		await workspaceLink('VIEWER');
		network.requests.length = 0;
	});

	it('are all forgotten when a member is removed', () => {
		links.forgetWorkspaceShareLinks('ws');
		assert.deepEqual(saved(), []);
	});

	it('are checked against the server, whatever address the app was opened on', async () => {
		network.answer = async () => ({ status: 200, body: { links: [{ shareUrl: 'http://192.168.1.5:27015/share/viewer' }] } });
		await links.pruneWorkspaceShareLinks('ws');
		assert.deepEqual(saved(), [url('viewer')]);
	});

	it('are kept when the server can\'t be reached or makes no sense', async () => {
		for (const answer of [unreachable, async () => ({ status: 500, body: null }), async () => ({ status: 200, body: {} })]) {
			network.answer = answer;
			await links.pruneWorkspaceShareLinks('ws');
			assert.equal(saved().length, 2);
		}
	});
});

describe('a link that does not work', () => {
	const serverSource = fs.readFileSync(path.join(__dirname, '../server/shareRouter.js'), 'utf8');
	const codes = [...serverSource.matchAll(/^\t([A-Z_]+): \[\d{3},/gm)].map((match) => match[1]);
	const locales = ['en', 'es'].map((name) => JSON.parse(fs.readFileSync(path.join(__dirname, `../src/locales/${name}.json`), 'utf8')));
	const fallback = fs.readFileSync(path.join(__dirname, '../src/core/i18n.tsx'), 'utf8');

	it('explains every reason the server can give, in every language, and only offers a retry where it could help', () => {
		assert.ok(codes.length >= 6, `found ${codes.length} codes`);
		for (const code of codes) {
			for (const entityType of ['note', 'workspace']) {
				const failure = explainShareLinkFailure(Object.assign(new Error('raw'), { status: 410, code, entityType }));
				assert.ok(failure.messageKey, `${code} has no explanation`);
				assert.equal(failure.canRetry, code === 'LINK_NOT_FOUND', code);
				assert.equal(failure.entityType, entityType);
				const key = failure.messageKey.replace('share.', '');
				for (const locale of locales) assert.ok(locale.share[key], `${code}: ${key} is missing from a locale`);
				assert.ok(fallback.includes(`\t\t${key}: `), `${code}: ${key} is missing from FALLBACK_MESSAGES`);
			}
		}
	});

	it('tells a workspace link from a note link when it was turned off', () => {
		const key = (entityType) => explainShareLinkFailure({ code: 'LINK_TURNED_OFF', entityType }).messageKey;
		assert.notEqual(key('workspace'), key('note'));
	});

	it('keeps the reason on its way from the server', async () => {
		network.answer = async () => ({ status: 410, body: { error: 'off', code: 'LINK_TURNED_OFF', entityType: 'workspace' } });
		const failure = await links.acceptShareToken('t').then(() => null, explainShareLinkFailure);
		assert.equal(failure.messageKey, 'share.linkTurnedOffWorkspace');
	});

	it('offers a retry for anything it doesn\'t recognise, a network failure included', () => {
		const failure = explainShareLinkFailure(new TypeError('Failed to fetch'));
		assert.deepEqual([failure.canRetry, failure.message], [true, 'Failed to fetch']);
		assert.equal(explainShareLinkFailure(undefined).messageKey, 'share.unableToOpen');
	});
});
