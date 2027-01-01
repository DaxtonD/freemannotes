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
const { PhraseWords, PhraseCheckFields, PhraseClipboardLine, WORD_HIDDEN, createPhraseClipboard } = require('../src/components/Encryption/recoveryPhraseParts.tsx');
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

// The words' trip through the clipboard: "I've saved it" empties it, and so does leaving any other way
// (Cancel, Back), but only while the words are still there, so a later copy of something else is left
// alone once they're gone.
describe('recovery words in the clipboard', () => {
	/** A clipboard that records what was written, and can be told to refuse. */
	function fakeClipboard() {
		const clip = { text: 'something else', writes: [], refuse: false };
		clip.writeText = async (text) => {
			if (clip.refuse) throw new Error('refused');
			clip.writes.push(text);
			clip.text = text;
		};
		return clip;
	}
	const settle = () => new Promise((resolve) => setImmediate(resolve));

	it('leaving after a copy empties it, once', async () => {
		const clip = fakeClipboard();
		const keeper = createPhraseClipboard(() => clip);
		await keeper.copy(WORDS.join(' '));
		assert.equal(keeper.holdsPhrase(), true);
		keeper.leave();
		await settle();
		assert.equal(clip.text, '');
		keeper.leave();
		await settle();
		assert.deepEqual(clip.writes, [WORDS.join(' '), ''], 'nothing written the second time');
	});

	it("after I've saved it emptied it, leaving leaves whatever was copied since", async () => {
		const clip = fakeClipboard();
		const keeper = createPhraseClipboard(() => clip);
		await keeper.copy(WORDS.join(' '));
		await keeper.empty();
		clip.text = 'a password copied from the password manager';
		keeper.leave();
		await settle();
		assert.equal(clip.text, 'a password copied from the password manager');
	});

	it('never touches the clipboard when the words were never copied, or the copy failed', async () => {
		const clip = fakeClipboard();
		const keeper = createPhraseClipboard(() => clip);
		keeper.leave();
		clip.refuse = true;
		await assert.rejects(keeper.copy(WORDS.join(' ')));
		clip.refuse = false;
		keeper.leave();
		await settle();
		assert.equal(keeper.holdsPhrase(), false);
		assert.deepEqual(clip.writes, []);
		assert.equal(clip.text, 'something else');
	});

	it('an empty that failed still counts the words as there, so leaving tries again', async () => {
		const clip = fakeClipboard();
		const keeper = createPhraseClipboard(() => clip);
		await keeper.copy(WORDS.join(' '));
		clip.refuse = true;
		await assert.rejects(keeper.empty());
		assert.equal(keeper.holdsPhrase(), true);
		clip.refuse = false;
		keeper.leave();
		await settle();
		assert.equal(clip.text, '');
	});

	it('with no clipboard at all, copy and empty refuse and leaving does nothing', async () => {
		const keeper = createPhraseClipboard(() => undefined);
		await assert.rejects(keeper.copy('x'));
		await assert.rejects(keeper.empty());
		assert.doesNotThrow(() => keeper.leave());
	});

	it('the line after the tap keeps its final size while the clipboard is being emptied', () => {
		const clearing = renderToStaticMarkup(React.createElement(PhraseClipboardLine, { t, phrase: { ...phrase, copied: 'yes', clipboard: 'clearing' } }));
		assert.ok(clearing.includes('encrypt.clipboardCleared'), 'the likely answer holds the space');
		assert.match(clearing, /visibility:\s*hidden/);
		assert.match(clearing, /aria-hidden="true"/);
		assert.equal(clearing.includes('role="status"'), false, 'and nobody hears it before it is true');
		const cleared = renderToStaticMarkup(React.createElement(PhraseClipboardLine, { t, phrase: { ...phrase, copied: 'yes', clipboard: 'cleared' } }));
		assert.match(cleared, /role="status"/);
		assert.equal(/visibility/.test(cleared), false);
		assert.equal(renderToStaticMarkup(React.createElement(PhraseClipboardLine, { t, phrase })), '', 'never copied: no line');
	});

	it("says what it can't empty, and keeps the copied line short enough for the space it has", () => {
		const en = require('../src/locales/en.json');
		const es = require('../src/locales/es.json');
		for (const [name, messages] of [['en', en], ['es', es]]) {
			// Two lines on a phone: the line keeps 42px, and I've saved it sits under it.
			for (const key of ['copied']) {
				assert.ok(messages.encrypt[key].length <= 70, `${name} encrypt.${key} is ${messages.encrypt[key].length} characters`);
				assert.ok(messages.newPhrase[key].length <= 70, `${name} newPhrase.${key} is ${messages.newPhrase[key].length} characters`);
			}
			assert.match(messages.encrypt.clipboardCleared, /Win\+V/, `${name}: the clipboard history is named`);
		}
		assert.equal(/clear/i.test(en.encrypt.copied), false, 'the copied line promises no clearing');
	});
});
