'use strict';

// Where symbol labels and wire numbers go (labelLayout.ts): drawn after every wire, each in the
// first spot near its symbol or wire that nothing runs through (his report, 2026-12-18: labels
// hidden behind wires).

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { pageLabels } = require('../src/components/NoteDocuments/markup/labelLayout.ts');

const base = { page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
const coil = (id, x, y, label, extra = {}) => ({ ...base, id, kind: 'symbol', symbol: 'schCoil', x, y, w: 100, h: 60, label, ...extra });
const wire = (id, points, number) => ({ ...base, id, kind: 'ink', straight: true, points, wire: { route: 'h', ...(number ? { number } : {}) } });
const one = (items, id) => pageLabels(items).find((label) => label.id === id);

describe('label layout', () => {
	it('a symbol label sits over it when nothing is in the way', () => {
		const label = one([coil('a', 100, 100, 'CR1')], 'a');
		assert.equal(label.anchor, 'middle');
		assert.equal(label.x, 150);
		assert.ok(label.y < 100);
		assert.equal(label.backing, null);
	});

	it('it moves under when a wire crosses where it would be', () => {
		const label = one([coil('a', 100, 100, 'CR1'), wire('w', [0, 85, 400, 85])], 'a');
		assert.ok(label.y > 160, `moved below, at ${label.y}`);
		assert.equal(label.backing, null);
	});

	it('a wire number goes over the middle of its longest level run, else beside an upright one', () => {
		const level = one([wire('w', [0, 300, 0, 250, 200, 250], '101')], 'w');
		assert.equal(level.x, 100);
		assert.ok(level.y < 250);
		const upright = one([wire('w', [50, 0, 50, 300], '101')], 'w');
		assert.equal(upright.anchor, 'start');
		assert.ok(upright.x > 50);
	});

	it('a wire number keeps off other wires, symbols and other labels', () => {
		const items = [
			coil('a', 60, 60, 'CR1'),
			wire('w1', [0, 200, 300, 200], '101'),
			// Straight over the top of where 101 would go.
			wire('w2', [0, 190, 300, 190], '102'),
		];
		const labels = pageLabels(items);
		const boxes = labels.map((label) => ({ id: label.id, top: label.y - label.size / 2, bottom: label.y + label.size / 2 }));
		for (const box of boxes.filter((entry) => entry.id !== 'a')) {
			for (const y of [190, 200]) assert.ok(box.bottom <= y || box.top >= y, `${box.id} is clear of the wire at ${y}`);
		}
		assert.ok(labels.every((label) => label.backing === null));
	});

	it("a rail's label steps aside for a feed coming down into the rail", () => {
		const rails = { ...base, id: 'r', kind: 'rect', x: 100, y: 100, w: 300, h: 200, rails: { left: '100', right: '200' } };
		const open = pageLabels([rails]);
		assert.deepEqual(open.map((label) => [label.kind, label.text, label.anchor]), [['rail', '100', 'middle'], ['rail', '200', 'middle']]);
		const fed = pageLabels([rails, wire('x1', [100, 20, 100, 100])]);
		const left = fed.find((label) => label.text === '100');
		assert.equal(left.anchor, 'end');
		assert.ok(left.x < 100, 'on the outside of the rail');
		assert.equal(left.backing, null);
	});

	it('with nowhere clear to go it gets a patch of paper behind it', () => {
		const grid = [];
		for (let y = 0; y < 400; y += 5) grid.push(wire(`g${y}`, [0, y, 400, y]));
		const label = one([coil('a', 100, 100, 'CR1'), ...grid], 'a');
		assert.ok(label.backing);
		assert.ok(label.backing.w > 0 && label.backing.h > 0);
	});

	it('a page with neither is nothing to lay out', () => {
		assert.deepEqual(pageLabels([{ ...base, id: 'p', kind: 'ink', points: [0, 0, 10, 10] }, coil('a', 0, 0, undefined)]), []);
	});
});
