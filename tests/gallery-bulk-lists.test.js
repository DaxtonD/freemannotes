'use strict';

// The Images and Documents galleries took ~20 s to show 75 photos after a Keep import, on every
// open, and were instant offline. They asked the server about every note in the workspace one
// request at a time, six at once, showed nothing for a note until its turn, and restarted the walk
// whenever another note finished loading. These pin down the two halves of the fix:
// - server/attachmentListMany.js: one request for many notes, access still decided by the real
//   per-note check, and only for notes that have something to return;
// - core/incrementalDocLoader.ts: what's on the device first, each note asked about once, a burst
//   of new notes folded into one request.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { listForManyDocs, readListManyDocIds, LIST_MANY_MAX_DOCS } = require('../server/attachmentListMany');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const client = bundleClient(`
	export { IncrementalDocLoader } from './src/core/incrementalDocLoader';
`);

const resolveRoomId = (raw) => {
	const value = String(raw || '').trim();
	if (!value) return null;
	return value.includes(':') ? value : `ws1:${value}`;
};

describe('list-many on the server', () => {
	it('checks access only for notes that have rows, and returns [] for the rest', async () => {
		const checked = [];
		const result = await listForManyDocs({
			rawDocIds: ['ws1:a', 'ws1:b', 'ws1:c'],
			resolveRoomId,
			findRows: async (roomIds) => {
				assert.deepEqual(roomIds, ['ws1:a', 'ws1:b', 'ws1:c']);
				return [{ docId: 'ws1:b', id: 'img1' }, { docId: 'ws1:b', id: 'img2' }];
			},
			canRead: async (raw) => {
				checked.push(raw);
				return true;
			},
			mapRow: (row) => ({ id: row.id }),
		});
		assert.deepEqual(checked, ['ws1:b']);
		assert.deepEqual(result.byDocId, { 'ws1:a': [], 'ws1:b': [{ id: 'img1' }, { id: 'img2' }], 'ws1:c': [] });
		assert.deepEqual(result.denied, []);
	});

	it('a refused note is reported as denied and none of its rows leave the server', async () => {
		const result = await listForManyDocs({
			rawDocIds: ['ws1:mine', 'ws2:theirs'],
			resolveRoomId,
			findRows: async () => [{ docId: 'ws1:mine', id: 'm' }, { docId: 'ws2:theirs', id: 'secret' }],
			canRead: async (raw) => raw === 'ws1:mine',
			mapRow: (row) => ({ id: row.id }),
		});
		assert.deepEqual(result.byDocId, { 'ws1:mine': [{ id: 'm' }] });
		assert.deepEqual(result.denied, ['ws2:theirs']);
		assert.ok(!JSON.stringify(result).includes('secret'));
	});

	it('a failing access check counts as a refusal, not a pass', async () => {
		const result = await listForManyDocs({
			rawDocIds: ['ws1:a'],
			resolveRoomId,
			findRows: async () => [{ docId: 'ws1:a', id: 'x' }],
			canRead: async () => {
				throw new Error('db down');
			},
			mapRow: (row) => row,
		});
		assert.deepEqual(result.byDocId, {});
		assert.deepEqual(result.denied, ['ws1:a']);
	});

	it('answers by the id the client sent, even when the server normalised it', async () => {
		const result = await listForManyDocs({
			rawDocIds: ['note1'],
			resolveRoomId,
			findRows: async (roomIds) => {
				assert.deepEqual(roomIds, ['ws1:note1']);
				return [{ docId: 'ws1:note1', id: 'p' }];
			},
			canRead: async (raw) => raw === 'note1',
			mapRow: (row) => ({ id: row.id }),
		});
		assert.deepEqual(result.byDocId, { note1: [{ id: 'p' }] });
	});

	it('an id it cannot make a room of is refused, the way the single route 403s it', async () => {
		const result = await listForManyDocs({
			rawDocIds: ['ws1:a', '   '],
			resolveRoomId: (raw) => (raw.trim() ? raw : null),
			findRows: async () => [],
			canRead: async () => true,
			mapRow: (row) => row,
		});
		assert.deepEqual(result.denied, ['   ']);
		assert.deepEqual(result.byDocId, { 'ws1:a': [] });
	});

	it('reads the body strictly: an array of strings, deduplicated, and not too many', () => {
		assert.equal(readListManyDocIds(null), null);
		assert.equal(readListManyDocIds({ docIds: 'ws1:a' }), null);
		assert.deepEqual(readListManyDocIds({ docIds: ['ws1:a', ' ws1:a ', 7, '', 'ws1:b'] }), ['ws1:a', 'ws1:b']);
		const tooMany = Array.from({ length: LIST_MANY_MAX_DOCS + 1 }, (_, index) => `ws1:n${index}`);
		assert.equal(readListManyDocIds({ docIds: tooMany }), null);
		assert.equal(readListManyDocIds({ docIds: tooMany.slice(1) }).length, LIST_MANY_MAX_DOCS);
	});
});

function deferred() {
	let resolve;
	const promise = new Promise((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the gallery loader', () => {
	it('shows what the device has before asking the server about it', async () => {
		const log = [];
		const loader = new client.IncrementalDocLoader({
			readStored: async (ids) => log.push(['stored', ids]),
			refresh: async (ids) => log.push(['refresh', ids]),
			chunkSize: 200,
		});
		await loader.sync(['a', 'b']);
		await settle();
		assert.deepEqual(log, [['stored', ['a', 'b']], ['refresh', ['a', 'b']]]);
	});

	it('the list being rebuilt a thousand times does not redo anything', async () => {
		let storedCalls = 0;
		let refreshed = 0;
		const loader = new client.IncrementalDocLoader({
			readStored: async () => {
				storedCalls += 1;
			},
			refresh: async (ids) => {
				refreshed += ids.length;
			},
			chunkSize: 200,
		});
		for (let round = 0; round < 1000; round += 1) await loader.sync(['a', 'b', 'c']);
		await settle();
		assert.equal(storedCalls, 1);
		assert.equal(refreshed, 3);
	});

	it('notes that turn up while a request is out go in the next one, together', async () => {
		const requests = [];
		const first = deferred();
		const loader = new client.IncrementalDocLoader({
			readStored: async () => undefined,
			refresh: async (ids) => {
				requests.push(ids);
				if (requests.length === 1) await first.promise;
			},
			chunkSize: 200,
		});
		await loader.sync(['a']);
		await settle();
		// Three more notes finish loading, one at a time, while the first request is out.
		await loader.sync(['a', 'b']);
		await loader.sync(['a', 'b', 'c']);
		await loader.sync(['a', 'b', 'c', 'd']);
		await settle();
		assert.deepEqual(requests, [['a']]);
		first.resolve();
		await settle();
		await settle();
		assert.deepEqual(requests, [['a'], ['b', 'c', 'd']]);
	});

	it('splits a big workspace into requests of chunkSize', async () => {
		const sizes = [];
		const loader = new client.IncrementalDocLoader({
			readStored: async () => undefined,
			refresh: async (ids) => sizes.push(ids.length),
			chunkSize: 200,
		});
		await loader.sync(Array.from({ length: 1057 }, (_, index) => `n${index}`));
		for (let tick = 0; tick < 10; tick += 1) await settle();
		assert.deepEqual(sizes, [200, 200, 200, 200, 200, 57]);
	});

	it('a failed request does not stop the ones after it', async () => {
		const asked = [];
		const loader = new client.IncrementalDocLoader({
			readStored: async () => undefined,
			refresh: async (ids) => {
				asked.push(ids[0]);
				if (ids[0] === 'n0') throw new Error('timeout');
			},
			chunkSize: 1,
		});
		await loader.sync(['n0', 'n1']);
		for (let tick = 0; tick < 5; tick += 1) await settle();
		assert.deepEqual(asked, ['n0', 'n1']);
	});

	it('back online asks about everything currently shown again, once', async () => {
		const requests = [];
		const loader = new client.IncrementalDocLoader({
			readStored: async () => undefined,
			refresh: async (ids) => requests.push(ids),
			chunkSize: 200,
		});
		await loader.sync(['a', 'b']);
		await settle();
		loader.refreshAll();
		await settle();
		assert.deepEqual(requests, [['a', 'b'], ['a', 'b']]);
	});

	it('stops asking once the gallery is closed', async () => {
		const requests = [];
		const first = deferred();
		const loader = new client.IncrementalDocLoader({
			readStored: async () => undefined,
			refresh: async (ids) => {
				requests.push(ids);
				await first.promise;
			},
			chunkSize: 1,
		});
		await loader.sync(['a', 'b', 'c']);
		await settle();
		loader.stop();
		first.resolve();
		await settle();
		assert.deepEqual(requests, [['a']]);
	});
});
