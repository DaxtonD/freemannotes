'use strict';

// The render queue learns how fast this device draws this document (pdfPageRenderer.ts,
// pageCanvasPixels) and sizes whole-page canvases to draw in about a second. His jobsite laptop
// waited ages on every zoom for a full 8 MP page of a dense construction print (2026-12-11). Only
// drawing time counts, and only renders pdf.js finished.

require('ts-node/register/transpile-only');

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createPdfPageRenderer } = require('../src/components/NoteDocuments/pdfPageRenderer.ts');

const VIEW = { top: 0, bottom: 800, left: 0, right: 400 };
const settle = () => new Promise((resolve) => setImmediate(resolve));
let clock = 0;
let realNow;

beforeEach(() => {
	clock = 0;
	realNow = performance.now;
	Object.defineProperty(performance, 'now', { value: () => clock, configurable: true, writable: true });
});
afterEach(() => {
	Object.defineProperty(performance, 'now', { value: realNow, configurable: true, writable: true });
});

/** Draws `pixels` in `ms` of drawing time; `cancelled` makes pdf.js give up instead. */
async function draw(renderer, pixels, ms, cancelled = false) {
	let finishTask;
	let finishRun;
	renderer.schedule({
		host: { getBoundingClientRect: () => VIEW },
		kind: 'page',
		run: (attach) => new Promise((resolve) => {
			const promise = new Promise((ok, fail) => { finishTask = cancelled ? fail : ok; });
			promise.catch(() => undefined);
			attach({ onContinue: null, promise }, pixels);
			finishRun = resolve;
		}),
	});
	await settle();
	clock += ms;
	finishTask(new Error('cancelled'));
	await settle();
	finishRun();
	await settle();
}

describe('pdf render budget', () => {
	it('starts at the hard cap, before it has measured anything', () => {
		const renderer = createPdfPageRenderer({ getView: () => VIEW, budget: { maxCanvasPixels: 8_000_000, keepPixels: 1 } });
		assert.equal(renderer.pageCanvasPixels(), 8_000_000);
	});

	it('a slow device gets a smaller page canvas, but never below the floor', async () => {
		const renderer = createPdfPageRenderer({ getView: () => VIEW, budget: { maxCanvasPixels: 8_000_000, keepPixels: 1 } });
		await draw(renderer, 8_000_000, 2_000); // 4 MP a second
		assert.equal(renderer.pageCanvasPixels(), 4_000_000);
		const slow = createPdfPageRenderer({ getView: () => VIEW, budget: { maxCanvasPixels: 8_000_000, keepPixels: 1 } });
		await draw(slow, 8_000_000, 16_000); // 0.5 MP a second
		assert.equal(slow.pageCanvasPixels(), 2_000_000);
	});

	it('a fast device keeps the hard cap', async () => {
		const renderer = createPdfPageRenderer({ getView: () => VIEW, budget: { maxCanvasPixels: 8_000_000, keepPixels: 1 } });
		await draw(renderer, 8_000_000, 400); // 20 MP a second
		assert.equal(renderer.pageCanvasPixels(), 8_000_000);
	});

	it('a cancelled render teaches it nothing', async () => {
		const renderer = createPdfPageRenderer({ getView: () => VIEW, budget: { maxCanvasPixels: 8_000_000, keepPixels: 1 } });
		await draw(renderer, 8_000_000, 16_000, true);
		assert.equal(renderer.pageCanvasPixels(), 8_000_000);
	});
});
