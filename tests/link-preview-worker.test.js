'use strict';

// Reading a fetched page into a link preview happens in a worker with a time limit. A page made to
// be slow to read (tags that never close, so the patterns rescan the rest of the page for each one)
// used to hold the whole server: 640 KB of it, 8 s. Now it only holds the worker, which is stopped.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readPreviewInWorker } = require('../server/noteLinkPreview');

const page = (html) => ({ html, responseUrl: 'https://example.com/a', requestedUrl: 'https://example.com/a', rawUrl: 'https://example.com/a' });

test('an ordinary page still gives a preview', async () => {
	const preview = await readPreviewInWorker(page(
		'<html><head><title>Fallback</title><meta property="og:title" content="Grocery list ideas">'
		+ '<meta property="og:description" content="Twelve things to buy before the storm."></head><body><p>Hello</p></body></html>',
	));
	assert.equal(preview.title, 'Grocery list ideas');
	assert.equal(preview.description, 'Twelve things to buy before the storm.');
	assert.equal(preview.hostname, 'example.com');
});

test('a page built to be slow is stopped, and the server carries on meanwhile', async () => {
	const slow = '<html><head>' + '<script>'.repeat(400_000) + '</head></html>';
	let ticks = 0;
	const ticker = setInterval(() => { ticks += 1; }, 20);
	const started = Date.now();
	await assert.rejects(readPreviewInWorker(page(slow), { timeoutMs: 1500 }), /took too long/);
	clearInterval(ticker);
	const took = Date.now() - started;
	assert.ok(took < 5000, `gave up after ${took} ms`);
	// On the main thread this blocked everything: the ticker wouldn't have run once.
	assert.ok(ticks >= 20, `the server only got ${ticks} turns while the page was being read`);
});

test('more pages than readers wait their turn instead of failing', async () => {
	const ordinary = page('<html><head><meta property="og:title" content="Same"></head></html>');
	const all = await Promise.all(Array.from({ length: 5 }, () => readPreviewInWorker(ordinary)));
	assert.deepEqual(all.map((preview) => preview.title), Array(5).fill('Same'));
});
