'use strict';

// Wires (drawings release 4, wires.ts): lines that hold onto symbols. Routing, where they attach,
// and that they stay attached: move a symbol and its wires follow, delete it and the end goes
// loose where it was, put it back (Undo) and the wire is attached again.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
	followWires,
	isWire,
	nearestAlong,
	pointAlong,
	remapWireAnchors,
	routeForDrag,
	snapWireEnd,
	symbolTerminals,
	wireInfo,
	wireRoutePoints,
	wireWidthFor,
} = require('../src/components/NoteDocuments/markup/wires.ts');

const symbol = (id, x, y, extra = {}) => ({
	id, kind: 'symbol', page: 1, color: '#000000', width: 2, x, y, w: 100, h: 60, symbol: 'schCoil', createdAt: 1, updatedAt: 1, ...extra,
});

const wire = (id, points, info, extra = {}) => ({
	id, kind: 'ink', page: 1, color: '#000000', width: 2, points, straight: true, wire: { route: 'h', ...info }, createdAt: 1, updatedAt: 1, ...extra,
});

const close = (actual, expected) => {
	assert.ok(Math.abs(actual - expected) < 0.02, `${actual} is not ${expected}`);
};

describe('wire routing', () => {
	it('square goes the first way, bends once, then the other way', () => {
		assert.deepEqual(wireRoutePoints({ x: 0, y: 0 }, { x: 100, y: 50 }, 'h'), [0, 0, 100, 0, 100, 50]);
		assert.deepEqual(wireRoutePoints({ x: 0, y: 0 }, { x: 100, y: 50 }, 'v'), [0, 0, 0, 50, 100, 50]);
	});

	it('no bend when the ends line up, and straight is end to end', () => {
		assert.deepEqual(wireRoutePoints({ x: 0, y: 30 }, { x: 100, y: 30 }, 'h'), [0, 30, 100, 30]);
		assert.deepEqual(wireRoutePoints({ x: 0, y: 30 }, { x: 100, y: 30 }, 'v'), [0, 30, 100, 30]);
		assert.deepEqual(wireRoutePoints({ x: 0, y: 0 }, { x: 100, y: 50 }, 'straight'), [0, 0, 100, 50]);
	});

	it('square runs go the way the drag went first', () => {
		assert.equal(routeForDrag(false, 40, 10), 'h');
		assert.equal(routeForDrag(false, 4, -30), 'v');
		assert.equal(routeForDrag(true, 40, 10), 'straight');
	});

	it('finds points along a polyline and the nearest point on one', () => {
		const points = [0, 0, 100, 0, 100, 100];
		assert.deepEqual(pointAlong(points, 0.25), { x: 50, y: 0 });
		assert.deepEqual(pointAlong(points, 0.75), { x: 100, y: 50 });
		const near = nearestAlong(points, 104, 50);
		assert.equal(near.x, 100);
		assert.equal(near.y, 50);
		assert.equal(near.distance, 4);
		assert.equal(near.along, 0.75);
	});
});

describe('terminals', () => {
	it("a schematic symbol's own terminals, turned with it", () => {
		const coil = symbol('a', 100, 200);
		assert.deepEqual(symbolTerminals(coil), [{ x: 100, y: 230 }, { x: 200, y: 230 }]);
		const turned = symbolTerminals(symbol('b', 100, 200, { rotation: 90 }));
		close(turned[0].x, 150);
		close(turned[0].y, 180);
		close(turned[1].x, 150);
		close(turned[1].y, 280);
	});

	it('any other symbol gets the middle of each side', () => {
		const receptacle = { ...symbol('r', 0, 0), symbol: 'receptacleDuplex', w: 100, h: 100 };
		assert.deepEqual(symbolTerminals(receptacle), [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }]);
	});
});

describe('snapping a wire end', () => {
	const coil = symbol('coil', 100, 200);
	const run = wire('run', [0, 400, 300, 400], {});
	const items = [coil, run];

	it('a terminal within reach wins', () => {
		const snap = snapWireEnd(items, 1, 205, 226, 8);
		assert.equal(snap.kind, 'terminal');
		assert.deepEqual(snap.anchor, { id: 'coil', terminal: 1 });
		assert.deepEqual({ x: snap.x, y: snap.y }, { x: 200, y: 230 });
	});

	it('the middle of a wire is a tee, at a fraction along it', () => {
		const snap = snapWireEnd(items, 1, 150, 405, 8);
		assert.equal(snap.kind, 'tee');
		assert.deepEqual(snap.anchor, { id: 'run', along: 0.5 });
		assert.deepEqual({ x: snap.x, y: snap.y }, { x: 150, y: 400 });
	});

	it("near a wire's own end isn't a tee, a wire can't tee onto itself, and nothing near is free", () => {
		assert.equal(snapWireEnd(items, 1, 3, 402, 8).kind, 'free');
		assert.equal(snapWireEnd(items, 1, 150, 405, 8, 'run').kind, 'free');
		assert.deepEqual(snapWireEnd(items, 1, 600, 600, 8), { x: 600, y: 600, kind: 'free' });
		assert.equal(snapWireEnd(items, 2, 205, 226, 8).kind, 'free', 'other pages are other pages');
	});
});

