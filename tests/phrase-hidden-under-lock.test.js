'use strict';

// Recovery words leave the page while the fingerprint lock (or its cover) is over the app, and come
// back after (encrypted-workspaces-plan.md decision 61). The notes stay in the page under the lock so
// unlocking returns exactly where you were; "Save page as" would capture whatever is in it, and the
// words are the one thing that opens everything. What was typed stays in memory.
//
// Run individually:  node --test tests/phrase-hidden-under-lock.test.js

require('ts-node/register/transpile-only');
require('./helpers/e2eeRouterBridge').installRouterBridge();

const classNames = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : key === 'default' ? classNames : String(key)) });
require.extensions['.css'] = (module) => {
	module.exports = classNames;
};

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { setAppLockShowing, isAppLockShowing, subscribeAppLockShowing } = require('../src/core/appLock.ts');
const { PhraseWords, PhraseCheckFields, WORD_HIDDEN } = require('../src/components/Encryption/recoveryPhraseParts.tsx');
const { SetUpThisDevice } = require('../src/components/Encryption/SetUpThisDevice.tsx');

const t = (key) => key;
const WORDS = ['otter', 'violin', 'harbor', 'maple', 'comet', 'lantern'];
const phrase = {
	words: WORDS,
	positions: [1, 4],
	copied: 'no',
	clipboard: 'untouched',
	typed: { 1: 'violin', 4: 'com' },
	touched: {},
	allRight: false,
	ensure() {},
	remake() {},
	copy() {},
	saved() {},
	type() {},
	leave() {},
};

afterEach(() => setAppLockShowing(false));

describe('recovery words under the lock', () => {
	it('the six words are in the page until the lock shows, then gone, then back', () => {
		const shown = renderToStaticMarkup(React.createElement(PhraseWords, { t, phrase }));
		for (const word of WORDS) assert.ok(shown.includes(word), word);

		setAppLockShowing(true);
		const locked = renderToStaticMarkup(React.createElement(PhraseWords, { t, phrase }));
		for (const word of WORDS) assert.equal(locked.includes(word), false, `${word} under the lock`);
		assert.equal(locked.split(WORD_HIDDEN).length - 1, WORDS.length, 'each word keeps its place');

		setAppLockShowing(false);
		assert.ok(renderToStaticMarkup(React.createElement(PhraseWords, { t, phrase })).includes('otter'));
	});

	it('the words typed back are kept, but not in the page while it shows', () => {
		const render = () => renderToStaticMarkup(React.createElement(PhraseCheckFields, { t, phrase, disabled: false, idPrefix: 'x' }));
		assert.ok(render().includes('value="violin"'));
		setAppLockShowing(true);
		const locked = render();
		assert.equal(locked.includes('violin'), false);
		assert.equal(locked.includes('value="com"'), false);
		assert.equal((locked.match(/readOnly=""|readonly=""/g) || []).length, 2, 'and nothing can be typed into them');
		setAppLockShowing(false);
		assert.ok(render().includes('value="violin"'), 'back after');
	});

	it('typing the phrase on a new device: the fields are emptied and shut while it shows', () => {
		const render = () => renderToStaticMarkup(React.createElement(SetUpThisDevice, {
			t,
			userId: '11111111-1111-4111-8111-111111111111',
			appDeviceId: 'device-1',
			startWith: 'phrase',
			workspaceIds: () => [],
			workspaceNames: {},
			cameFrom: null,
			online: true,
			onClose() {},
			onKeysArrived() {},
			onOpenWorkspace() {},
		}));
		const count = (html) => (html.match(/readOnly=""|readonly=""/g) || []).length;
		assert.equal(count(render()), 0);
		setAppLockShowing(true);
		assert.equal(count(render()), 6);
	});

	// Neither can be reached by a static render: the lock's effects don't run in one, and the new device's
	// typed words start empty. So the lines themselves.
	it('the lock sets it before it is painted, from everything it covers with; the new device hides what was typed', () => {
		const fs = require('node:fs');
		const path = require('node:path');
		const gate = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'AppLock', 'AppLockGate.tsx'), 'utf8');
		assert.match(gate, /const hidden = locked \|\| covered \|\| awaitingAnswer;/);
		assert.match(gate, /React\.useLayoutEffect\(\(\) => \{\s*setAppLockShowing\(hidden\);\s*\}, \[hidden\]\);/);
		assert.match(gate, /React\.useEffect\(\(\) => \(\) => setAppLockShowing\(false\), \[\]\);/);
		const setUp = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'Encryption', 'SetUpThisDevice.tsx'), 'utf8');
		assert.ok(setUp.includes("value={locked ? '' : word}"));
	});

	it('tells whoever is listening, once per change', () => {
		let calls = 0;
		const stop = subscribeAppLockShowing(() => { calls += 1; });
		setAppLockShowing(true);
		setAppLockShowing(true);
		setAppLockShowing(false);
		stop();
		setAppLockShowing(true);
		assert.equal(calls, 2);
		assert.equal(isAppLockShowing(), true);
	});
});
