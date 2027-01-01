'use strict';

// Preferences > Encryption's new parts (canvas boards 7 and 8, decided 2026-12-27):
//   - which of the lock's passkeys open the encrypted workspaces (EncryptionSection's passkeyKeysStatus);
//   - the first screen of a new recovery phrase, in each state it can open in: fingerprint or password,
//     online or not, and how it speaks of the person's other devices;
//   - what each way "Make it my phrase" can fail says, and which offer to start again.
// The phrase's own rules (what is sent, a lost answer, two devices at once) are in
// tests/e2ee-recovery-change.test.js; these are the screens over them.
//
// Run individually:  node --test tests/new-recovery-phrase-screens.test.js

require('ts-node/register/transpile-only');
// Before anything that imports network.ts: nothing here talks to a server, but the screens import its users.
require('./helpers/e2eeRouterBridge').installRouterBridge();

// CSS modules: each class name stands for itself, through the default import as well.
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
const { passkeyKeysStatus } = require('../src/components/Preferences/EncryptionSection.tsx');
const { NewRecoveryPhraseSteps, describeNewPhraseFailure, otherDevicesOf } = require('../src/components/Encryption/NewRecoveryPhraseSteps.tsx');
const { RecoveryChangedElsewhereError, RecoveryOutOfDateError } = require('../src/core/e2ee/recoveryChange.ts');
const { PairingRequestError, PairingUnreachableError } = require('../src/core/e2ee/pairingApi.ts');

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'en.json'), 'utf8'));
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;

function decode(text) {
	return text.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

const PASSKEY = { id: 'p1', credentialId: 'Y3JlZC0x', transports: ['internal'], prfEnabled: true, label: 'Android \u00b7 Chrome', createdAt: '2026-12-26T10:00:00Z' };
const LOCK_ON = { enabled: true, after: 'open', passkeys: [PASSKEY] };
const LOCK_OFF = { enabled: false, after: 'open', passkeys: [] };

function renderFirstScreen(props) {
	const html = renderToStaticMarkup(React.createElement(NewRecoveryPhraseSteps, {
		t,
		userId: '11111111-1111-4111-8111-111111111111',
		online: true,
		lock: LOCK_ON,
		otherDevices: ['Windows \u00b7 Chrome'],
		workspaceIds: () => [],
		onClose() {},
		...props,
	}));
	const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => ({ text: decode(match[1]), disabled: /disabled=""/.test(match[0]) }));
	const text = html.replace(/<[^>]+>/g, '\n').split('\n').map((line) => decode(line.trim())).filter(Boolean);
	return { html, buttons, text };
}

describe('which passkeys open your encrypted workspaces', () => {
	const copies = (credentialIds) => ({ generation: 0, credentialIds });

	it('one with a sealed copy opens them, whatever it said when it was made', () => {
		assert.equal(passkeyKeysStatus(PASSKEY, copies([PASSKEY.credentialId])), 'opens');
		// Some report PRF only once they're used: the copy is the proof.
		assert.equal(passkeyKeysStatus({ ...PASSKEY, prfEnabled: false }, copies([PASSKEY.credentialId])), 'opens');
	});

	it("one that can't do it says so, known copies or not", () => {
		assert.equal(passkeyKeysStatus({ ...PASSKEY, prfEnabled: false }, copies([])), 'freeman-only');
		assert.equal(passkeyKeysStatus({ ...PASSKEY, prfEnabled: false }, null), 'freeman-only');
	});

	it("one that can, but hasn't unlocked Freeman on a device with the keys yet, is 'not yet'", () => {
		assert.equal(passkeyKeysStatus(PASSKEY, copies(['c29tZW9uZS1lbHNl'])), 'not-yet');
	});

	it("doesn't guess when this device has never been told", () => {
		assert.equal(passkeyKeysStatus(PASSKEY, null), 'unknown');
	});
});

