'use strict';

// Tests for NoteDocuments/pdfPageRenderer.ts: the PDF viewer's one-at-a-time render queue (the page
// on screen first, an off-screen render paused rather than thrown away when it's in the way, all of
// it paused during a pinch) and the keeper that holds on to pages scrolled out of the drawing window.
//
// pdf.js is faked: a "task" is just the object the queue hangs onContinue on, and a test plays
// pdf.js by calling onContinue between slices of drawing. That's the whole contract the queue has
// with pdf.js, so it's what these exercise.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPdfPageRenderer } = require('../src/components/NoteDocuments/pdfPageRenderer.ts');

const VIEW = { top: 0, bottom: 800, left: 0, right: 400 };
const ON_SCREEN = { top: 100, bottom: 600, left: 0, right: 400 };
const MOSTLY_ON_SCREEN = { top: -50, bottom: 790, left: 0, right: 400 };
const JUST_BELOW = { top: 1000, bottom: 1500, left: 0, right: 400 };
const FAR_BELOW = { top: 4000, bottom: 4500, left: 0, right: 400 };

// Lets queued microtasks (the queue's deferred start) and promise callbacks run.
const settle = () => new Promise((resolve) => setImmediate(resolve));

function makeRenderer(keepPixels = 100) {
	return createPdfPageRenderer({
		getView: () => VIEW,
		budget: { maxCanvasPixels: 1000, keepPixels },
	});
}

function makeJob(name, rect, events, kind = 'page') {
	const state = { started: 0, slices: 0, task: null, resolve: null };
	const job = {
		host: { getBoundingClientRect: () => rect },
		kind,
		run: (attach) => new Promise((resolve) => {
			state.started += 1;
			events.push(`${name}:start`);
			state.task = { onContinue: null };
			attach(state.task);
			state.resolve = resolve;
		}),
	};
	return {
		job,
		state,
		// pdf.js finishing a slice and asking whether to draw the next one.
		slice: () => state.task.onContinue(() => {
			state.slices += 1;
			events.push(`${name}:slice`);
		}),
		finish: () => {
			events.push(`${name}:done`);
			state.resolve();
		},
	};
}

