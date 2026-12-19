'use strict';

// The phone tool bar's one row (phoneSlots.ts): every tool a drawing offers has a spot or a tray,
// and the row never grows past what fits a 360 px phone.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { phoneSlots } = require('../src/components/NoteDocuments/markup/phoneSlots.ts');

// As DrawingCanvas.tsx offers them.
const SIMPLE = ['select', 'pen', 'highlighter', 'eraser', 'line', 'arrow', 'rect', 'ellipse', 'bucket', 'text'];
const ADVANCED = [...SIMPLE, 'shape', 'cloud', 'move', 'symbol', 'wire', 'length', 'path', 'area'];

describe('phone tool bar', () => {
	it('keeps every tool reachable, each in one place', () => {
		for (const offered of [SIMPLE, ADVANCED]) {
			const placed = phoneSlots(offered).flatMap((slot) => slot.tools);
			assert.deepEqual([...placed].sort(), [...offered].sort());
		}
	});

	it('is six spots either way (with the Hand, seven)', () => {
		assert.deepEqual(phoneSlots(SIMPLE).map((slot) => slot.id), ['select', 'draw', 'shapes', 'text', 'bucket', 'more']);
		assert.deepEqual(phoneSlots(ADVANCED).map((slot) => slot.id), ['select', 'draw', 'shapes', 'text', 'symbol', 'more']);
	});
});
