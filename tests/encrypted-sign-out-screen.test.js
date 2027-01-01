'use strict';

// The screen a chosen sign-out shows on a device with encrypted workspaces
// (src/components/Encryption/EncryptedSignOut.tsx, canvas board 5): what goes, only the ways back
// that really exist, the unsent changes with a typed confirmation, and no names from the lock screen.
//
// Run individually:  node --test tests/encrypted-sign-out-screen.test.js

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
const { EncryptedSignOut, normalizeTypedWords } = require('../src/components/Encryption/EncryptedSignOut.tsx');

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'en.json'), 'utf8'));
const es = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'es.json'), 'utf8'));
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;
const decode = (text) => text.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const FAMILY = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';

function render(props) {
	const html = renderToStaticMarkup(React.createElement(EncryptedSignOut, {
		t,
		workspaces: [{ id: FAMILY, name: 'Family' }, { id: WORK, name: 'Work' }],
		unsent: [],
		online: true,
		waysBack: { passkeys: ['Android \u00b7 Chrome'], devices: ['Windows \u00b7 Chrome'] },
		hideNames: false,
		busy: false,
		onStay() {},
		onSignOut() {},
		...props,
	}));
	const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => ({ text: decode(match[1]), disabled: /disabled=""/.test(match[0]), danger: /dangerButton/.test(match[0]), primary: /primaryButton/.test(match[0]) }));
	const text = html.replace(/<[^>]+>/g, '\n').split('\n').map((line) => decode(line.trim())).filter(Boolean);
	return { html, buttons, text };
}

const unsent = [
	{ kind: 'note', workspaceId: FAMILY, roomName: `${FAMILY}:n1`, title: 'Christmas list' },
	{ kind: 'note', workspaceId: WORK, roomName: `${WORK}:n2`, title: null },
];

describe('everything is sent', () => {
	it('names what goes and lists only the ways back you have', () => {
		const { text, buttons } = render({});
		assert.ok(text.includes(t('encSignOut.body').replace('{names}', 'Family, Work')));
		assert.ok(text.includes('Your passkey made on Android \u00b7 Chrome can do it'));
		assert.ok(text.includes('Windows \u00b7 Chrome has the keys'));
		assert.ok(text.includes(t('encSignOut.wayPhraseDetail')));
		assert.ok(!text.includes(t('encSignOut.onlyWay').replace('{names}', 'Family, Work')));
		assert.ok(buttons.some((b) => b.text === t('encSignOut.signOut') && !b.disabled));
	});

	it('says plainly, once, when the phrase is the only way back', () => {
		const { text } = render({ waysBack: { passkeys: [], devices: [] } });
		assert.ok(!text.includes(t('encSignOut.wayFingerprint')));
		assert.ok(!text.includes(t('encSignOut.wayDevice')));
		assert.equal(text.filter((line) => line === 'Without your phrase, nobody can ever open Family, Work again.').length, 1);
	});

	it('from the lock screen, no workspace names', () => {
		const { html } = render({ hideNames: true, waysBack: { passkeys: [], devices: [] } });
		assert.ok(!/Family|Work/.test(html.replace(/encrypted workspaces|other workspaces/g, '')));
	});
});

describe('some changes have not been sent', () => {
	it('lists them, makes Stay signed in the big button, and keeps the red one grey until the words are typed', () => {
		const { text, buttons } = render({ unsent, online: false });
		assert.ok(text.includes('Christmas list'));
		assert.ok(text.includes(t('encSignOut.aNote')), 'a note with no title drawn yet still gets a row');
		assert.equal(text.filter((line) => line === t('encSignOut.notSent')).length, 2);
		assert.ok(text.includes(t('encSignOut.offlineLine')));
		const stay = buttons.find((b) => b.text === t('encSignOut.stay'));
		const lose = buttons.find((b) => b.text === t('encSignOut.loseButton'));
		assert.equal(stay.primary, true);
		assert.equal(lose.danger, true);
		assert.equal(lose.disabled, true);
	});

	it('online, it says it is sending them', () => {
		assert.ok(render({ unsent, online: true }).text.includes(t('encSignOut.sending')));
	});

	it('from the lock screen, a count and no titles or workspace names', () => {
		const { text, html } = render({ unsent, online: false, hideNames: true });
		assert.ok(text.includes("2 changes in your encrypted workspaces haven't been sent."));
		assert.ok(!html.includes('Christmas list'));
		assert.ok(!/\u00b7 (Family|Work)/.test(html));
	});
});

describe('typing the words', () => {
	it('ignores capitals and extra spaces, and nothing else', () => {
		const words = t('encSignOut.loseWords');
		assert.equal(normalizeTypedWords('  Lose  my CHANGES '), normalizeTypedWords(words));
		assert.notEqual(normalizeTypedWords('lose my change'), normalizeTypedWords(words));
	});

	it('is translated with the rest', () => {
		assert.equal(es.encSignOut.loseWords, 'perder mis cambios');
	});
});
