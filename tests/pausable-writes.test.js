'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// IndexedDB work held while the app is in the background (src/core/pausableWrites.ts).
//
// The bug it exists for: a copy of the app frozen by Android in the middle of an IndexedDB write
// keeps the note's lock, and the next copy (a share opens one) waits on that note for ever. The
// rule: once paused, nothing starts a transaction; on resume, what waited goes in, and nothing that
// was asked for is lost.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const { PausableWrites } = bundleClient(`
	export { PausableWrites } from './src/core/pausableWrites';
`);

const bytes = (...values) => new Uint8Array(values);
const concat = (updates) => bytes(...updates.flatMap((update) => Array.from(update)));

describe('holding IndexedDB work while paused', () => {
	it('writes straight away when not paused', () => {
		const writes = new PausableWrites();
		const written = [];
		writes.save(bytes(1), (update) => written.push(update));
		assert.deepEqual(written, [bytes(1)]);
	});

	it('starts nothing while paused, then writes the held updates as one on resume', () => {
		const writes = new PausableWrites(true);
		const written = [];
		const write = (update) => written.push(update);
		writes.save(bytes(1), write);
		writes.save(bytes(2, 3), write);
		assert.equal(written.length, 0);
		assert.equal(writes.heldCount, 2);
		writes.resume(write, concat);
		assert.deepEqual(written, [bytes(1, 2, 3)], 'one transaction, not one per update');
		assert.equal(writes.heldCount, 0);
	});

	it('a single held update goes in as itself, without a merge', () => {
		const writes = new PausableWrites(true);
		const written = [];
		writes.save(bytes(7), () => assert.fail('held'));
		writes.resume((update) => written.push(update), () => assert.fail('no merge for one'));
		assert.deepEqual(written, [bytes(7)]);
	});

	it('holds the first read and compactions too, runs them first on resume, latest per kind', () => {
		const writes = new PausableWrites(true);
		const order = [];
		writes.whenRunning('fetch', () => order.push('fetch'));
		writes.whenRunning('compact', () => order.push('compact 1'));
		writes.whenRunning('compact', () => order.push('compact 2'));
		writes.save(bytes(1), () => assert.fail('held'));
		assert.deepEqual(order, []);
		writes.resume((update) => order.push(`write ${update.length}`), concat);
		assert.deepEqual(order, ['fetch', 'compact 2', 'write 1']);
	});

	it('the first read can drop the held updates, since it stores the whole document', () => {
		const writes = new PausableWrites(true);
		const order = [];
		writes.save(bytes(1), () => assert.fail('held'));
		writes.whenRunning('fetch', () => { writes.dropHeld(); order.push('fetch'); });
		writes.resume((update) => order.push('write'), concat);
		assert.deepEqual(order, ['fetch']);
	});

	it('resume without a pause does nothing; pause again holds again', () => {
		const writes = new PausableWrites();
		writes.resume(() => assert.fail('nothing held'), concat);
		writes.pause();
		assert.equal(writes.isPaused, true);
		writes.save(bytes(4), () => assert.fail('held'));
		assert.deepEqual(writes.drain(), [bytes(4)], 'drain hands held updates to a provider being destroyed');
	});

	it('held Yjs updates merged on resume rebuild the same document', () => {
		const source = new Y.Doc();
		const writes = new PausableWrites(true);
		source.on('update', (update) => writes.save(update, () => assert.fail('held')));
		source.getArray('checklist').push(['Milk']);
		source.getArray('checklist').push(['Eggs']);
		source.getText('title').insert(0, 'Groceries');
		const stored = [];
		writes.resume((update) => stored.push(update), (updates) => Y.mergeUpdates(updates));
		assert.equal(stored.length, 1);
		const copy = new Y.Doc();
		Y.applyUpdate(copy, stored[0]);
		assert.deepEqual(copy.getArray('checklist').toArray(), ['Milk', 'Eggs']);
		assert.equal(copy.getText('title').toString(), 'Groceries');
	});
});
