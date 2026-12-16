'use strict';

// Wire numbers (wireNumbers.ts): one number per connected net, on pages with rails. His rule: "if
// the left rail is numbered 100, anything attached to it gets the number 100. Anything unique gets
// a new number." And they stick: adding a rung later doesn't renumber what's already wired.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { numberWires, renumberWires, wireNets, wireNumberPlacement } = require('../src/components/NoteDocuments/markup/wireNumbers.ts');

const rails = { id: 'rails', kind: 'rect', page: 1, color: '#000000', width: 2, x: 100, y: 100, w: 400, h: 300, rails: { left: '100', right: '200' }, createdAt: 1, updatedAt: 1 };
const symbol = (id, x, y) => ({ id, kind: 'symbol', page: 1, color: '#000000', width: 2, x, y, w: 100, h: 60, symbol: 'schCoil', createdAt: 1, updatedAt: 1 });
let order = 0;
const wire = (id, points, info) => ({ id, kind: 'ink', page: 1, color: '#000000', width: 2, straight: true, points, wire: { route: 'h', ...info }, createdAt: (order += 1), updatedAt: 1 });
const onRail = (side, along) => ({ id: 'rails', side, along });
const terminal = (id, index) => ({ id, terminal: index });

// A start/stop-ish ladder: rung 1 through coil A, rung 2 through contact B to lamp L.
const a = symbol('a', 200, 120);
const b = symbol('b', 150, 270);
const lamp = symbol('lamp', 350, 270);
const ladder = [
	rails, a, b, lamp,
	wire('w1', [100, 150, 200, 150], { from: onRail('left', 1 / 6), to: terminal('a', 0) }),
	wire('w2', [300, 150, 500, 150], { from: terminal('a', 1), to: onRail('right', 1 / 6) }),
	wire('w3', [100, 300, 150, 300], { from: onRail('left', 2 / 3), to: terminal('b', 0) }),
	wire('w4', [250, 300, 350, 300], { from: terminal('b', 1), to: terminal('lamp', 0) }),
	wire('w5', [450, 300, 500, 300], { from: terminal('lamp', 1), to: onRail('right', 2 / 3) }),
];

const numbers = (changed) => Object.fromEntries(changed.map((item) => [item.id, item.wire.number]));

describe('nets', () => {
	it('wires on a rail are its net, and a symbol between two wires separates them', () => {
		const nets = wireNets(ladder, 1);
		assert.equal(nets.length, 3);
		const left = nets.find((net) => net.rail === '100');
		assert.deepEqual(left.wires.map((item) => item.id).sort(), ['w1', 'w3']);
		const right = nets.find((net) => net.rail === '200');
		assert.deepEqual(right.wires.map((item) => item.id).sort(), ['w2', 'w5']);
	});
});

describe('numbering', () => {
	it('rail nets take the rail number, and anything unique the next one above the left rail', () => {
		assert.deepEqual(numbers(numberWires(ladder, 1, 5)), { w1: '100', w2: '200', w3: '100', w4: '101', w5: '200' });
	});

	it("numbers follow the rail labels, not a fixed 100 (his note: wires don't have to start at 100)", () => {
		const relabel = (left, right) => ladder.map((item) => (item.id === 'rails' ? { ...item, rails: { left, right } } : item));
		assert.deepEqual(numbers(numberWires(relabel('1', '2'), 1, 5)), { w1: '1', w2: '2', w3: '1', w4: '3', w5: '2' });
		assert.deepEqual(numbers(numberWires(relabel('L1', 'L2'), 1, 5)), { w1: 'L1', w2: 'L2', w3: 'L1', w4: '1', w5: 'L2' });
	});

	it('no rails, no numbers', () => {
		assert.deepEqual(numberWires(ladder.filter((item) => item.id !== 'rails'), 1, 5), []);
	});

	it('numbers stick: a new rung gets the next free number, the old ones are left alone', () => {
		const numbered = ladder.map((item) => (item.wire ? { ...item, wire: { ...item.wire, number: { w1: '100', w2: '200', w3: '100', w4: '107', w5: '200' }[item.id] } } : item));
		const extra = wire('w6', [120, 380, 300, 380], {});
		assert.deepEqual(numbers(numberWires([...numbered, extra], 1, 6)), { w6: '101' });
	});

	it('a wire on the same terminal joins that net and takes its number', () => {
		const numbered = ladder.map((item) => (item.id === 'w4' ? { ...item, wire: { ...item.wire, number: '107' } } : item));
		const branch = wire('w6', [250, 300, 250, 380], { from: terminal('b', 1) });
		const result = numbers(numberWires([...numbered, branch], 1, 6));
		assert.equal(result.w6, '107');
		assert.equal(result.w4, undefined, 'already 107');
	});

	it('two nets joined keep the lower number; a net split in two gives the second part a new one', () => {
		const one = wire('x1', [120, 390, 200, 390], { number: '105' });
		const two = wire('x2', [300, 390, 400, 390], { number: '103' });
		const join = wire('x3', [150, 390, 350, 390], { from: { id: 'x1', along: 0.5 }, to: { id: 'x2', along: 0.5 } });
		const joined = numbers(numberWires([rails, one, two, join], 1, 7));
		assert.deepEqual(joined, { x1: '103', x3: '103' });
		const split = numbers(numberWires([rails, { ...one, wire: { ...one.wire, number: '103' } }, two], 1, 8));
		assert.equal(Object.keys(split).length, 1, 'only one of the two changes');
		assert.equal(Object.values(split)[0], '101');
	});

	it('Renumber starts over in reading order, rails keeping theirs', () => {
		const messy = ladder.map((item) => (item.wire ? { ...item, wire: { ...item.wire, number: '999' } } : item));
		const extra = wire('w0', [120, 110, 300, 110], {});
		const result = numbers(renumberWires([...messy, extra], 1, 9));
		assert.equal(result.w0, '101', 'the top one first');
		assert.equal(result.w4, '102');
		assert.equal(result.w1, '100');
		assert.equal(result.w5, '200');
	});
});

describe('where the number goes', () => {
	it('over the middle of the longest level run, else beside the longest run', () => {
		const level = wireNumberPlacement([0, 100, 0, 50, 200, 50], 2);
		assert.equal(level.anchor, 'middle');
		assert.equal(level.x, 100);
		assert.ok(level.y < 50);
		const upright = wireNumberPlacement([10, 0, 10, 100], 2);
		assert.equal(upright.anchor, 'start');
		assert.ok(upright.x > 10);
	});
});
