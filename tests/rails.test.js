'use strict';

// Ladder rails (drawings release 4b, rails.ts and railsShape.ts): one rail pair is a rectangle whose
// left and right edges are the rails. Add rails finds the biggest clear area in view (control rails
// often share a page with the power circuit), wires tee onto a rail and follow it when the pair
// moves, and a tap between the rails is not a tap on the rails.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { largestClearRect, newRails, railsInfo, railsPlacement } = require('../src/components/NoteDocuments/markup/rails.ts');
const { nearestOnRails, railsCoreLines, railsHit, railsLabels, railsPath } = require('../src/components/NoteDocuments/markup/railsShape.ts');
const { followWires, snapWireEnd } = require('../src/components/NoteDocuments/markup/wires.ts');
const { isFillableMarkup, isRailsMarkup, isRotatable } = require('../src/components/NoteDocuments/markup/markupTypes.ts');

const rails = (extra = {}) => newRails({ id: 'rails', page: 1, box: { x: 100, y: 100, w: 400, h: 300 }, color: '#000000', width: 2, now: 1, ...extra });

describe('finding clear space', () => {
	it('an empty region is clear all the way across', () => {
		const clear = largestClearRect({ x: 0, y: 0, w: 600, h: 600 }, []);
		assert.equal(clear.x, 0);
		assert.equal(clear.y, 0);
		assert.ok(clear.w >= 594 && clear.h >= 594);
	});

	it('steps round what is already drawn', () => {
		// The power circuit down the left 40%.
		const clear = largestClearRect({ x: 0, y: 0, w: 600, h: 600 }, [{ x: 0, y: 0, w: 240, h: 600 }]);
		assert.ok(clear.x >= 240, `starts at ${clear.x}`);
		assert.ok(clear.w >= 340);
	});

	it('nothing clear is null', () => {
		assert.equal(largestClearRect({ x: 0, y: 0, w: 100, h: 100 }, [{ x: -10, y: -10, w: 200, h: 200 }]), null);
	});

	it('a new pair lands beside the power circuit, not on it, about half the page tall', () => {
		const power = { id: 'p', kind: 'rect', page: 1, color: '#000000', width: 2, x: 20, y: 20, w: 280, h: 560, createdAt: 1, updatedAt: 1 };
		const box = railsPlacement({ x: 0, y: 0, w: 792, h: 612 }, [power], { width: 792, height: 612 });
		assert.ok(box.x > 300, `x ${box.x}`);
		assert.ok(box.x + box.w <= 792);
		assert.equal(box.h, 306);
	});
});

describe('the pair itself', () => {
	it('is a rectangle with rails, starting at 100 and 200, that never turns or fills', () => {
		const pair = rails();
		assert.equal(pair.kind, 'rect');
		assert.deepEqual(pair.rails, { left: '100', right: '200' });
		assert.equal(isRailsMarkup(pair), true);
		assert.equal(isRotatable(pair), false);
		assert.equal(isFillableMarkup(pair), false);
		// Labels are cut to 12 characters; only a real `true` gives it a transformer.
		assert.deepEqual(railsInfo({ ...pair, rails: { left: 'X1-way-too-long-label', right: 'X2', transformer: 'yes' } }), { left: 'X1-way-too-l', right: 'X2' });
	});

	it('draws two rails, or with a transformer the leads and coil across the top', () => {
		assert.equal(railsPath(rails()), 'M100 100V400M500 100V400');
		const withTransformer = { ...rails(), rails: { left: '100', right: '200', transformer: true } };
		const path = railsPath(withTransformer);
		assert.ok(path.startsWith('M100 400V100H'));
		assert.equal((path.match(/A/g) || []).length, 6, 'six bumps');
		assert.ok(path.endsWith('H500V400'));
		assert.equal(railsCoreLines(withTransformer).length, 2);
		assert.equal(railsCoreLines(rails()).length, 0);
	});

	it('labels sit over each rail top, and an empty label is left out', () => {
		const labels = railsLabels({ ...rails(), rails: { left: '100', right: '' } });
		assert.equal(labels.length, 1);
		assert.equal(labels[0].x, 100);
		assert.ok(labels[0].y < 100);
	});

	it('is hit on a rail, not between them', () => {
		const pair = rails();
		assert.equal(railsHit(pair, 102, 250, 4), true);
		assert.equal(railsHit(pair, 498, 250, 4), true);
		assert.equal(railsHit(pair, 300, 250, 4), false, 'the rungs live between the rails');
		assert.equal(railsHit(pair, 300, 100, 4), false, 'no top without a transformer');
		assert.equal(railsHit({ ...pair, rails: { left: '1', right: '2', transformer: true } }, 300, 99, 4), true);
	});

	it('the nearest point is on whichever rail is closer', () => {
		assert.deepEqual(nearestOnRails(rails(), 140, 250), { side: 'left', along: 0.5, x: 100, y: 250, distance: 40 });
		assert.equal(nearestOnRails(rails(), 470, 400).side, 'right');
	});
});

describe('wires on rails', () => {
	const coil = { id: 'coil', kind: 'symbol', page: 1, color: '#000000', width: 2, x: 200, y: 220, w: 100, h: 60, symbol: 'schCoil', createdAt: 1, updatedAt: 1 };

	it('a wire end near a rail tees onto it, saying which rail', () => {
		const snap = snapWireEnd([rails(), coil], 1, 106, 250, 8);
		assert.equal(snap.kind, 'tee');
		assert.deepEqual(snap.anchor, { id: 'rails', along: 0.5, side: 'left' });
		assert.deepEqual({ x: snap.x, y: snap.y }, { x: 100, y: 250 });
	});

	it('moving the pair takes the rung with it', () => {
		const rung = { id: 'rung', kind: 'ink', page: 1, color: '#000000', width: 2, straight: true, points: [100, 250, 200, 250], wire: { route: 'h', from: { id: 'rails', along: 0.5, side: 'left' }, to: { id: 'coil', terminal: 0 }, fromEnd: 'tee' }, createdAt: 1, updatedAt: 1 };
		const moved = { ...rails(), x: 60 };
		const [updated] = followWires(['rails'], [moved, coil, rung], 2);
		assert.deepEqual(updated.points, [60, 250, 200, 250]);
		assert.equal(updated.wire.fromEnd, 'tee');
	});
});
