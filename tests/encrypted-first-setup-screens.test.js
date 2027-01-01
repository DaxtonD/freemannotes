'use strict';

// The account's first encrypted workspace asks for the password on its first screen (canvas board 10,
// encrypted-workspaces-plan.md decision 63). A second one, on a device that has the keys, asks for
// nothing. The check screen's two problem lines (no connection, the pass ran out) live in a slot kept
// in place, so Make never moves.
//
// Run individually:  node --test tests/encrypted-first-setup-screens.test.js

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
const { EncryptedWorkspaceSteps, setupGrantProblemKey } = require('../src/components/Encryption/EncryptedWorkspaceSteps.tsx');
const { SetupGrantError } = require('../src/core/e2ee/encryptedWorkspaceApi.ts');

const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', 'en.json'), 'utf8'));
const t = (key) => key.split('.').reduce((node, part) => (node ? node[part] : undefined), en) ?? key;
const decode = (html) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function render(props) {
	return decode(renderToStaticMarkup(React.createElement(EncryptedWorkspaceSteps, {
		t,
		name: 'Family',
		hasKeysHere: false,
		coveredBy: null,
		firstTime: 'ready',
		making: null,
		onCancel() {},
		onRetryCheck() {},
		onMake() {},
		...props,
	})));
}

const continueButton = (html) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].find((match) => match[1] === t('encrypt.continue'));

describe('the first encrypted workspace', () => {
	it('screen 1 has the password box and says why; Continue waits for it', () => {
		const html = render({});
		assert.ok(html.includes(t('encrypt.firstPasswordLead')));
		assert.match(html, /id="encrypt-first-password"[^>]*type="password"|type="password"[^>]*id="encrypt-first-password"/);
		assert.match(html, /autoComplete="current-password"|autocomplete="current-password"/i);
		const button = continueButton(html);
		assert.ok(button, 'Continue is there');
		assert.match(button[0], /disabled=""/);
	});

	it('offline on screen 1: the box stays where it is, and the line says the first one needs a connection', () => {
		const html = render({ firstTime: 'offline' });
		assert.ok(html.includes('id="encrypt-first-password"'));
		assert.ok(html.includes(t('encrypt.firstNeedsConnection')));
	});

	it('a device that already has the keys asks for no password', () => {
		const html = render({ hasKeysHere: true, coveredBy: 'Work' });
		assert.equal(html.includes('type="password"'), false);
	});

	it('each refused pass has its words', () => {
		assert.equal(setupGrantProblemKey(new SetupGrantError('PASSWORD_WRONG')), 'appLock.passwordWrong');
		assert.equal(setupGrantProblemKey(new SetupGrantError('TOO_MANY_REQUESTS')), 'appLock.passwordTooMany');
		assert.equal(setupGrantProblemKey(new SetupGrantError('E2EE_IDENTITY_EXISTS')), 'encrypt.identityExists');
		assert.equal(setupGrantProblemKey(new SetupGrantError('UNREACHABLE')), 'encrypt.checkFailed');
		assert.equal(setupGrantProblemKey(new Error('x')), 'appLock.passwordFailed');
		for (const key of ['encrypt.firstPasswordLead', 'encrypt.firstNeedsConnectionToFinish', 'encrypt.passwordAgain', 'encrypt.nextBodyFirst']) {
			assert.notEqual(t(key), key, `${key} has words`);
		}
	});

	// The check screen is reached by tapping through, which a static render can't do. So the lines that
	// matter: the pass goes to onMake, the screen asks for the password again before Make when it ran
	// out, and Make is shut while there's no connection.
	it('the check screen hands the pass to Make, asks again when it ran out, and shuts Make without a connection', () => {
		const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Encryption', 'EncryptedWorkspaceSteps.tsx'), 'utf8').replace(/\r\n/g, '\n');
		assert.ok(source.includes("const canMake = allRight && !busy && !noConnection && (!passwordAgain || password.length > 0);"));
		assert.match(source, /if \(passwordAgain\) \{\s*void askGrant\(\)\.then\(\(given\) => \{ if \(given\) props\.onMake\(phrase\.words, given\); \}\);/);
		assert.ok(source.includes('props.onMake(phrase.words, firstSetup ? grant : null);'));
		assert.ok(source.includes("onClick={() => props.onMake(null, null)}"), 'the second one: no pass');
		assert.match(source, /if \(grant\) return openPhrase\(\);\s*void askGrant\(\)\.then\(\(given\) => \{ if \(given\) openPhrase\(\); \}\);/);
		const modal = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Workspaces', 'WorkspaceSwitcherModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
		assert.match(modal, /setupGrant,\n\s*\}\);/, 'the window sends the pass');
		assert.match(modal, /outcome\.kind === 'needs-connection' \|\| outcome\.kind === 'password-needed'/);
		assert.match(modal, /if \(makeProblem !== 'connection'\) return;\s*const onOnline = \(\) => setMakeProblem\(null\);/);
	});
});
