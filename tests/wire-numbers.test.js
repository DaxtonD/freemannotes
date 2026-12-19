'use strict';

// Wire numbers (wireNumbers.ts): one number per connected net, on pages with rails. His rule: "if
// the left rail is numbered 100, anything attached to it gets the number 100. Anything unique gets
// a new number." And they stick: adding a rung later doesn't renumber what's already wired.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { numberWires, renumberWires, wireNets } = require('../src/components/NoteDocuments/markup/wireNumbers.ts');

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
		// A third rung: the left rail, through contact C, to a wire not finished yet.
		const c = symbol('c', 150, 350);
		const feed = wire('w7', [100, 380, 150, 380], { from: onRail('left', 0.93), to: terminal('c', 0), number: '100' });
		const extra = wire('w6', [250, 380, 300, 380], { from: terminal('c', 1) });
		assert.deepEqual(numbers(numberWires([...numbered, c, feed, extra], 1, 6)), { w6: '101' });
	});

	it('a wire on the same terminal joins that net and takes its number', () => {
		const numbered = ladder.map((item) => (item.id === 'w4' ? { ...item, wire: { ...item.wire, number: '107' } } : item));
		const branch = wire('w6', [250, 300, 250, 380], { from: terminal('b', 1) });
		const result = numbers(numberWires([...numbered, branch], 1, 6));
		assert.equal(result.w6, '107');
		assert.equal(result.w4, undefined, 'already 107');
	});

	it('two nets joined keep the lower number; a net split in two gives the second part a new one', () => {
		// Between coil A (off the left rail) and lamp L (off the right).
		const ends = [rails, a, lamp,
			wire('r1', [100, 150, 200, 150], { from: onRail('left', 1 / 6), to: terminal('a', 0), number: '100' }),
			wire('r2', [450, 300, 500, 300], { from: terminal('lamp', 1), to: onRail('right', 2 / 3), number: '200' }),
		];
		const one = wire('x1', [300, 150, 320, 150], { from: terminal('a', 1), number: '105' });
		const two = wire('x2', [330, 300, 350, 300], { to: terminal('lamp', 0), number: '103' });
		const join = wire('x3', [150, 390, 350, 390], { from: { id: 'x1', along: 0.5 }, to: { id: 'x2', along: 0.5 } });
		const joined = numbers(numberWires([...ends, one, two, join], 1, 7));
		assert.deepEqual(joined, { x1: '103', x3: '103' });
		const split = numbers(numberWires([...ends, { ...one, wire: { ...one.wire, number: '103' } }, two], 1, 8));
		assert.equal(Object.keys(split).length, 1, 'only one of the two changes');
		assert.equal(Object.values(split)[0], '101');
	});

	it('Renumber starts over in reading order, rails keeping theirs', () => {
		const messy = ladder.map((item) => (item.wire ? { ...item, wire: { ...item.wire, number: '999' } } : item));
		const top = symbol('top', 150, 80);
		const feed = wire('w00', [100, 110, 150, 110], { from: onRail('left', 0.03), to: terminal('top', 0) });
		const extra = wire('w0', [250, 110, 300, 110], { from: terminal('top', 1) });
		const result = numbers(renumberWires([...messy, top, feed, extra], 1, 9));
		assert.equal(result.w0, '101', 'the top one first');
		assert.equal(result.w4, '102');
		assert.equal(result.w1, '100');
		assert.equal(result.w5, '200');
	});
});

describe('only the control circuit is numbered (his motor starter, 2026-12-18)', () => {
	// L1 and L2 feed the transformer's primary (H1, H2); its secondary (X1, X2) feeds the rails.
	const transformer = { ...symbol('t', 300, 0), h: 100, symbol: 'schTransformer' };
	const breaker = { ...symbol('cb', 0, 0), h: 80, symbol: 'schBreaker2' };
	const line = [
		wire('l1', [100, 30, 300, 10], { from: terminal('cb', 1), to: terminal('t', 0) }),
		wire('l2', [100, 70, 300, 90], { from: terminal('cb', 3), to: terminal('t', 1) }),
		wire('in', [-100, 30, 0, 30], { to: terminal('cb', 0) }),
	];
	const control = [
		wire('x1', [400, 10, 100, 100], { from: terminal('t', 2), to: onRail('left', 0) }),
		wire('x2', [400, 90, 500, 100], { from: terminal('t', 3), to: onRail('right', 0) }),
	];
	const starter = [...ladder, transformer, breaker, ...line, ...control];

	it('the secondary side is numbered and the line side is not', () => {
		const result = numbers(numberWires(starter, 1, 5));
		assert.equal(result.x1, '100');
		assert.equal(result.x2, '200');
		assert.equal(result.w4, '101');
		for (const id of ['l1', 'l2', 'in']) assert.equal(result[id], undefined, id);
	});

	it('numbers already on the line side are taken off', () => {
		const before = starter.map((item) => (['l1', 'l2', 'in'].includes(item.id) ? { ...item, wire: { ...item.wire, number: '105' } } : item));
		const changed = numberWires(before, 1, 5);
		for (const id of ['l1', 'l2', 'in']) {
			const wireNow = changed.find((item) => item.id === id);
			assert.ok(wireNow, `${id} is saved again`);
			assert.equal('number' in wireNow.wire, false, id);
		}
	});

	it('a second pair of rails used as the line side is not numbered either', () => {
		const supply = { ...rails, id: 'supply', x: -300, w: 100, rails: { left: 'L1', right: 'L2' }, createdAt: 0 };
		const fed = [
			wire('s1', [-300, 100, 0, 30], { from: { id: 'supply', side: 'left', along: 0 }, to: terminal('cb', 0) }),
			wire('s2', [-200, 100, 0, 70], { from: { id: 'supply', side: 'right', along: 0 }, to: terminal('cb', 2) }),
		];
		const result = numbers(numberWires([...starter.filter((item) => item.id !== 'in'), supply, ...fed], 1, 5));
		for (const id of ['s1', 's2', 'l1', 'l2']) assert.equal(result[id], undefined, id);
		assert.equal(result.w4, '101', 'and the count starts from the control rails, not from L1');
	});

	it('a wire not traced to the rails yet has no number', () => {
		assert.equal(numbers(numberWires([...ladder, wire('loose', [600, 600, 700, 600], {})], 1, 5)).loose, undefined);
	});
});
