'use strict';

// What someone waiting to be checked in to an encrypted workspace sees (canvas boards 12-13; plan
// decision 66): the waiting panel in each state of the check, and the three steps that set up
// encryption to join. Every line that can change keeps its slot, so the buttons never move.
//
// Run individually:  node --test tests/person-check-screens.test.js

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
const { WaitingToBeCheckedIn } = require('../src/components/Encryption/WaitingToBeCheckedIn.tsx');
const { JoinEncryptionSteps } = require('../src/components/Encryption/JoinEncryptionSteps.tsx');
const { mapWorkspaceList } = require('../src/core/workspaceListMapping.ts');

const locale = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', `${name}.json`), 'utf8'));
const en = locale('en');
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;
const decode = (html) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function panel(props) {
	return decode(renderToStaticMarkup(React.createElement(WaitingToBeCheckedIn, {
		t,
		workspaceName: 'Family',
		askedName: 'Dan',
		holderName: null,
		online: true,
		needsSetUp: false,
		state: { stage: 'waiting', expiresAt: '2027-01-02T10:00:00.000Z' },
		unreachable: false,
		onSetUp() {},
		onConfirm() {},
		onTryAgain() {},
		...props,
	})));
}

const PICTURES = [3, 14, 27, 40, 51, 8, 60];

describe('the waiting panel', () => {
	it('names who was asked, says what happens, and shows nothing of the workspace', () => {
		const html = panel({});
		assert.match(html, /Waiting for Dan to check you in/);
		assert.match(html, /Dan has been asked/);
		assert.match(html, /Then Family opens here, and on your other devices/);
		assert.match(panel({ askedName: null }), /Waiting to be checked in/);
	});

	it('someone answered: their name, and the pictures on the way', () => {
		const html = panel({ holderName: 'Dan', state: { stage: 'answered', holderUserId: 'u1' } });
		assert.match(html, /Dan is checking you in/);
		assert.match(html, /The pictures are on their way/);
	});

	it('all seven pictures at once, numbered, in the same place; the question at the end', () => {
		const html = panel({ holderName: 'Dan', state: { stage: 'pictures', holderUserId: 'u1', pictures: PICTURES, confirmed: false } });
		assert.equal((html.match(/pictureNumber/g) || []).length, 7);
		for (let n = 1; n <= 7; n += 1) assert.match(html, new RegExp(`pictureNumber">${n}<`));
		assert.match(html, /Read out the picture with the number Dan asks for/);
		assert.match(html, /Nothing is sent to you until Dan's phone has matched all seven/);
		assert.match(html, /Did Dan's phone say all seven matched\?/);
		assert.doesNotMatch(html, /disabled=""[^>]*>Yes, all seven matched/);
		const confirmed = panel({ holderName: 'Dan', state: { stage: 'pictures', holderUserId: 'u1', pictures: PICTURES, confirmed: true } });
		assert.match(confirmed, /disabled=""[^>]*>Yes, all seven matched/);
		assert.match(confirmed, /Waiting for their phone/);
		assert.match(panel({ holderName: 'Dan', state: { stage: 'receiving', holderUserId: 'u1', pictures: PICTURES } }), /Checking who you both are/);
	});

	it('done: checked, and opens once let in', () => {
		assert.match(panel({ holderName: 'Dan', state: { stage: 'done', holderUserId: 'u1' } }), /Family opens as soon as Dan lets you in/);
	});

	it('a bad ending says what happened and offers Try again; running out just waits again', () => {
		const mismatch = panel({ state: { stage: 'ended', reason: 'mismatch' } });
		assert.match(mismatch, /didn't match, so nothing was handed over/);
		assert.match(mismatch, /Try again/);
		assert.match(panel({ state: { stage: 'ended', reason: 'failed' } }), /Something went wrong/);
		assert.match(panel({ state: { stage: 'ended', reason: 'gone' } }), /Waiting for Dan to check you in/);
	});

	it('offline says so in the slot kept for it', () => {
		assert.match(panel({ online: false }), /You're offline. The check needs you both online/);
		assert.match(panel({ unreachable: true }), /Can't reach the server right now/);
	});

	it('no encryption on the account yet: set it up first', () => {
		const html = panel({ needsSetUp: true });
		assert.match(html, /Set up encryption to be checked in/);
		assert.match(html, />Set up encryption</);
		assert.match(panel({ needsSetUp: true, online: false }), /disabled=""[^>]*>Set up encryption/);
	});
});

describe('setting up to join', () => {
	const steps = (props) => decode(renderToStaticMarkup(React.createElement(JoinEncryptionSteps, {
		t,
		name: 'Family',
		online: true,
		joining: null,
		problem: null,
		onCancel() {},
		onJoin() {},
		...props,
	})));

	it('opens on the password, for the account\'s first encryption, with Continue greyed until typed', () => {
		const html = steps({});
		assert.match(html, /Join Family/);
		assert.match(html, /Step 1 of 3/);
		assert.match(html, /Set up encryption first/);
		assert.match(html, /Family is encrypted. Before you can join/);
		assert.match(html, /One phrase covers every encrypted workspace/);
		assert.match(html, /autoComplete="current-password"|autocomplete="current-password"/);
		assert.match(html, /disabled=""[^>]*>Continue/);
	});

	it('offline says so before anything is typed', () => {
		assert.match(steps({ online: false }), /You're offline/);
	});
});

describe('the words', () => {
	it('every checkIn string is in English, Spanish and the built-in fallback', () => {
		const es = locale('es');
		const i18n = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'i18n.tsx'), 'utf8');
		const block = i18n.match(/\tcheckIn: \{\r?\n([\s\S]*?)\r?\n\t\},/);
		assert.ok(block, 'a checkIn block in FALLBACK_MESSAGES');
		const fallbackKeys = new Set([...block[1].matchAll(/^\t\t(\w+):/gm)].map((m) => m[1]));
		for (const key of Object.keys(en.checkIn)) {
			assert.ok(es.checkIn?.[key], `es is missing checkIn.${key}`);
			assert.ok(fallbackKeys.has(key), `FALLBACK_MESSAGES is missing checkIn.${key}`);
		}
		// And the screens only use keys that exist.
		for (const file of ['WaitingToBeCheckedIn.tsx', 'JoinEncryptionSteps.tsx']) {
			const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Encryption', file), 'utf8');
			for (const [, key] of source.matchAll(/'checkIn\.(\w+)'/g)) assert.ok(en.checkIn[key], `${file} uses checkIn.${key}, which doesn't exist`);
		}
	});
});

describe('the workspace list', () => {
	it('keeps "waiting to be checked in", and only a real yes counts', () => {
		const [waiting, plain] = mapWorkspaceList([
			{ id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'Family', role: 'EDITOR', encrypted: true, waitingForCheck: true },
			{ id: 'a1b2c3d4-0000-4000-8000-000000000002', name: 'Recipes', role: 'EDITOR', waitingForCheck: 'yes' },
		]);
		assert.equal(waiting.waitingForCheck, true);
		assert.equal(plain.waitingForCheck, false);
	});
});
