'use strict';

// Where a drawing opens (drawingPages.ts drawingOpeningView): on what's drawn, not the blank middle
// of the page. A phone zooms to it, never closer than a third of the page; a desktop stays at fit
// width and scrolls to it. Nothing drawn: a phone opens on the middle of page 1, a desktop stays put.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { drawingOpeningView } = require('../src/components/NoteDocuments/markup/drawingPages.ts');

const sheet = (page, width = 800, height = 600) => ({ page, pdfPage: null, width, height, blank: null });
const box = (page, x, y, w, h) => ({ id: `b${page}-${x}`, kind: 'rect', page, color: '#000000', width: 0, x, y, w, h, createdAt: 1, updatedAt: 1 });

describe('drawing opening view', () => {
	it('frames what is drawn on a phone, with some room round it', () => {
		const view = drawingOpeningView([sheet(1)], [box(1, 300, 400, 400, 120)], true);
		assert.equal(view.page, 1);
		assert.equal(view.x, 500 / 800);
		assert.equal(view.y, 460 / 600);
		assert.ok(Math.abs(view.w - (400 * 1.3) / 800) < 1e-9);
		assert.equal(view.h, 0.35, 'a short drawing still shows a third of the page');
	});

	it("doesn't zoom a tiny doodle up to fill the screen, or past the whole page for a big one", () => {
		const tiny = drawingOpeningView([sheet(1)], [box(1, 10, 10, 4, 4)], true);
		assert.equal(tiny.w, 0.35);
		assert.equal(tiny.h, 0.35);
		const big = drawingOpeningView([sheet(1)], [box(1, 0, 0, 800, 600)], true);
		assert.equal(big.w, 1);
		assert.equal(big.h, 1);
	});

	it('opens on the first page that has anything on it, ignoring comment pins', () => {
		const pin = { id: 'c', kind: 'comment', page: 1, color: '#000000', width: 0, x: 10, y: 10, number: 1, text: '', createdAt: 1, updatedAt: 1 };
		const view = drawingOpeningView([sheet(1), sheet(2)], [pin, box(2, 100, 100, 100, 100)], true);
		assert.equal(view.page, 2);
	});

	it('keeps a desktop at fit width and only scrolls to the drawing', () => {
		const view = drawingOpeningView([sheet(1)], [box(1, 100, 500, 100, 50)], false);
		assert.deepEqual({ ...view, y: Math.round(view.y * 1000) / 1000 }, { page: 1, x: 0.5, y: 0.875, w: 1, h: 0.35 });
	});

	it('opens an empty drawing on the middle of page 1 on a phone, and leaves a desktop where it is', () => {
		assert.deepEqual(drawingOpeningView([sheet(7)], [], true), { page: 7, x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
		assert.equal(drawingOpeningView([sheet(7)], [], false), null);
	});
});
