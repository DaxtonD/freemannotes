'use strict';

// Parts that touch are joined, like CAD (wireKiss.ts): drop a symbol so a terminal lands on
// another's terminal or on a rail, and it's pulled on and wired there with a zero-length wire,
// which followWires then stretches when the parts are pulled apart.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { kissingWires } = require('../src/components/NoteDocuments/markup/wireKiss.ts');
const { followWires, isWire, symbolTerminals, wireInfo } = require('../src/components/NoteDocuments/markup/wires.ts');

// A coil is 100 x 60 with terminals at the middle of its left and right sides: reach is 8 units.
const coil = (id, x, y, extra = {}) => ({
	id, kind: 'symbol', page: 1, color: '#000000', width: 2, x, y, w: 100, h: 60, symbol: 'schCoil', createdAt: 1, updatedAt: 1, ...extra,
});
const rails = (id, x, y, w, h) => ({
	id, kind: 'rect', page: 1, color: '#000000', width: 2, x, y, w, h, rails: { left: '100', right: '200' }, createdAt: 1, updatedAt: 1,
});

let counter = 0;
const newId = () => `w${++counter}`;

/** Saves `markups` over `items` the way the store does, returning the result and the new wires. */
function save(items, markups) {
	const byId = new Map(items.map((item) => [item.id, item]));
	const result = kissingWires(markups, (id) => byId.get(id), items, 5, newId);
	return result;
}

describe('touching parts connect', () => {
	it('a dropped symbol whose terminal lands near another terminal is pulled on and wired', () => {
		const a = coil('a', 0, 0); // right terminal at (100, 30)
		const b = coil('b', 104, 3); // left terminal at (104, 33): 5 away
		const { markups, wires } = save([a], [b]);
		assert.equal(wires.length, 1);
		const moved = markups[0];
		assert.deepEqual(symbolTerminals(moved)[0], { x: 100, y: 30 });
		const info = wireInfo(wires[0]);
		assert.deepEqual(info.from, { id: 'b', terminal: 0 });
		assert.deepEqual(info.to, { id: 'a', terminal: 1 });
		assert.deepEqual(wires[0].points, [100, 30, 100, 30]);
		assert.ok(isWire(wires[0]), 'a zero-length wire is still a wire');
	});

	it('pulling them apart stretches the joint into a wire', () => {
		const a = coil('a', 0, 0);
		const { markups, wires } = save([a], [coil('b', 102, 0)]);
		const pulled = { ...markups[0], x: 200, y: 50 };
		const followed = followWires(['b'], [a, pulled, ...wires], 9);
		assert.equal(followed.length, 1);
		const points = followed[0].points;
		assert.deepEqual(points.slice(0, 2), [200, 80]);
		assert.deepEqual(points.slice(-2), [100, 30]);
	});

	it('a terminal near a rail joins the rail with a tee', () => {
		const r = rails('r', 0, 0, 400, 300);
		const { markups, wires } = save([r], [coil('c', 5, 100)]); // left terminal (5, 130)
		assert.equal(wires.length, 1);
		assert.deepEqual(symbolTerminals(markups[0])[0], { x: 0, y: 130 });
		const info = wireInfo(wires[0]);
		assert.equal(info.to.id, 'r');
		assert.equal(info.to.side, 'left');
		assert.equal(info.toEnd, 'tee');
	});

	it('parts merely close do not connect', () => {
		const { markups, wires } = save([coil('a', 0, 0)], [coil('b', 120, 0)]);
		assert.equal(wires.length, 0);
		assert.equal(markups[0].x, 120);
	});

	it('a save that does not move a terminal never connects (rename, recolour)', () => {
		const a = coil('a', 0, 0);
		const b = coil('b', 103, 0);
		const { wires } = save([a, b], [{ ...b, color: '#ff0000' }]);
		assert.equal(wires.length, 0);
	});

	it('a pair that was already touching stays as the user left it', () => {
		// Someone deleted the auto-wire to keep these apart; nudging one along must not rejoin them.
		const a = coil('a', 0, 0);
		const b = coil('b', 103, 0);
		const { wires } = save([a, b], [{ ...b, y: 2 }]);
		assert.equal(wires.length, 0);
	});

	it('does not add a second wire where one already joins the pair', () => {
		const a = coil('a', 0, 0);
		const existing = { id: 'x', kind: 'ink', page: 1, color: '#000000', width: 2, points: [100, 30, 300, 30], straight: true, wire: { route: 'h', from: { id: 'a', terminal: 1 }, to: { id: 'b', terminal: 0 } }, createdAt: 1, updatedAt: 1 };
		const { wires } = save([a, existing, coil('b', 300, 0)], [coil('b', 102, 0)]);
		assert.equal(wires.length, 0);
	});

	it('parts moved together do not join each other', () => {
		const a = coil('a', 0, 0);
		const b = coil('b', 300, 0);
		const { wires } = save([a, b], [coil('a', 10, 10), coil('b', 112, 12)]);
		assert.equal(wires.length, 0);
	});

	it('the joint is on the part\u2019s layer and uses its colour', () => {
		const { wires } = save([coil('a', 0, 0)], [coil('b', 101, 0, { layerId: 'L1', color: '#123456' })]);
		assert.equal(wires[0].layerId, 'L1');
		assert.equal(wires[0].color, '#123456');
	});

	it('other pages are left alone', () => {
		const { wires } = save([coil('a', 0, 0, { page: 2 })], [coil('b', 101, 0)]);
		assert.equal(wires.length, 0);
	});
});