describe('wires follow what they are on', () => {
	const a = symbol('a', 100, 100);
	const b = symbol('b', 400, 100);
	const ab = wire('ab', [200, 130, 400, 130], { from: { id: 'a', terminal: 1 }, to: { id: 'b', terminal: 0 } });

	it('moving a symbol routes its wire again, square', () => {
		const moved = { ...b, y: 200 };
		const [updated] = followWires(['b'], [a, moved, ab], 99);
		assert.deepEqual(updated.points, [200, 130, 400, 130, 400, 230]);
		assert.equal(updated.updatedAt, 99);
		assert.equal(updated.wire.toEnd, undefined);
	});

	it('a wire teed onto a wire follows when that one moves', () => {
		const c = symbol('c', 250, 300);
		const tee = wire('tee', [250, 330, 300, 330, 300, 130], { from: { id: 'c', terminal: 0 }, to: { id: 'ab', along: 0.5 } }, { wire: { route: 'h', from: { id: 'c', terminal: 0 }, to: { id: 'ab', along: 0.5 }, toEnd: 'tee' } });
		const movedA = { ...a, x: 0 };
		const updated = followWires(['a'], [movedA, b, ab, c, tee], 5);
		const newAb = updated.find((item) => item.id === 'ab');
		const newTee = updated.find((item) => item.id === 'tee');
		assert.deepEqual(newAb.points, [100, 130, 400, 130]);
		// The wire it's on got longer; the tee stays at x 300, where it was put.
		assert.deepEqual(newTee.points, [250, 330, 300, 330, 300, 130]);
		assert.ok(Math.abs(newTee.wire.to.along - 2 / 3) < 0.001);
		assert.equal(newTee.wire.toEnd, 'tee');
	});

	it('deleting a symbol leaves a loose end where it was; putting it back reattaches', () => {
		const [loose] = followWires(['b'], [a, ab], 7);
		assert.deepEqual(loose.points, ab.points, 'the end stays where it was');
		assert.equal(loose.wire.toEnd, 'loose');
		assert.deepEqual(loose.wire.to, { id: 'b', terminal: 0 }, 'the anchor is kept for Undo');
		const [back] = followWires(['b'], [a, b, loose], 8);
		assert.equal(back.wire.toEnd, undefined);
	});

	it('a wire that is saved itself is put back on its terminals', () => {
		const dragged = { ...ab, points: [210, 150, 410, 150] };
		const [fixed] = followWires(['ab'], [a, b, dragged], 9);
		assert.deepEqual(fixed.points, [200, 130, 400, 130]);
	});

	it('wires teed onto each other cannot loop forever', () => {
		const one = wire('one', [0, 0, 100, 0], { to: { id: 'two', along: 0.5 } });
		const two = wire('two', [50, -50, 50, 50], { to: { id: 'one', along: 0.5 } });
		const result = followWires(['one'], [one, two], 1);
		assert.ok(Array.isArray(result));
	});

	it('nothing to do is nothing saved', () => {
		assert.deepEqual(followWires(['a'], [a, b, ab], 1), []);
	});
});

describe('wire weight', () => {
	it("matches the symbol it starts on, at that symbol's size, or the wire it tees onto", () => {
		const coil = symbol('coil', 0, 0, { w: 50, h: 30 });
		const run = wire('run', [0, 100, 300, 100], {}, { width: 3 });
		// A schematic coil's lines are 4 units in its 100-wide box: 2 at half size.
		assert.equal(wireWidthFor([{ x: 50, y: 15, kind: 'terminal', anchor: { id: 'coil', terminal: 1 } }], [coil, run]), 2);
		assert.equal(wireWidthFor([{ x: 0, y: 0, kind: 'free' }, { x: 150, y: 100, kind: 'tee', anchor: { id: 'run', along: 0.5 } }], [coil, run]), 3);
		assert.equal(wireWidthFor([{ x: 0, y: 0, kind: 'free' }], [coil, run]), null);
	});
});

describe('wire details', () => {
	it('mangled details are cleaned up, and a non-straight stroke is not a wire', () => {
		const info = wireInfo(wire('w', [0, 0, 10, 0], { route: 'sideways', from: { id: 'x', terminal: -1 }, to: { id: 'y', along: 0.5 }, toEnd: 'weird' }));
		assert.deepEqual(info, { route: 'h', to: { id: 'y', along: 0.5 } });
		assert.equal(isWire({ ...wire('w', [0, 0, 10, 0], {}), straight: false }), false);
		assert.equal(isWire({ ...wire('w', [0, 0, 10, 0], {}), wire: 'nope' }), false);
	});

	it('pasted wires stay on the pasted symbols and let go of the ones left behind', () => {
		const w = wire('w', [0, 0, 10, 0], { from: { id: 'a', terminal: 1 }, to: { id: 'b', terminal: 0 }, toEnd: 'loose' });
		const [copy] = remapWireAnchors([w], new Map([['a', 'a2'], ['w', 'w2']]));
		assert.deepEqual(copy.wire, { route: 'h', from: { id: 'a2', terminal: 1 } });
	});
});
