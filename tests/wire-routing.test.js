'use strict';

// Keeping wires off each other (wireRouting.ts). Moving a symbol can bring its wire onto the same
// line as another wire, which on a schematic reads as one connection. After a change, a wire lying
// along another net's wire, or running back through its own symbol, is sent round.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { routeWires } = require('../src/components/NoteDocuments/markup/wireRouting.ts');

const symbol = (id, x, y, extra = {}) => ({
	id, kind: 'symbol', page: 1, color: '#000000', width: 2, x, y, w: 100, h: 60, symbol: 'schCoil', createdAt: 1, updatedAt: 1, ...extra,
});
const wire = (id, points, info) => ({
	id, kind: 'ink', page: 1, color: '#000000', width: 2, points, straight: true, wire: { route: 'h', ...info }, createdAt: 1, updatedAt: 1,
});

/** The runs of a polyline, as [x1, y1, x2, y2]. */
const runs = (points) => Array.from({ length: points.length / 2 - 1 }, (_, index) => points.slice(index * 2, index * 2 + 4));
/** How much two wires lie on the same line. */
function sharedLength(a, b) {
	let total = 0;
	for (const [ax1, ay1, ax2, ay2] of runs(a)) {
		for (const [bx1, by1, bx2, by2] of runs(b)) {
			if (ay1 === ay2 && by1 === by2 && Math.abs(ay1 - by1) < 2) total += Math.max(0, Math.min(Math.max(ax1, ax2), Math.max(bx1, bx2)) - Math.max(Math.min(ax1, ax2), Math.min(bx1, bx2)));
			if (ax1 === ax2 && bx1 === bx2 && Math.abs(ax1 - bx1) < 2) total += Math.max(0, Math.min(Math.max(ay1, ay2), Math.max(by1, by2)) - Math.max(Math.min(ay1, ay2), Math.min(by1, by2)));
		}
	}
	return total;
}
const apply = (items, changed) => items.map((item) => changed.find((next) => next.id === item.id) ?? item);
const pointsOf = (items, id) => items.find((item) => item.id === id).points;

