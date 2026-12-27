'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// A window's backdrop closes it on a click that started AND ended on the backdrop
// (src/core/backdropDismiss.ts). The bug it fixes: selecting text in the Change password field and
// letting go past the window's edge is a click whose target is the backdrop (the browser sends a
// click to the nearest element holding both ends), and the window closed mid-selection.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const { createBackdropDismiss } = bundleClient(`export { createBackdropDismiss } from './src/core/backdropDismiss';`);

const backdrop = { name: 'backdrop' };
const field = { name: 'password field' };
const on = (target) => ({ target, currentTarget: backdrop });

describe('closing a window from its backdrop', () => {
	it('closes on a press that goes down and comes up on the backdrop', () => {
		let closed = 0;
		const handlers = createBackdropDismiss(() => { closed += 1; });
		handlers.onPointerDown(on(backdrop));
		handlers.onClick(on(backdrop));
		assert.equal(closed, 1);
	});

	it('stays open when a text selection starts in a field and ends past the window\u2019s edge', () => {
		let closed = 0;
		const handlers = createBackdropDismiss(() => { closed += 1; });
		handlers.onPointerDown(on(field));
		// The browser sends that click to the backdrop: it holds both ends.
		handlers.onClick(on(backdrop));
		assert.equal(closed, 0);
	});

	it('stays open for a press that starts on the backdrop and ends inside the window', () => {
		let closed = 0;
		const handlers = createBackdropDismiss(() => { closed += 1; });
		handlers.onPointerDown(on(backdrop));
		handlers.onClick(on(field));
		assert.equal(closed, 0);
	});

	it('does not carry an old press over to a later click', () => {
		let closed = 0;
		const handlers = createBackdropDismiss(() => { closed += 1; });
		handlers.onPointerDown(on(backdrop));
		handlers.onClick(on(field));
		// A click with no press of its own first (one made by the keyboard or a script).
		handlers.onClick(on(backdrop));
		assert.equal(closed, 0);
	});
});
