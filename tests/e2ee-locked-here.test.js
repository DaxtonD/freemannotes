'use strict';

// What this device remembers about the workspaces Start over locked (src/core/e2ee/lockedWorkspacesHere.ts),
// and what Start over's refusals say (src/components/Encryption/StartOverSteps.tsx). The list decides
// when the locked panel shows, offline included; the server is what refuses the writes, so what
// matters here is that a bad entry is dropped rather than trusted, and that opening a workspace takes
// it off the list at once, without waiting for the next answer.
//
// Run individually:  node --test tests/e2ee-locked-here.test.js

require('ts-node/register/transpile-only');
// Stands in for src/core/network.ts (whose logger reads import.meta, which Node can't load here).
require('./helpers/e2eeRouterBridge').installRouterBridge();

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const storage = new Map();
global.window = Object.assign(new EventTarget(), {
	localStorage: {
		getItem: (key) => (storage.has(key) ? storage.get(key) : null),
		setItem: (key, value) => storage.set(key, String(value)),
		removeItem: (key) => storage.delete(key),
	},
});

const here = require('../src/core/e2ee/lockedWorkspacesHere.ts');
const { startOverFailureKey } = require('../src/components/Encryption/StartOverSteps.tsx');
const { PairingRequestError, PairingUnreachableError } = require('../src/core/e2ee/pairingApi.ts');

const ME = '11111111-1111-4111-8111-111111111111';
const FAMILY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WORK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const listing = (currentIdentity = false) => ({
	currentIdentity,
	archives: [{
		id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
		archivedAt: '2026-12-28T15:00:00.000Z',
		identityPublicKey: 'x', identityWrapped: 'x', recoveryKit: 'x', recoveryGeneration: 0,
		workspaces: [{ workspaceId: FAMILY.toUpperCase(), keys: [] }, { workspaceId: WORK, keys: [] }, { workspaceId: 'not-a-workspace', keys: [] }],
	}],
});

beforeEach(() => storage.clear());

describe('the locked list on this device', () => {
	it('keeps what the server listed, in one spelling, and nothing it can\'t read', () => {
		here.writeLockedWorkspaces(ME, listing());
		const known = here.readLockedWorkspaces(ME);
		assert.equal(known.currentIdentity, false);
		assert.deepEqual(Object.keys(known.workspaces).sort(), [FAMILY, WORK]);
		assert.equal(known.workspaces[FAMILY].archivedAt, '2026-12-28T15:00:00.000Z');
		assert.equal(here.readLockedWorkspaces('someone-else'), null, 'per person');
	});

	it('says when it changes, naming whose', () => {
		const heard = [];
		const stop = here.onLockedWorkspacesChanged((userId) => heard.push(userId));
		here.writeLockedWorkspaces(ME, listing());
		here.markUnlocked(ME, [WORK], true);
		stop();
		here.writeLockedWorkspaces(ME, listing());
		assert.deepEqual(heard, [ME, ME]);
	});

	it('opening workspaces takes them off at once, and there are keys on the server from then on', () => {
		here.writeLockedWorkspaces(ME, listing());
		here.markUnlocked(ME, [FAMILY.toUpperCase()], true);
		const known = here.readLockedWorkspaces(ME);
		assert.deepEqual(Object.keys(known.workspaces), [WORK]);
		assert.equal(known.currentIdentity, true);
	});

	it('drops entries that were tampered with, and survives junk', () => {
		storage.set(`freemannotes.lockedWorkspaces.v1:${ME}`, JSON.stringify({
			currentIdentity: 'yes',
			workspaces: { [FAMILY]: { archiveId: 'a', archivedAt: 'b' }, 'not-a-workspace': { archiveId: 'a', archivedAt: 'b' }, [WORK]: { archiveId: 3 } },
		}));
		const known = here.readLockedWorkspaces(ME);
		assert.equal(known.currentIdentity, false, 'only a real true counts');
		assert.deepEqual(Object.keys(known.workspaces), [FAMILY]);
		storage.set(`freemannotes.lockedWorkspaces.v1:${ME}`, '{not json');
		assert.equal(here.readLockedWorkspaces(ME), null);
	});

	it('is forgotten on a sign-out', () => {
		here.writeLockedWorkspaces(ME, listing());
		here.forgetLockedWorkspaces(ME);
		assert.equal(here.readLockedWorkspaces(ME), null);
	});
});

describe('what a refused Start over says', () => {
	const refused = (code) => new PairingRequestError(403, code, 'no');
	it('names each refusal', () => {
		assert.equal(startOverFailureKey(refused('PASSWORD_WRONG')), 'appLock.passwordWrong');
		assert.equal(startOverFailureKey(new PairingRequestError(429, 'TOO_MANY_REQUESTS', 'no')), 'appLock.passwordTooMany');
		assert.equal(startOverFailureKey(refused('E2EE_SHARED_ENCRYPTED')), 'startOver.shared');
		assert.equal(startOverFailureKey(refused('E2EE_NO_IDENTITY')), 'startOver.nothingToStartOver');
		assert.equal(startOverFailureKey(refused('ACCOUNT_DISABLED')), 'startOver.disabled');
		assert.equal(startOverFailureKey(new PairingUnreachableError('e2ee-start-over')), 'startOver.unreachable');
		assert.equal(startOverFailureKey(new Error('something else')), 'startOver.failed');
	});
});