describe('wires keep off each other', () => {
	// Two rungs: a—b on y 130 and c—d on y 330.
	const a = symbol('a', 100, 100);
	const b = symbol('b', 500, 100);
	const c = symbol('c', 100, 300);
	const d = symbol('d', 500, 300);
	const ab = wire('ab', [200, 130, 500, 130], { from: { id: 'a', terminal: 1 }, to: { id: 'b', terminal: 0 } });
	const cd = wire('cd', [200, 330, 500, 330], { from: { id: 'c', terminal: 1 }, to: { id: 'd', terminal: 0 } });

	it('a symbol moved so its wire would lie along another wire sends it round', () => {
		// d goes up beside b: cd's run along y 130 would lie on ab.
		const items = [a, b, c, { ...d, x: 260, y: 100 }, ab, { ...cd, points: [200, 330, 200, 130, 500, 130], wire: { ...cd.wire, route: 'v' } }];
		const after = apply(items, routeWires(['d'], items, 9));
		assert.equal(sharedLength(pointsOf(after, 'cd'), pointsOf(after, 'ab')), 0);
		assert.deepEqual(pointsOf(after, 'cd').slice(-2), [260, 130], 'still on its terminal');
	});

	it('only wires the change touched move', () => {
		const items = [a, b, c, { ...d, x: 260, y: 100 }, ab, cd];
		const changed = routeWires(['d'], items, 9);
		assert.ok(!changed.some((item) => item.id === 'ab'));
	});

	it('a symbol dragged past the other end does not run its wire back through itself', () => {
		const items = [{ ...a, x: 600 }, b, ab];
		const [moved] = routeWires(['a'], items, 9);
		assert.ok(moved.points.length > 4, 'it steps round');
		for (const [x1, y1, x2, y2] of runs(moved.points)) {
			if (y1 !== y2) continue;
			const through = Math.min(Math.max(x1, x2), 698) - Math.max(Math.min(x1, x2), 602);
			assert.ok(!(y1 > 102 && y1 < 158 && through > 4), `runs through its own symbol at y ${y1}`);
		}
	});

	it('goes back to a plain route once that is clear', () => {
		const crowded = [a, b, c, { ...d, x: 260, y: 100 }, ab, { ...cd, wire: { ...cd.wire, route: 'v' } }];
		const stepped = apply(crowded, routeWires(['d'], crowded, 9));
		const back = stepped.map((item) => (item.id === 'd' ? d : item));
		const settled = apply(back, routeWires(['d'], back, 10));
		assert.deepEqual(pointsOf(settled, 'cd'), [200, 330, 500, 330]);
		assert.equal(settled.find((item) => item.id === 'cd').wire.jog, undefined);
	});

	it('wires of the same net may share a line', () => {
		// Both from a's right-hand terminal: the same conductor.
		const e = symbol('e', 500, 400);
		const ae = wire('ae', [200, 130, 500, 130, 500, 430], { from: { id: 'a', terminal: 1 }, to: { id: 'e', terminal: 0 } });
		const items = [a, b, e, ab, ae];
		assert.deepEqual(routeWires(['ae'], items, 9), []);
	});

	it('wires that only cross are left alone', () => {
		const up = wire('up', [300, 0, 300, 400], { route: 'v' });
		assert.deepEqual(routeWires(['up'], [a, b, ab, up], 9), []);
	});

	it("does not cross exactly at another circuit's connection, which would read as joined to it", () => {
		const rails = { id: 'r', kind: 'rect', page: 1, color: '#000000', width: 2, x: 300, y: 130, w: 400, h: 400, rails: { left: '100', right: '200' }, createdAt: 1, updatedAt: 1 };
		// From a, level across the very top of the left rail, to the right rail: X2 looking tied to 100.
		const x2 = wire('x2', [200, 130, 700, 130], { from: { id: 'a', terminal: 1 }, to: { id: 'r', side: 'right', along: 0 }, toEnd: 'tee' });
		const [routed] = routeWires(['x2'], [a, rails, x2], 9);
		const throughTop = runs(routed.points).some(([x1, y1, x3, y3]) => y1 === y3 && Math.abs(y1 - 130) < 2 && Math.min(x1, x3) < 300 && Math.max(x1, x3) > 300);
		assert.equal(throughTop, false);
		assert.equal(routed.points.at(-2), 700, 'still on the right rail');
	});

	it('keeps off a rail it is not on', () => {
		const rails = { id: 'r', kind: 'rect', page: 1, color: '#000000', width: 2, x: 300, y: 50, w: 400, h: 500, rails: { left: '100', right: '200' }, createdAt: 1, updatedAt: 1 };
		// Out from c and up the same line as the left rail.
		const f = symbol('f', 300, 70);
		const cf = wire('cf', [200, 330, 300, 330, 300, 100], { from: { id: 'c', terminal: 1 }, to: { id: 'f', terminal: 0 } });
		const items = [c, f, rails, cf];
		const after = apply(items, routeWires(['cf'], items, 9));
		assert.equal(sharedLength(pointsOf(after, 'cf'), [300, 50, 300, 550]), 0);
	});

	it('a rung stays level when its symbol moves: the tee slides down the rail', () => {
		const rails = { id: 'r', kind: 'rect', page: 1, color: '#000000', width: 2, x: 300, y: 50, w: 400, h: 500, rails: { left: '100', right: '200' }, createdAt: 1, updatedAt: 1 };
		const rung = wire('rung', [200, 130, 300, 130], { from: { id: 'a', terminal: 1 }, to: { id: 'r', side: 'left', along: 0.16 }, toEnd: 'tee' });
		const items = [{ ...a, y: 300 }, rails, rung];
		const [moved] = routeWires(['a'], items, 9);
		assert.deepEqual(moved.points, [200, 330, 300, 330]);
		assert.ok(Math.abs(moved.wire.to.along - 0.56) < 1e-6);
		assert.equal(moved.wire.toEnd, 'tee');
		// Below the bottom of the rail there's no level spot: it runs down to it as before.
		const [below] = routeWires(['a'], [{ ...a, y: 700 }, rails, rung], 9);
		assert.equal(below.points.at(-1), 130);
	});

	it('a straight wire is left as drawn', () => {
		const straight = wire('s', [200, 130, 500, 130], { route: 'straight', from: { id: 'a', terminal: 1 } });
		assert.deepEqual(routeWires(['s'], [a, b, ab, straight], 9), []);
	});
});
