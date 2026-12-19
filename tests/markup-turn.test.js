'use strict';

// The quarter turn (markupTurn.ts): Space and the Rotate button turn anything drawn, not only
// symbols, boxes and text (his report, 2026-12-18), and a group turns as one piece.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { canTurnQuarter, turnSelectionQuarter } = require('../src/components/NoteDocuments/markup/markupTurn.ts');

const base = { page: 1, color: '#000000', width: 2, createdAt: 1, updatedAt: 1 };
const line = { ...base, id: 'l', kind: 'line', x1: 0, y1: 50, x2: 100, y2: 50 };
const stroke = { ...base, id: 'i', kind: 'ink', points: [0, 0, 100, 0, 100, 40] };
const box = { ...base, id: 'b', kind: 'rect', x: 0, y: 0, w: 100, h: 40 };
const rails = { ...box, id: 'r', rails: { left: '100', right: '200' } };

describe('the quarter turn', () => {
	it('turns a line about its own middle', () => {
		const [turned] = turnSelectionQuarter([line]);
		assert.deepEqual([turned.x1, turned.y1, turned.x2, turned.y2], [50, 0, 50, 100]);
	});

	it('turns a pen stroke, and four turns put it back', () => {
		let item = stroke;
		for (let turn = 0; turn < 4; turn += 1) [item] = turnSelectionQuarter([item]);
		assert.deepEqual(item.points, stroke.points);
		const [once] = turnSelectionQuarter([stroke]);
		assert.notDeepEqual(once.points, stroke.points);
	});

	it('turns arrows, clouds, polygons and measurements too', () => {
		const items = [
			{ ...line, kind: 'arrow' },
			{ ...base, id: 'c', kind: 'cloud', points: [0, 0, 100, 0, 100, 40, 0, 40], arc: 8 },
			{ ...stroke, straight: true, closed: true },
			{ ...base, id: 'm', kind: 'measure', mode: 'length', points: [0, 0, 100, 0] },
		];
		for (const item of items) {
			assert.equal(canTurnQuarter([item]), true, item.kind);
			assert.notDeepEqual(turnSelectionQuarter([item])[0], item, item.kind);
		}
	});

	it('a box still turns by its angle, about its own centre', () => {
		const [turned] = turnSelectionQuarter([box]);
		assert.equal(turned.rotation, 90);
		assert.equal(turned.x, 0);
	});

	it('a group turns as one piece: things go round its middle and turn with it', () => {
		const right = { ...box, id: 'b2', x: 200 };
		const [first, second] = turnSelectionQuarter([box, right]);
		assert.equal(first.rotation, 90);
		assert.equal(second.rotation, 90);
		// Side by side becomes one above the other.
		assert.equal(first.x + first.w / 2, second.x + second.w / 2);
		assert.equal(Math.abs(first.y - second.y), 200);
	});

	it('rails, stamps and a wire on its own stay as they are', () => {
		const wire = { ...stroke, straight: true, wire: { route: 'h' } };
		for (const item of [rails, wire, { ...box, kind: 'stamp', stamp: 'approved', label: 'OK', text: '' }]) {
			assert.equal(canTurnQuarter([item]), false);
			assert.deepEqual(turnSelectionQuarter([item]), []);
		}
	});

	it('a wire in a group leaves downwards where it left sideways', () => {
		const wire = { ...stroke, straight: true, wire: { route: 'h' } };
		const turned = turnSelectionQuarter([box, wire]);
		assert.equal(turned[1].wire.route, 'v');
	});
});
