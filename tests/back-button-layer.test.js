'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The phone's Back button for a screen inside a window (src/core/backButtonLayer.ts). The history
// here is a fake one that behaves like a browser's where it matters: back() doesn't move at once,
// it fires popstate later, after whatever the caller does next. And App has a listener of its own
// on the same event, which applies the entry it lands on, so a hand-over to another window is
// checked against it: the other window's entry has to end up on top of that, with no orphan of
// ours underneath for a later Back to land on.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { createBackButtonLayer } from './src/core/backButtonLayer';
	export { isMobileDismissLayerHistoryState, WORKSPACE_CREATE_HISTORY_KEY, DEVICE_CHECK_HISTORY_KEY } from './src/core/overlayHistory';
`);

const KEY = '__testLayer';

function fakeHistory(initial) {
	const entries = [initial];
	let index = 0;
	const listeners = [];
	const queued = [];
	const history = {
		get state() { return entries[index]; },
		pushState(state) {
			entries.splice(index + 1);
			entries.push(state);
			index = entries.length - 1;
		},
		back() {
			queued.push(() => {
				if (index === 0) return;
				index -= 1;
				for (const listener of [...listeners]) listener();
			});
		},
	};
	return {
		history,
		entries: () => entries.slice(0, index + 1),
		listen: (listener) => listeners.push(listener),
		/** The user presses Back. */
		pressBack: () => history.back(),
		/** Lets queued popstates (and tasks queued after them) run, in order. */
		settle() {
			while (queued.length) queued.shift()();
		},
		queueTask: (run) => queued.push(run),
	};
}

function makeLayer(world, target, fallback = () => assert.fail('fallback should not run')) {
	const layer = app.createBackButtonLayer({
		key: KEY,
		history: world.history,
		afterThisEvent: world.queueTask,
		target,
		fallback,
	});
	world.listen(() => layer.onPopState());
	return layer;
}

describe('the Back button layer', () => {
	it('puts one entry on top, and Back does what the screen showing says', () => {
		const world = fakeHistory({ window: 'workspaces' });
		let backs = 0;
		const layer = makeLayer(world, () => ({ onBack: () => { backs += 1; }, disabled: false }));
		layer.open();
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }, { [KEY]: true }]);
		world.pressBack();
		world.settle();
		assert.equal(backs, 1);
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }]);
	});

	it('keeps one entry however many screens it shows, and Back follows the current one', () => {
		const world = fakeHistory({ window: 'workspaces' });
		const pressed = [];
		let screen = 'name';
		const layer = makeLayer(world, () => ({ onBack: () => pressed.push(screen), disabled: false }));
		layer.open();
		screen = 'phrase';
		screen = 'check';
		assert.equal(world.entries().length, 2);
		world.pressBack();
		world.settle();
		assert.deepEqual(pressed, ['check']);
	});

	it('ignores Back while the screen\u2019s own button is greyed, and puts its entry back', () => {
		const world = fakeHistory({ window: 'workspaces' });
		let backs = 0;
		let disabled = true;
		const layer = makeLayer(world, () => ({ onBack: () => { backs += 1; }, disabled }));
		layer.open();
		world.pressBack();
		world.settle();
		assert.equal(backs, 0);
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }, { [KEY]: true }]);
		disabled = false;
		world.pressBack();
		world.settle();
		assert.equal(backs, 1);
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }]);
	});

	it('takes its entry away when a button closes it, and only once', () => {
		const world = fakeHistory({ window: 'workspaces' });
		const layer = makeLayer(world, () => ({ onBack: () => undefined, disabled: false }));
		layer.open();
		layer.close();
		world.settle();
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }]);
		// Closed again by the same unmount after Back already took the entry: nothing more goes.
		layer.open();
		world.pressBack();
		world.settle();
		layer.close();
		world.settle();
		assert.deepEqual(world.entries(), [{ window: 'workspaces' }]);
	});

	it('hands over to another window without leaving an orphan entry under it', () => {
		const world = fakeHistory({ app: 'grid' });
		// App's own listener: applies whatever it lands on.
		let applied = null;
		world.listen(() => { applied = world.history.state; });
		const layer = makeLayer(world, () => ({ onBack: () => assert.fail('not a Back'), disabled: false }));
		layer.open();
		let opened = false;
		layer.leaveThen(() => {
			opened = true;
			// The account window pushes its own entry, as App's overlays do.
			world.history.pushState({ app: 'account' });
		});
		assert.equal(opened, false, 'the next window waits until the entry is gone');
		world.settle();
		assert.equal(opened, true);
		assert.deepEqual(applied, { app: 'grid' }, 'App applied the entry under ours before the next window opened');
		assert.deepEqual(world.entries(), [{ app: 'grid' }, { app: 'account' }]);
		// And the layer's own close (its unmount) doesn't step back again.
		layer.close();
		world.settle();
		assert.deepEqual(world.entries(), [{ app: 'grid' }, { app: 'account' }]);
	});

	it('hands over at once when it has no entry (a computer, or not open)', () => {
		const world = fakeHistory({ app: 'grid' });
		const layer = makeLayer(world, () => null);
		let opened = false;
		layer.leaveThen(() => { opened = true; });
		assert.equal(opened, true);
	});

	it('takes the first of two hand-overs and drops the second', () => {
		const world = fakeHistory({ app: 'grid' });
		const layer = makeLayer(world, () => null);
		layer.open();
		const ran = [];
		layer.leaveThen(() => ran.push('first'));
		layer.leaveThen(() => ran.push('second'));
		world.settle();
		assert.deepEqual(ran, ['first']);
		assert.deepEqual(world.entries(), [{ app: 'grid' }]);
	});

	it('does nothing when it lands on its own entry, or after its entry is gone', () => {
		const world = fakeHistory({ app: 'root' });
		world.history.pushState({ app: 'grid' });
		let backs = 0;
		const layer = makeLayer(world, () => ({ onBack: () => { backs += 1; }, disabled: false }));
		layer.open();
		// Something opened above it and went away again: still on our screen.
		world.history.pushState({ above: true });
		world.pressBack();
		world.settle();
		assert.equal(backs, 0);
		// Two quick Backs: the first is ours, the second is App's business.
		world.pressBack();
		world.pressBack();
		world.settle();
		assert.equal(backs, 1);
		assert.deepEqual(world.entries(), [{ app: 'root' }]);
	});

	it('closes the layer when no screen says what Back does', () => {
		const world = fakeHistory({ app: 'grid' });
		let fellBack = 0;
		const layer = makeLayer(world, () => null, () => { fellBack += 1; });
		layer.open();
		world.pressBack();
		world.settle();
		assert.equal(fellBack, 1);
	});
});

describe('App knows these entries are still inside the app', () => {
	it('recognises the New workspace screen', () => {
		assert.equal(app.isMobileDismissLayerHistoryState({ [app.WORKSPACE_CREATE_HISTORY_KEY]: true }), true);
	});

	it('recognises the device checks for encrypted workspaces', () => {
		assert.equal(app.isMobileDismissLayerHistoryState({ [app.DEVICE_CHECK_HISTORY_KEY]: true }), true);
	});
});
