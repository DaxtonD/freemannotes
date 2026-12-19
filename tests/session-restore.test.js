'use strict';

// Which starts bring the last note back (sessionRestore.ts): a refresh, or a page the browser had
// dropped to save memory. Closing the app and opening it again doesn't: that starts on the notes
// (his report, 2026-12-18).

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isRestoredPage } = require('../src/core/sessionRestore.ts');

const fresh = { wasDiscarded: false, navigationType: 'navigate', windowSurvived: false };

describe('reopening the last note', () => {
	it('opening the app fresh does not', () => {
		assert.equal(isRestoredPage(fresh), false);
		assert.equal(isRestoredPage({ ...fresh, navigationType: null }), false, 'nor when the browser will not say');
	});

	it('a page the browser dropped and brought back does', () => {
		assert.equal(isRestoredPage({ ...fresh, wasDiscarded: true }), true);
		assert.equal(isRestoredPage({ ...fresh, navigationType: 'back_forward' }), true);
	});

	it('a refresh does', () => {
		assert.equal(isRestoredPage({ ...fresh, navigationType: 'reload' }), true);
		assert.equal(isRestoredPage({ ...fresh, windowSurvived: true }), true);
	});
});
