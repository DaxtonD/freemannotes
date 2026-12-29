'use strict';

// The panel in an encrypted workspace's place on a device without its keys
// (src/components/Encryption/EncryptedWorkspaceLocked.tsx, canvas boards 1 and 6). Which ways in it
// draws, in which order, and what each line says, for each thing the device may know:
//   - nothing yet: no buttons, so the fingerprint can't arrive above the others under someone's thumb;
//   - a passkey with a copy: the fingerprint first, the only big button;
//   - passkeys that can't, or haven't yet: no fingerprint button, and the line under the phrase says why;
//   - offline: the fingerprint stays where it is, greyed, saying it needs a connection.
//
// Run individually:  node --test tests/encrypted-workspace-locked.test.js

require('ts-node/register/transpile-only');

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
const { EncryptedWorkspaceLocked, chooseFingerprintWay } = require('../src/components/Encryption/EncryptedWorkspaceLocked.tsx');

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'en.json'), 'utf8'));
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;

function render(props) {
	const html = renderToStaticMarkup(React.createElement(EncryptedWorkspaceLocked, {
		t,
		workspaceName: 'Family',
		devices: [{ name: 'Android \u00b7 Chrome', createdAt: '2026-12-26T10:00:00Z' }],
		online: true,
		onUseFingerprint() {},
		onUseDevice() {},
		onUsePhrase() {},
		...props,
	}));
	const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => ({
		text: decode(match[1]),
		primary: /class="primaryButton"/.test(match[0]),
		disabled: /disabled=""/.test(match[0]),
	}));
	return { html, buttons, text: html.replace(/<[^>]+>/g, '\n').split('\n').map((line) => decode(line.trim())).filter(Boolean) };
}

