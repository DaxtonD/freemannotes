'use strict';

// Pasting markup lands in the middle of the screen (his ask, 2026-12-10): copy a box zoomed in,
// pan somewhere else, paste, and it's in front of you, not back where it came from off screen.
// prepareMarkupPaste takes that middle as `center`; without it, the old placement stands.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { prepareMarkupPaste } = require('../src/components/NoteDocuments/markup/markupClipboard.ts');

const rect = (id, x, y, w, h) => ({ id, kind: 'rect', page: 1, color: '#d32f2f', width: 2, x, y, w, h, createdAt: 1, updatedAt: 1 });
const clipboard = { markups: [rect('a', 100, 100, 40, 20), rect('b', 160, 100, 40, 20)], sourcePage: 1, sourceScale: null };
const size = { width: 612, height: 792 };

describe('prepareMarkupPaste centring', () => {
	it('puts the middle of the pasted group at the centre given, keeping its layout', () => {
		const { markups } = prepareMarkupPaste({ clipboard, targetPage: 1, targetScale: null, targetSize: size, center: { x: 400, y: 500 } });
		assert.deepEqual(markups.map((m) => [m.x, m.y]), [[350, 490], [410, 490]]);
		assert.notEqual(markups[0].id, 'a');
	});

	it('still keeps the paste on the sheet near an edge', () => {
		const { markups } = prepareMarkupPaste({ clipboard, targetPage: 2, targetScale: null, targetSize: size, center: { x: 600, y: 10 } });
		assert.ok(markups.every((m) => m.x >= 0 && m.x + m.w <= size.width && m.y >= 0));
		assert.ok(markups.every((m) => m.page === 2));
	});

	it('without a centre, same page is nudged and another page keeps the position', () => {
		const same = prepareMarkupPaste({ clipboard, targetPage: 1, targetScale: null, targetSize: size });
		assert.deepEqual(same.markups.map((m) => [m.x, m.y]), [[112, 112], [172, 112]]);
		const other = prepareMarkupPaste({ clipboard, targetPage: 3, targetScale: null, targetSize: size });
		assert.deepEqual(other.markups.map((m) => [m.x, m.y]), [[100, 100], [160, 100]]);
	});
});
