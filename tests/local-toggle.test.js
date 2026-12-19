'use strict';

// On/off appearance settings kept on this device (localToggle.ts), and that cards coloured from
// their banner (noteBannerCardColors.ts) are OFF until someone turns them on (his ask, 2026-12-18).

require('ts-node/register/transpile-only');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const store = new Map();
global.window = {
	localStorage: {
		getItem: (key) => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => store.set(key, String(value)),
	},
};
const { createLocalToggle } = require('../src/core/localToggle.ts');

describe('local toggle', () => {
	beforeEach(() => store.clear());

	it('is its default until someone chooses, and the choice sticks either way', () => {
		assert.equal(createLocalToggle('a', true).get(), true);
		assert.equal(createLocalToggle('b', false).get(), false);
		createLocalToggle('a', true).set(false);
		createLocalToggle('b', false).set(true);
		assert.equal(createLocalToggle('a', true).get(), false);
		assert.equal(createLocalToggle('b', false).get(), true);
	});

	it('tells everything showing it', () => {
		const toggle = createLocalToggle('c', false);
		let heard = 0;
		const stop = toggle.subscribe(() => { heard += 1; });
		toggle.set(true);
		stop();
		toggle.set(false);
		assert.equal(heard, 1);
	});

	it('cards start in their own colours, not their banner\'s', () => {
		assert.equal(require('../src/core/noteBannerCardColors.ts').doesBannerColorCard(), false);
	});
});