function decode(text) {
	return text.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

const ready = (phase = 'idle', names = ['Android phone']) => ({ kind: 'ready', names, phase });

describe('the locked panel', () => {
	it('draws no buttons until it knows whether the fingerprint can open the keys', () => {
		const { buttons, text } = render({ fingerprint: { kind: 'pending' } });
		assert.deepEqual(buttons, []);
		assert.ok(text.includes(en.deviceCheck.waysLoading));
		assert.ok(text.includes(en.deviceCheck.lockedTitle.replace('{name}', 'Family')));
	});

	it('offers the fingerprint first, as the one big button, naming the passkey', () => {
		const { buttons, text } = render({ fingerprint: ready() });
		assert.deepEqual(buttons.map((button) => button.text), [en.deviceCheck.fingerprintButton, en.deviceCheck.fromDevice, en.deviceCheck.usePhrase]);
		assert.deepEqual(buttons.map((button) => button.primary), [true, false, false]);
		assert.ok(text.includes('Your passkey made on Android phone can open them.'));
	});

	it('names several passkeys in one line', () => {
		const { text } = render({ fingerprint: ready('idle', ['Android phone', 'Windows computer']) });
		assert.ok(text.includes('Your passkeys made on Android phone, Windows computer can open them.'));
	});

	it('after the touch, says the fingerprint was accepted and holds the other ways', () => {
		const { buttons, text } = render({ fingerprint: ready('opening') });
		assert.equal(buttons[0].text, en.deviceCheck.fingerprintOpening);
		assert.ok(buttons.every((button) => button.disabled));
		assert.ok(text.includes(en.deviceCheck.fingerprintAccepted));
	});

	it('a touch that failed leaves every button where it was, with the line saying so', () => {
		const { buttons, text } = render({ fingerprint: ready('failed') });
		assert.equal(buttons.length, 3);
		assert.equal(buttons[0].disabled, false);
		assert.ok(text.includes(en.deviceCheck.fingerprintFailed));
	});

	it('offline, the fingerprint stays in its place, greyed, saying it needs a connection', () => {
		const { buttons, text } = render({ fingerprint: ready(), online: false });
		assert.equal(buttons[0].text, en.deviceCheck.fingerprintButton);
		assert.ok(buttons.every((button) => button.disabled));
		assert.ok(text.includes(en.deviceCheck.fingerprintNeedsConnection));
	});

	it('passkeys that can\u2019t open the keys: no fingerprint button, and the reason under the phrase', () => {
		const { buttons, text } = render({ fingerprint: { kind: 'absent', reason: 'cannot' } });
		assert.deepEqual(buttons.map((button) => button.text), [en.deviceCheck.fromDevice, en.deviceCheck.usePhrase]);
		assert.equal(buttons[0].primary, true);
		assert.equal(text[text.length - 1], en.deviceCheck.fingerprintCannot);
	});

	it('passkeys that could but have no copy yet say how to get one', () => {
		const { buttons, text } = render({ fingerprint: { kind: 'absent', reason: 'not-yet' } });
		assert.equal(buttons.length, 2);
		assert.equal(text[text.length - 1], en.deviceCheck.fingerprintNotYet);
	});

	it('someone without passkeys sees the two ways and no fingerprint at all', () => {
		const { buttons, html } = render({ fingerprint: { kind: 'absent', reason: 'no-passkeys' } });
		assert.equal(buttons.length, 2);
		assert.ok(!/fingerprint|passkey/i.test(html));
	});
});

describe('what the panel offers for the fingerprint', () => {
	const phone = { credentialId: 'phone-passkey-0001', label: 'Android phone', prfEnabled: true };
	const hello = { credentialId: 'hello-passkey-0002', label: 'Windows computer', prfEnabled: false };
	const choose = (over) => chooseFingerprintWay({ copies: null, askFailed: false, online: true, passkeys: [phone, hello], phase: 'idle', unnamed: 'another device', ...over });

	it('waits while it has never been told and can ask', () => {
		assert.deepEqual(choose({}), { kind: 'pending' });
	});

	it('claims nothing when it has never been told and can\u2019t ask', () => {
		assert.deepEqual(choose({ online: false }), { kind: 'absent', reason: 'no-passkeys' });
		assert.deepEqual(choose({ askFailed: true }), { kind: 'absent', reason: 'no-passkeys' });
	});

	it('offers the passkeys that have copies, by name, once each', () => {
		const way = choose({ copies: { generation: 0, credentialIds: [phone.credentialId, phone.credentialId] } });
		assert.deepEqual(way, { kind: 'ready', names: ['Android phone'], phase: 'idle' });
		// Remembered from before: still offered offline, where the panel greys it.
		assert.equal(choose({ online: false, copies: { generation: 0, credentialIds: [phone.credentialId] } }).kind, 'ready');
	});

	it('names a passkey the lock has no label for', () => {
		const way = choose({ copies: { generation: 3, credentialIds: ['unknown-passkey-03'] } });
		assert.deepEqual(way.names, ['another device']);
	});

	it('no copies: says whether a passkey could have one', () => {
		assert.deepEqual(choose({ copies: { generation: 0, credentialIds: [] } }), { kind: 'absent', reason: 'not-yet' });
		assert.deepEqual(choose({ copies: { generation: 0, credentialIds: [] }, passkeys: [hello] }), { kind: 'absent', reason: 'cannot' });
		assert.deepEqual(choose({ copies: { generation: 0, credentialIds: [] }, passkeys: [] }), { kind: 'absent', reason: 'no-passkeys' });
	});

	it('a server with no keys for this person offers no copies, whatever ids came with it', () => {
		assert.equal(choose({ copies: { generation: null, credentialIds: [phone.credentialId] } }).kind, 'absent');
	});
});

describe('on a device that missed a new recovery phrase', () => {
	it('says why, and offers only the phrase: the other ways would find keys here and stop', () => {
		const { buttons, text } = render({ outOfDate: true, fingerprint: ready() });
		assert.deepEqual(buttons.map((b) => b.text), [t('deviceCheck.typeNewPhrase')]);
		assert.equal(buttons[0].primary, true);
		assert.ok(text.includes(t('deviceCheck.outOfDateBody').replace('{name}', 'Family')));
		assert.ok(!text.includes(t('deviceCheck.lockedBody')));
	});

	it('offline: the button stays in place, greyed, saying why', () => {
		const { buttons, text } = render({ outOfDate: true, online: false, fingerprint: ready() });
		assert.equal(buttons[0].disabled, true);
		assert.ok(text.includes(t('deviceCheck.phraseNeedsConnection')));
	});
});

describe('a workspace Start over locked', () => {
	const archived = (needsSetUpFirst = false) => ({ archivedAt: '2026-12-28T15:00:00Z', needsSetUpFirst });
	const named = (key) => t(key).replace('{name}', 'Family');

	it('says so whatever keys are here, and offers the old phrase first, then deleting it', () => {
		// The fingerprint could open the current keys, but those don't open this: it isn't offered.
		const { buttons, text } = render({ archived: archived(), fingerprint: ready() });
		assert.deepEqual(buttons.map((b) => b.text), [t('oldPhrase.foundButton'), named('oldPhrase.deleteOpen')]);
		assert.deepEqual(buttons.map((b) => b.primary), [true, false]);
		assert.ok(buttons.every((b) => !b.disabled));
		assert.ok(text.includes(named('oldPhrase.lockedTitle')));
		assert.ok(text.some((line) => line.startsWith('You started over on ') && line.includes('2026')), 'with the date');
		assert.ok(text.includes(t('oldPhrase.deleteLine')));
		assert.ok(!text.includes(t('deviceCheck.lockedBody')));
	});

	it('takes priority over a device that missed a new phrase', () => {
		const { buttons } = render({ archived: archived(), outOfDate: true, fingerprint: ready() });
		assert.equal(buttons[0].text, t('oldPhrase.foundButton'));
	});

	it('on a device not set up for the current keys: the old phrase waits greyed, saying why, and set-up comes last', () => {
		const { buttons, text } = render({ archived: archived(true), fingerprint: ready() });
		assert.deepEqual(buttons.map((b) => b.text), [t('oldPhrase.foundButton'), named('oldPhrase.deleteOpen'), t('oldPhrase.setUpButton')]);
		assert.deepEqual(buttons.map((b) => b.disabled), [true, false, false]);
		assert.ok(text.includes(named('oldPhrase.setUpFirstLine')));
	});

	it('offline: everything stays where it is, greyed, saying why', () => {
		const { buttons, text } = render({ archived: archived(), online: false, fingerprint: ready() });
		assert.ok(buttons.every((b) => b.disabled));
		assert.ok(text.includes(t('deviceCheck.phraseNeedsConnection')));
		assert.ok(text.includes(t('oldPhrase.deleteNeedsConnection')));
	});

	it('a date it can\'t read is left out, not shown as "Invalid Date"', () => {
		const { text } = render({ archived: { archivedAt: 'not a date', needsSetUpFirst: false }, fingerprint: ready() });
		assert.ok(text.includes(named('oldPhrase.lockedBodyUndated')));
		assert.ok(!text.some((line) => line.includes('Invalid')));
	});
});

describe('the copy for Start over', () => {
	const es = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'es.json'), 'utf8'));
	const i18n = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'i18n.tsx'), 'utf8');

	it('is in English, Spanish and the fallback, key for key, with the same blanks', () => {
		for (const ns of ['oldPhrase', 'startOver']) {
			assert.deepEqual(Object.keys(es[ns]).sort(), Object.keys(en[ns]).sort(), `es.${ns}`);
			for (const [key, value] of Object.entries(en[ns])) {
				const blanks = (text) => (text.match(/\{\w+\}/g) || []).sort();
				assert.deepEqual(blanks(es[ns][key]), blanks(value), `es.${ns}.${key} keeps its blanks`);
				assert.ok(i18n.includes(`\t\t${key}: ${JSON.stringify(value)},`), `fallback ${ns}.${key}`);
			}
		}
	});

	it('the word typed to delete is one word, in both languages', () => {
		assert.match(en.oldPhrase.deleteWord, /^\S+$/);
		assert.match(es.oldPhrase.deleteWord, /^\S+$/);
	});
});