describe('the first screen of a new phrase', () => {
	it('asks for the fingerprint when the lock is on', () => {
		const { buttons, text, html } = renderFirstScreen({});
		assert.ok(text.includes(t('newPhrase.asksFingerprint')));
		assert.ok(text.includes(t('newPhrase.fingerprintTitle')), 'and says the fingerprint keeps working');
		assert.ok(!/type="password"/.test(html), 'no password field');
		const cont = buttons.find((b) => b.text === t('encrypt.continue'));
		assert.equal(cont.disabled, false);
	});

	it('asks for the password with the lock off, and waits for one', () => {
		const { buttons, text, html } = renderFirstScreen({ lock: LOCK_OFF });
		assert.ok(text.includes(t('newPhrase.asksPassword')));
		assert.ok(/type="password"/.test(html));
		assert.ok(/autoComplete="current-password"|autocomplete="current-password"/.test(html));
		assert.ok(!text.includes(t('newPhrase.fingerprintTitle')), 'nothing about a fingerprint it has no part in');
		assert.equal(buttons.find((b) => b.text === t('encrypt.continue')).disabled, true);
	});

	it("a lock that's off asks for the password even if passkeys are still listed", () => {
		const { html } = renderFirstScreen({ lock: { ...LOCK_ON, enabled: false } });
		assert.ok(/type="password"/.test(html));
	});

	it('offline: Continue stays in place, greyed, saying why', () => {
		const { buttons, text } = renderFirstScreen({ online: false });
		assert.ok(text.includes(t('newPhrase.needsConnection')));
		assert.deepEqual(buttons.map((b) => b.text), [t('common.cancel'), t('encrypt.continue')]);
		assert.equal(buttons[1].disabled, true);
		assert.equal(buttons[0].disabled, false, 'Cancel still works');
	});

	it('says the honest limit once', () => {
		const { text } = renderFirstScreen({});
		assert.equal(text.filter((line) => line === t('newPhrase.limitBody')).length, 1);
	});

	it('names the other devices that pick the change up', () => {
		assert.ok(renderFirstScreen({ otherDevices: ['Windows \u00b7 Chrome'] }).text.includes('Windows \u00b7 Chrome picks up the change by itself, the next time it connects.'));
		assert.ok(renderFirstScreen({ otherDevices: [''] }).text.includes(t('newPhrase.devicesOneUnnamed')));
		assert.ok(renderFirstScreen({ otherDevices: ['Windows \u00b7 Chrome', 'iOS \u00b7 Safari'] }).text.includes('Windows \u00b7 Chrome, iOS \u00b7 Safari pick up the change by themselves, the next time they connect.'));
		assert.ok(renderFirstScreen({ otherDevices: ['a', 'b', 'c', 'd'] }).text.includes('Your 4 other devices pick up the change by themselves, the next time they connect.'));
		assert.ok(renderFirstScreen({ otherDevices: [] }).text.includes(t('newPhrase.devicesNone')));
		assert.ok(renderFirstScreen({ otherDevices: null }).text.includes(t('newPhrase.devicesUnknown')));
	});

	it('shows no words before the fingerprint or password', () => {
		const { html } = renderFirstScreen({});
		assert.ok(!/translate="no"/.test(html));
	});
});

describe('how the other devices are spoken of', () => {
	it('by name when a few all have one, by count otherwise', () => {
		assert.deepEqual(otherDevicesOf(null), { kind: 'unknown' });
		assert.deepEqual(otherDevicesOf([]), { kind: 'none' });
		assert.deepEqual(otherDevicesOf(['Windows \u00b7 Chrome']), { kind: 'one', name: 'Windows \u00b7 Chrome' });
		assert.deepEqual(otherDevicesOf(['']), { kind: 'one', name: null });
		assert.deepEqual(otherDevicesOf(['a', '']), { kind: 'many', names: null, count: 2 });
		assert.deepEqual(otherDevicesOf(['a', 'b', 'c']), { kind: 'many', names: ['a', 'b', 'c'], count: 3 });
		assert.deepEqual(otherDevicesOf(['a', 'b', 'c', 'd']), { kind: 'many', names: null, count: 4 });
	});
});

describe('when Make it my phrase fails', () => {
	const refused = (code) => new PairingRequestError(409, code, 'refused');

	it('another device winning offers to start again with new words', () => {
		assert.deepEqual(describeNewPhraseFailure(new RecoveryChangedElsewhereError()), { key: 'newPhrase.changedElsewhere', startAgain: true });
	});

	it('something changing meanwhile says try again, and nothing changed', () => {
		assert.deepEqual(describeNewPhraseFailure(refused('E2EE_WORKSPACES_CHANGED')), { key: 'newPhrase.workspacesChanged', startAgain: false });
		assert.deepEqual(describeNewPhraseFailure(refused('E2EE_DEVICES_CHANGED')), { key: 'newPhrase.devicesChanged', startAgain: false });
	});

	it('a lost answer says it may have gone through, and the same words find out', () => {
		assert.deepEqual(describeNewPhraseFailure(new PairingUnreachableError('e2ee-recovery-change')), { key: 'newPhrase.mayHaveGone', startAgain: false });
		// Anything unexpected is treated the same way: trying again with the same words is always safe.
		assert.deepEqual(describeNewPhraseFailure(new Error('boom')), { key: 'newPhrase.mayHaveGone', startAgain: false });
	});

	it('a device that missed a change elsewhere, and a plain refusal', () => {
		assert.deepEqual(describeNewPhraseFailure(new RecoveryOutOfDateError()), { key: 'newPhrase.outOfDate', startAgain: false });
		assert.deepEqual(describeNewPhraseFailure(new PairingRequestError(403, 'E2EE_NOT_YOUR_DEVICE', 'no')), { key: 'newPhrase.refused', startAgain: false });
	});

	it('every one of them has words, in English and Spanish', () => {
		const es = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'es.json'), 'utf8'));
		for (const key of ['changedElsewhere', 'workspacesChanged', 'devicesChanged', 'mayHaveGone', 'outOfDate', 'refused', 'startAgain']) {
			assert.equal(typeof en.newPhrase[key], 'string', key);
			assert.equal(typeof es.newPhrase[key], 'string', key);
		}
	});
});