describe('pdf render queue', () => {
	it('starts the page on screen first, even when it asked last', async () => {
		const events = [];
		const renderer = makeRenderer();
		const far = makeJob('far', FAR_BELOW, events);
		const near = makeJob('near', JUST_BELOW, events);
		const shown = makeJob('shown', ON_SCREEN, events);
		renderer.schedule(far.job);
		renderer.schedule(near.job);
		renderer.schedule(shown.job);
		await settle();
		assert.deepEqual(events, ['shown:start']);
	});

	it('runs one render at a time, then the nearest off-screen page', async () => {
		const events = [];
		const renderer = makeRenderer();
		const far = makeJob('far', FAR_BELOW, events);
		const near = makeJob('near', JUST_BELOW, events);
		const shown = makeJob('shown', ON_SCREEN, events);
		renderer.schedule(far.job);
		renderer.schedule(near.job);
		renderer.schedule(shown.job);
		await settle();
		shown.finish();
		await settle();
		assert.deepEqual(events, ['shown:start', 'shown:done', 'near:start']);
		near.finish();
		await settle();
		assert.deepEqual(events.slice(-2), ['near:done', 'far:start']);
	});

	it('pauses an off-screen render for a page on screen, then carries on where it stopped', async () => {
		const events = [];
		const renderer = makeRenderer();
		const near = makeJob('near', JUST_BELOW, events);
		renderer.schedule(near.job);
		await settle();
		near.slice();
		assert.equal(near.state.slices, 1);

		const shown = makeJob('shown', ON_SCREEN, events);
		renderer.schedule(shown.job);
		await settle();
		// Still near's turn until it reaches the end of a slice.
		assert.equal(shown.state.started, 0);

		near.slice();
		await settle();
		assert.equal(near.state.slices, 1, 'held at the slice boundary, not drawn on');
		assert.equal(shown.state.started, 1);

		shown.finish();
		await settle();
		assert.equal(near.state.slices, 2, 'resumed');
		assert.equal(near.state.started, 1, 'resumed, never restarted');
	});

	it('does not swap between two pages that are both on screen', async () => {
		const events = [];
		const renderer = makeRenderer();
		const first = makeJob('first', ON_SCREEN, events);
		renderer.schedule(first.job);
		await settle();
		const bigger = makeJob('bigger', MOSTLY_ON_SCREEN, events);
		renderer.schedule(bigger.job);
		await settle();
		first.slice();
		await settle();
		assert.equal(first.state.slices, 1);
		assert.equal(bigger.state.started, 0);
	});

	it('draws the whole page before the sharper redraw of it', async () => {
		const events = [];
		const renderer = makeRenderer();
		const detail = makeJob('detail', ON_SCREEN, events, 'detail');
		const page = makeJob('page', ON_SCREEN, events);
		renderer.schedule(detail.job);
		renderer.schedule(page.job);
		await settle();
		assert.deepEqual(events, ['page:start']);
	});

	it('pauses everything while a pinch is moving, and picks it back up after', async () => {
		const events = [];
		const renderer = makeRenderer();
		const near = makeJob('near', JUST_BELOW, events);
		renderer.schedule(near.job);
		await settle();
		renderer.hold(true);
		near.slice();
		await settle();
		assert.equal(near.state.slices, 0);

		const other = makeJob('other', FAR_BELOW, events);
		renderer.schedule(other.job);
		await settle();
		assert.equal(other.state.started, 0, 'nothing new starts while held');

		renderer.hold(false);
		await settle();
		assert.equal(near.state.slices, 1);
		assert.equal(other.state.started, 0);
	});

	it('never starts a render that was taken back out', async () => {
		const events = [];
		const renderer = makeRenderer();
		const shown = makeJob('shown', ON_SCREEN, events);
		const near = makeJob('near', JUST_BELOW, events);
		renderer.schedule(shown.job);
		const unscheduleNear = renderer.schedule(near.job);
		await settle();
		unscheduleNear();
		shown.finish();
		await settle();
		assert.deepEqual(events, ['shown:start', 'shown:done']);
	});

	it('frees the slot straight away when the running render is taken out', async () => {
		const events = [];
		const renderer = makeRenderer();
		const shown = makeJob('shown', ON_SCREEN, events);
		const unscheduleShown = renderer.schedule(shown.job);
		await settle();
		unscheduleShown();
		const next = makeJob('next', JUST_BELOW, events);
		renderer.schedule(next.job);
		await settle();
		// shown's own promise never settled (its owner cancels the pdf.js task), and next didn't wait for it.
		assert.equal(next.state.started, 1);
		// Calling it again after it's gone is harmless.
		unscheduleShown();
	});
});

describe('pdf page keeper', () => {
	it('lets go of the page left longest ago once over budget', () => {
		const renderer = makeRenderer(10);
		const released = [];
		renderer.keep(1, 4, () => released.push(1));
		renderer.keep(2, 4, () => released.push(2));
		assert.deepEqual(released, []);
		renderer.keep(3, 4, () => released.push(3));
		assert.deepEqual(released, [1]);
	});

	it('counts a page kept again as left most recently', () => {
		const renderer = makeRenderer(10);
		const released = [];
		renderer.keep(1, 4, () => released.push(1));
		renderer.keep(2, 4, () => released.push(2));
		renderer.keep(1, 4, () => released.push(1));
		renderer.keep(3, 4, () => released.push(3));
		assert.deepEqual(released, [2]);
	});

	it('never throws away a page that came back into the drawing window', () => {
		const renderer = makeRenderer(10);
		const released = [];
		renderer.keep(1, 4, () => released.push(1));
		renderer.keep(2, 4, () => released.push(2));
		renderer.unkeep(1);
		renderer.keep(3, 4, () => released.push(3));
		assert.deepEqual(released, []);
		renderer.keep(4, 8, () => released.push(4));
		assert.deepEqual(released, [2, 3]);
	});

	it('releases a page bigger than the whole budget straight away', () => {
		const renderer = makeRenderer(10);
		const released = [];
		renderer.keep(1, 11, () => released.push(1));
		assert.deepEqual(released, [1]);
	});

	it('releases everything kept when a different file is loaded', () => {
		const renderer = makeRenderer(100);
		const released = [];
		renderer.keep(1, 4, () => released.push(1));
		renderer.keep(2, 4, () => released.push(2));
		renderer.releaseKept();
		assert.deepEqual(released.sort(), [1, 2]);
		// Nothing left to release twice.
		renderer.keep(3, 200, () => released.push(3));
		assert.deepEqual(released.sort(), [1, 2, 3]);
	});
});
