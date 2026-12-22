'use strict';

// The image viewer's zoom and pan arithmetic (src/components/NoteMedia/zoomPanMath.ts).
//
// The rule everything rests on: the bit of picture under your fingers stays under your fingers.
// Before this, a pinch only changed the scale, so the picture always grew out of its own middle
// and moving both fingers did nothing at all.
//
// Run individually:  node --test tests/image-zoom-math.test.js

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zoom = require('../src/components/NoteMedia/zoomPanMath.ts');

// A landscape photo filling the width of a phone-ish stage. Zoomed 2x or more it overflows both
// ways, so nothing below is pulled back by an edge unless the test means it to be.
const image = { width: 400, height: 300 };
const stage = { width: 400, height: 500 };

/** Where picture point p (unscaled, from its centre) is on screen, measured from the stage's middle. */
const onScreen = (t, p) => ({ x: t.x + t.scale * p.x, y: t.y + t.scale * p.y });
/** Which picture point is at screen point q. */
const underPoint = (t, q) => ({ x: (q.x - t.x) / t.scale, y: (q.y - t.y) / t.scale });
const close = (actual, expected, label) => {
	assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} vs ${expected}`);
};

describe('zooming around a point', () => {
	it('keeps the bit of picture under the focal point where it is', () => {
		const focal = { x: 120, y: -60 };
		const before = { scale: 1.5, x: 30, y: -10 };
		const grabbed = underPoint(before, focal);
		const after = zoom.zoomAround(before, focal, 3);
		const now = onScreen(after, grabbed);
		close(now.x, focal.x, 'x');
		close(now.y, focal.y, 'y');
		assert.equal(after.scale, 3);
	});
});

describe('pinch', () => {
	it('zooms around the point between the fingers, not the middle of the screen', () => {
		const start = { ...zoom.IDENTITY };
		const startMid = { x: 100, y: 50 };
		const grabbed = underPoint(start, startMid);
		// Fingers spread apart without moving their midpoint: 2x.
		const t = zoom.pinchTransform({ start, startMid, startDistance: 100, mid: startMid, distance: 200, image, stage });
		close(t.scale, 2, 'scale');
		const now = onScreen(t, grabbed);
		close(now.x, startMid.x, 'x');
		close(now.y, startMid.y, 'y');
	});

	it('moving both fingers moves the picture with them', () => {
		const start = { scale: 2, x: 0, y: 0 };
		const startMid = { x: 0, y: 0 };
		// Same spread, midpoint moved 60px left and 40px down: a two-finger pan.
		const t = zoom.pinchTransform({ start, startMid, startDistance: 150, mid: { x: -60, y: 40 }, distance: 150, image, stage });
		close(t.scale, 2, 'scale');
		close(t.x, -60, 'x');
		close(t.y, 40, 'y');
	});

	it('stretches past 4x and under 1x instead of stopping dead, and settles back', () => {
		const start = { scale: 3, x: 0, y: 0 };
		const over = zoom.pinchTransform({ start, startMid: { x: 0, y: 0 }, startDistance: 100, mid: { x: 0, y: 0 }, distance: 300, image, stage });
		assert.ok(over.scale > zoom.MAX_SCALE && over.scale < 9, `soft past the top: ${over.scale}`);
		assert.equal(zoom.settleTransform(over, image, stage).scale, zoom.MAX_SCALE);
		const under = zoom.pinchTransform({ start: zoom.IDENTITY, startMid: { x: 0, y: 0 }, startDistance: 200, mid: { x: 0, y: 0 }, distance: 50, image, stage });
		assert.ok(under.scale < 1 && under.scale >= 0.6, `soft under 1x: ${under.scale}`);
		assert.deepEqual(zoom.settleTransform(under, image, stage), zoom.IDENTITY);
	});

	it('a pinch past 4x settles around the fingers, not the middle', () => {
		const focal = { x: 150, y: 80 };
		const over = { scale: 5, x: -200, y: -100 };
		const grabbed = underPoint(over, focal);
		const settled = zoom.settleTransform(over, image, stage, focal);
		assert.equal(settled.scale, 4);
		// Inside the edges at 4x this one needs no clamping, so the point stays exactly put.
		const now = onScreen(settled, grabbed);
		close(now.x, focal.x, 'x');
		close(now.y, focal.y, 'y');
	});
});

describe('edges', () => {
	it('a picture smaller than the stage cannot be moved at all', () => {
		assert.deepEqual(zoom.panBounds(image, stage, 1), { maxX: 0, maxY: 0 });
		assert.deepEqual(zoom.clampOffsets({ scale: 1, x: 50, y: -20 }, image, stage), { scale: 1, x: 0, y: 0 });
	});

	it('zoomed in, it moves as far as its edges and no further once it settles', () => {
		// 400px wide at 3x is 1200: 400 of slack each way. 300 tall is 900 against 500: 200.
		assert.deepEqual(zoom.panBounds(image, stage, 3), { maxX: 400, maxY: 200 });
		assert.deepEqual(zoom.clampOffsets({ scale: 3, x: 900, y: -300 }, image, stage), { scale: 3, x: 400, y: -200 });
	});

	it('while the zoomed picture is still shorter than the stage, a pinch is pulled back toward the middle', () => {
		const tall = { width: 400, height: 900 };
		// 300 tall at 2x is 600, under 900: no room to move up or down, so it stretches back.
		const t = zoom.pinchTransform({ start: zoom.IDENTITY, startMid: { x: 0, y: 200 }, startDistance: 100, mid: { x: 0, y: 200 }, distance: 200, image, stage: tall });
		assert.ok(Math.abs(t.y) < 200, `pulled toward the middle: ${t.y}`);
		assert.equal(zoom.settleTransform(t, image, tall).y, 0);
	});

	it('past an edge it still follows the finger, less and less', () => {
		const a = zoom.rubberBand(450, 400, 400);
		const b = zoom.rubberBand(600, 400, 400);
		const c = zoom.rubberBand(2000, 400, 400);
		assert.ok(a > 400 && a < 450, `a ${a}`);
		assert.ok(b > a && b - 400 < 200, `b ${b}`);
		assert.ok(c > b && c < 400 + 400, `never more than a stage away: ${c}`);
		assert.equal(zoom.rubberBand(-450, 400, 400), -a);
		assert.equal(zoom.rubberBand(123, 400, 400), 123);
	});

	it('one finger on a zoomed picture pans it and stretches past the edge', () => {
		const t = zoom.panTransform({ scale: 3, x: 350, y: 0 }, { x: 200, y: 0 }, image, stage);
		assert.ok(t.x > 400 && t.x < 550, `stretched: ${t.x}`);
	});
});

describe('flick and swipe', () => {
	it('a flick on a zoomed picture glides on, and stops at the edge', () => {
		const t = { scale: 3, x: 0, y: 0 };
		const glided = zoom.flingTarget(t, { x: -1, y: 0 }, image, stage);
		close(glided.x, -300, 'glides v * 300ms');
		const far = zoom.flingTarget(t, { x: -5, y: 0 }, image, stage);
		close(far.x, -400, 'stops at the edge');
	});

	it('unzoomed: on to the next picture after a good swipe or a flick, not a nudge', () => {
		const base = { stageWidth: 400, hasNext: true, hasPrevious: true };
		assert.equal(zoom.swipeDecision({ ...base, dx: -120, vx: 0 }), 'next');
		assert.equal(zoom.swipeDecision({ ...base, dx: 120, vx: 0 }), 'previous');
		assert.equal(zoom.swipeDecision({ ...base, dx: -40, vx: -0.8 }), 'next');
		assert.equal(zoom.swipeDecision({ ...base, dx: -40, vx: 0.1 }), null);
		// Dragged left a long way but flicked back right at the end: not a flick to the next one.
		assert.equal(zoom.swipeDecision({ ...base, dx: -40, vx: 0.8 }), null);
		assert.equal(zoom.swipeDecision({ ...base, dx: -10, vx: -2 }), null);
		assert.equal(zoom.swipeDecision({ ...base, dx: -200, vx: 0, hasNext: false }), null);
	});

	it('velocity comes from the last moments of the drag, so stopping before lifting means no flick', () => {
		const moving = [{ t: 0, x: 0, y: 0 }, { t: 16, x: -16, y: 0 }, { t: 32, x: -32, y: 0 }];
		close(zoom.velocityFrom(moving).x, -1, 'moving');
		const stopped = [...moving, { t: 250, x: -32, y: 0 }];
		close(zoom.velocityFrom(stopped).x, 0, 'held still, then lifted');
		assert.deepEqual(zoom.velocityFrom([{ t: 0, x: 0, y: 0 }]), { x: 0, y: 0 });
	});

	it('a hair over 1x counts as not zoomed', () => {
		assert.equal(zoom.isZoomed({ scale: 1.01, x: 0, y: 0 }), false);
		assert.equal(zoom.isZoomed({ scale: 1.2, x: 0, y: 0 }), true);
		assert.deepEqual(zoom.settleTransform({ scale: 1.015, x: 3, y: 2 }, image, stage), zoom.IDENTITY);
	});
});
