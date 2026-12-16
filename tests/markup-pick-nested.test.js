'use strict';

// Picking nested shapes (pickMarkup, shared by PDF markup and drawings). Inside an open shape, the
// smallest one you're in wins, whichever was drawn first: with a big box picked, a small box drawn
// inside it has to be pickable (his report). A filled shape hides what's under it, and the space
// between ladder rails belongs to the rungs, not the rails.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { pickMarkup } = require('../src/components/NoteDocuments/markup/markupGeometry.ts');

const base = { page: 1, color: '#111827', width: 2, createdAt: 1, updatedAt: 1 };
const box = (id, x, y, w, h, extra = {}) => ({ ...base, id, kind: 'rect', x, y, w, h, ...extra });
// A big box, 0-200, and a small one, 50-100, inside it.
const big = box('big', 0, 0, 200, 200);
const small = box('small', 50, 50, 50, 50);

describe('pickMarkup with one shape inside another', () => {
	it('picks the small box from its middle, whichever was drawn first', () => {
		assert.equal(pickMarkup([small, big], 75, 75, 1)?.id, 'small');
		assert.equal(pickMarkup([big, small], 75, 75, 1)?.id, 'small');
	});

	it('picks the big box from its middle outside the small one', () => {
		assert.equal(pickMarkup([small, big], 150, 150, 1)?.id, 'big');
		assert.equal(pickMarkup([big, small], 20, 20, 1)?.id, 'big');
	});

	it('still picks an edge directly, on top first', () => {
		assert.equal(pickMarkup([small, big], 0, 100, 1)?.id, 'big');
		assert.equal(pickMarkup([big, small], 50, 75, 1)?.id, 'small');
	});

	it('picks an open small box drawn over a filled big one', () => {
		const filledBig = box('big', 0, 0, 200, 200, { fill: '#dcebd9' });
		assert.equal(pickMarkup([filledBig, small], 75, 75, 1)?.id, 'small');
		assert.equal(pickMarkup([filledBig, small], 150, 150, 1)?.id, 'big');
	});

	it('a filled box on top hides the small one under it', () => {
		const filledBig = box('big', 0, 0, 200, 200, { fill: '#dcebd9' });
		assert.equal(pickMarkup([small, filledBig], 75, 75, 1)?.id, 'big');
	});

	it('a big open frame drawn later round a small filled box leaves the filled box pickable', () => {
		const filledSmall = box('small', 50, 50, 50, 50, { fill: '#dcebd9' });
		assert.equal(pickMarkup([filledSmall, big], 75, 75, 1)?.id, 'small');
	});

	it('an ellipse inside a box picks the ellipse', () => {
		const ring = { ...base, id: 'ring', kind: 'ellipse', x: 60, y: 60, w: 40, h: 40 };
		assert.equal(pickMarkup([ring, big], 80, 80, 1)?.id, 'ring');
	});

	it('the space between ladder rails is not the rails', () => {
		const rails = box('rails', 0, 0, 200, 300, { rails: { left: '100', right: '200' } });
		assert.equal(pickMarkup([rails], 100, 150, 1), null);
	});
});
