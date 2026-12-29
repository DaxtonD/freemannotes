'use strict';

// Answering another device's request for your keys takes the fingerprint first, or the password when
// the lock is off (encrypted-workspaces-plan.md decision 60, attack review M4). The pictures prove the
// two screens belong together, not who is holding this one: somebody with your unlocked phone could
// start a request on their own computer and answer it here. Nothing goes further before the check.
//
// Run individually:  node --test tests/answer-request-confirm.test.js

require('ts-node/register/transpile-only');
require('./helpers/e2eeRouterBridge').installRouterBridge();

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { AnswerDeviceRequest, confirmItsYou } = require('../src/components/Encryption/AnswerDeviceRequest.tsx');
const { AppLockRequestError } = require('../src/core/appLock.ts');

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'en.json'), 'utf8'));
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;
const USER = '11111111-1111-4111-8111-111111111111';
const PASSKEY = { id: 'p1', credentialId: 'Y3JlZC0x', transports: ['internal'], prfEnabled: true, label: 'Android', createdAt: '2026-12-26T10:00:00Z' };
const LOCK_ON = { enabled: true, after: 'open', passkeys: [PASSKEY] };
const LOCK_OFF = { enabled: false, after: 'open', passkeys: [] };

function fakes({ fingerprint = 'Y3JlZC0x', password = null } = {}) {
	const calls = [];
	return {
		calls,
		deps: {
			verifyFingerprint: async (passkeys) => { calls.push(['fingerprint', passkeys.map((p) => p.credentialId)]); return fingerprint; },
			checkPassword: async (typed) => { calls.push(['password', typed]); if (password) throw password; },
			rememberPasskey: (userId, credentialId) => { calls.push(['remember', userId, credentialId]); },
		},
	};
}

describe('before answering a request for your keys', () => {
	it('a fingerprint that worked lets it go on, and remembers which passkey is this device\'s', async () => {
		const { deps, calls } = fakes();
		assert.deepEqual(await confirmItsYou({ way: 'fingerprint', passkeys: [PASSKEY], password: '', userId: USER }, deps), { ok: true });
		assert.deepEqual(calls, [['fingerprint', ['Y3JlZC0x']], ['remember', USER, 'Y3JlZC0x']]);
	});

	it('a fingerprint that didn\'t finish stops it, and says nothing was sent', async () => {
		const { deps, calls } = fakes({ fingerprint: null });
		assert.deepEqual(await confirmItsYou({ way: 'fingerprint', passkeys: [PASSKEY], password: '', userId: USER }, deps), { ok: false, messageKey: 'deviceCheck.answerFingerprintFailed' });
		assert.deepEqual(calls.map((call) => call[0]), ['fingerprint']);
		assert.match(t('deviceCheck.answerFingerprintFailed'), /nothing was sent/);
	});

	it('the fingerprint way with no passkey never passes', async () => {
		const { deps, calls } = fakes();
		assert.equal((await confirmItsYou({ way: 'fingerprint', passkeys: [], password: '', userId: USER }, deps)).ok, false);
		assert.deepEqual(calls, []);
	});

	it('the prompt is asked for before anything is awaited (browsers refuse one that isn\'t straight from the tap)', () => {
		const { deps, calls } = fakes();
		void confirmItsYou({ way: 'fingerprint', passkeys: [PASSKEY], password: '', userId: USER }, deps);
		assert.deepEqual(calls[0], ['fingerprint', ['Y3JlZC0x']], 'asked synchronously');
	});

	it('the password: checked by the server, and each way it can fail has its own words', async () => {
		const ok = fakes();
		assert.deepEqual(await confirmItsYou({ way: 'password', passkeys: [], password: 'hunter2!', userId: USER }, ok.deps), { ok: true });
		assert.deepEqual(ok.calls, [['password', 'hunter2!']]);
		for (const [error, key] of [
			[new AppLockRequestError(403, 'PASSWORD_WRONG', 'no'), 'appLock.passwordWrong'],
			[new AppLockRequestError(429, 'TOO_MANY_REQUESTS', 'slow down'), 'appLock.passwordTooMany'],
			[new TypeError('Failed to fetch'), 'appLock.passwordFailed'],
		]) {
			const { deps } = fakes({ password: error });
			assert.deepEqual(await confirmItsYou({ way: 'password', passkeys: [], password: 'x', userId: USER }, deps), { ok: false, messageKey: key });
		}
	});

	it('an empty password isn\'t sent at all', async () => {
		const { deps, calls } = fakes();
		assert.equal((await confirmItsYou({ way: 'password', passkeys: [], password: '', userId: USER }, deps)).ok, false);
		assert.deepEqual(calls, []);
	});
});

describe('the question screen', () => {
	const render = (lock) => {
		const html = renderToStaticMarkup(React.createElement(AnswerDeviceRequest, {
			t,
			userId: USER,
			request: { sessionId: 's1', label: 'Windows \u00b7 Chrome', appDeviceId: 'd2', createdAt: '2026-12-28T10:00:00Z', expiresAt: '2026-12-28T10:10:00Z' },
			lock,
			onClose() {},
			onSignOutOthers: async () => true,
			onChangePassword() {},
		}));
		const decoded = html.replace(/&#x27;/g, "'");
		const answer = [...decoded.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].find((match) => match[1] === t('deviceCheck.itsMine'));
		return { html: decoded, answerDisabled: Boolean(answer && /disabled=""/.test(answer[0])) };
	};

	it('with the lock on: says It\'s mine asks for the fingerprint, and has no password box', () => {
		const { html, answerDisabled } = render(LOCK_ON);
		assert.ok(html.includes(t('deviceCheck.answerAsksFingerprint')));
		assert.equal(html.includes('type="password"'), false);
		assert.equal(answerDisabled, false);
	});

	it('with the lock off (or on with no passkey): a password box, and It\'s mine waits for it', () => {
		for (const lock of [LOCK_OFF, { ...LOCK_ON, passkeys: [] }]) {
			const { html, answerDisabled } = render(lock);
			assert.ok(html.includes(t('deviceCheck.answerAsksPassword')));
			assert.match(html, /type="password" autoComplete="current-password"|type="password"[^>]*autocomplete="current-password"/i);
			assert.equal(answerDisabled, true);
		}
	});

	// The screen's taps can't be driven without a DOM, which this repo's tests don't have. So the line
	// that matters: the pictures start from one place only, after the check said yes.
	it('starts the pictures only after the check passed, and from nowhere else', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Encryption', 'AnswerDeviceRequest.tsx'), 'utf8');
		assert.equal(source.split('startCheck()').length - 1, 1, 'one call');
		assert.match(source, /void confirmItsYou\(\{[^}]*\}\)\.then\(async \(answer\) => \{[\s\S]*?if \(!answer\.ok\) \{[\s\S]*?return;\s*\}[\s\S]*?await startCheck\(\);/);
		assert.equal(source.split('new HolderFlow(').length - 1, 1, 'and the flow is made only inside it');
		assert.ok(source.indexOf('new HolderFlow(') > source.indexOf('const startCheck = async'));
	});

	it('the hook that opens it hands it the lock', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Encryption', 'useDeviceChecks.tsx'), 'utf8');
		assert.match(source, /<AnswerDeviceRequest[\s\S]{0,200}lock=\{lockSettings \?\? APP_LOCK_OFF\}/);
	});
});
