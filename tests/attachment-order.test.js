'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Sorting a note's attachments, and putting them in your own order.
//
// December 2026: a note with dozens of photos, links and PDFs could only list them newest first.
// Each tab now has a sort, kept on the note so everyone sees the same thing, and a hand-made
// order kept as one position number per item. The number-per-item part is the bit that matters:
// a single list of ids would lose or duplicate entries when two people move different items at
// once, which is exactly the checklist bug that's parked in the roadmap.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export {
		ATTACHMENT_ORDER_MAP,
		defaultSortForKind,
		moveAttachment,
		orderAttachments,
		readAttachmentPositions,
		readAttachmentSort,
		setAttachmentSort,
	} from './src/core/attachmentOrder';
`);

const accessors = {
	keyOf: (item) => item.id,
	createdAtOf: (item) => item.createdAt,
	nameOf: (item) => item.name,
};

const items = [
	{ id: 'a', name: 'Panel schedule', createdAt: '2026-12-01T10:00:00.000Z' },
	{ id: 'b', name: 'invoice 10', createdAt: '2026-12-03T10:00:00.000Z' },
	{ id: 'c', name: 'Invoice 9', createdAt: '2026-12-02T10:00:00.000Z' },
	{ id: 'd', name: 'Floor plan', createdAt: '2026-12-04T10:00:00.000Z' },
];

const ids = (list) => list.map((item) => item.id);

function freshMap() {
	const doc = new Y.Doc();
	return doc.getMap(app.ATTACHMENT_ORDER_MAP);
}

function displayed(map, kind, list = items) {
	return ids(app.orderAttachments(list, app.readAttachmentSort(map, kind), app.readAttachmentPositions(map, kind), accessors));
}

describe('attachment sorts', () => {
	it('defaults to newest first, and links to the order they appear in the note', () => {
		assert.equal(app.defaultSortForKind('images'), 'newest');
		assert.equal(app.defaultSortForKind('links'), 'note');
		const map = freshMap();
		assert.deepEqual(displayed(map, 'images'), ['d', 'b', 'c', 'a']);
		assert.deepEqual(displayed(map, 'links'), ['a', 'b', 'c', 'd']);
	});

	it('sorts oldest first and by name, with numbers in names compared as numbers', () => {
		const map = freshMap();
		app.setAttachmentSort(map, 'documents', 'oldest');
		assert.deepEqual(displayed(map, 'documents'), ['a', 'c', 'b', 'd']);
		app.setAttachmentSort(map, 'documents', 'name');
		// "Invoice 9" before "invoice 10", whatever the capitals.
		assert.deepEqual(displayed(map, 'documents'), ['d', 'c', 'b', 'a']);
	});

	it('sorts nameless items after the named ones by name, newest first', () => {
		const map = freshMap();
		app.setAttachmentSort(map, 'images', 'name');
		const withNameless = [
			...items,
			{ id: 'x', name: '', createdAt: '2026-12-06T10:00:00.000Z' },
			{ id: 'y', name: '', createdAt: '2026-11-01T10:00:00.000Z' },
		];
		assert.deepEqual(displayed(map, 'images', withNameless), ['d', 'c', 'b', 'a', 'x', 'y']);
	});

	it('ignores a sort a tab does not offer, or one written by something it does not recognise', () => {
		const map = freshMap();
		app.setAttachmentSort(map, 'images', 'note');
		assert.equal(app.readAttachmentSort(map, 'images'), 'newest');
		map.set('sort:images', 'sideways');
		assert.equal(app.readAttachmentSort(map, 'images'), 'newest');
	});

	it('keeps each tab separate', () => {
		const map = freshMap();
		app.setAttachmentSort(map, 'images', 'name');
		assert.equal(app.readAttachmentSort(map, 'drawings'), 'newest');
	});
});

describe('dragging attachments into order', () => {
	it('freezes what is on screen as the custom order, then applies the move', () => {
		const map = freshMap();
		const before = displayed(map, 'images'); // d b c a
		app.moveAttachment(map, 'images', before, 3, 0); // drag "a" to the top
		assert.equal(app.readAttachmentSort(map, 'images'), 'custom');
		assert.deepEqual(displayed(map, 'images'), ['a', 'd', 'b', 'c']);
	});

	it('moves later drags by writing just the one item', () => {
		const map = freshMap();
		app.moveAttachment(map, 'images', displayed(map, 'images'), 3, 0);
		const writes = [];
		map.observe((event) => writes.push(...event.keysChanged));
		app.moveAttachment(map, 'images', displayed(map, 'images'), 0, 2); // a d b c → d b a c
		assert.deepEqual(displayed(map, 'images'), ['d', 'b', 'a', 'c']);
		assert.deepEqual(writes, ['pos:images:a']);
	});

	it('puts attachments added after the arranging at the top, newest first', () => {
		const map = freshMap();
		app.moveAttachment(map, 'images', displayed(map, 'images'), 3, 0);
		const withNew = [...items, { id: 'e', name: 'New photo', createdAt: '2026-12-05T10:00:00.000Z' }];
		assert.deepEqual(displayed(map, 'images', withNew), ['e', 'a', 'd', 'b', 'c']);
	});

	it('renumbers when two neighbours get too close to fit another between', () => {
		const map = freshMap();
		app.moveAttachment(map, 'images', displayed(map, 'images'), 3, 0);
		// Keep dropping into the same gap until halving runs out of room.
		for (let i = 0; i < 80; i += 1) {
			const current = displayed(map, 'images');
			const from = current.indexOf(i % 2 === 0 ? 'b' : 'c');
			app.moveAttachment(map, 'images', current, from, 1);
		}
		const positions = [...app.readAttachmentPositions(map, 'images').values()].sort((x, y) => x - y);
		for (let i = 1; i < positions.length; i += 1) assert.ok(positions[i] - positions[i - 1] > 1e-6);
		assert.equal(new Set(displayed(map, 'images')).size, 4);
	});

	it('drops positions for attachments that are gone when it renumbers', () => {
		const map = freshMap();
		app.moveAttachment(map, 'images', displayed(map, 'images'), 3, 0);
		const remaining = items.filter((item) => item.id !== 'b');
		app.setAttachmentSort(map, 'images', 'newest');
		app.moveAttachment(map, 'images', displayed(map, 'images', remaining), 0, 2);
		assert.equal(app.readAttachmentPositions(map, 'images').has('b'), false);
	});

	it('keeps both moves when two people move different items at the same time', () => {
		const alice = new Y.Doc();
		const bob = new Y.Doc();
		const aliceMap = alice.getMap(app.ATTACHMENT_ORDER_MAP);
		app.moveAttachment(aliceMap, 'images', displayed(aliceMap, 'images'), 3, 0); // a d b c
		Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
		const bobMap = bob.getMap(app.ATTACHMENT_ORDER_MAP);

		// Offline from each other: Alice sends "c" to the top, Bob sends "a" to the bottom.
		app.moveAttachment(aliceMap, 'images', displayed(aliceMap, 'images'), 3, 0);
		app.moveAttachment(bobMap, 'images', displayed(bobMap, 'images'), 0, 3);
		Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
		Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));

		const aliceView = displayed(aliceMap, 'images');
		assert.deepEqual(aliceView, displayed(bobMap, 'images'));
		assert.deepEqual(aliceView, ['c', 'd', 'b', 'a']);
	});

	it('agrees on one order when two people drop different items into the same gap', () => {
		const alice = new Y.Doc();
		const bob = new Y.Doc();
		const aliceMap = alice.getMap(app.ATTACHMENT_ORDER_MAP);
		app.moveAttachment(aliceMap, 'images', displayed(aliceMap, 'images'), 3, 0); // a d b c
		Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
		const bobMap = bob.getMap(app.ATTACHMENT_ORDER_MAP);

		app.moveAttachment(aliceMap, 'images', displayed(aliceMap, 'images'), 3, 1); // c between a and d
		app.moveAttachment(bobMap, 'images', displayed(bobMap, 'images'), 2, 1); // b between a and d
		Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
		Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));

		const aliceView = displayed(aliceMap, 'images');
		assert.deepEqual(aliceView, displayed(bobMap, 'images'));
		assert.deepEqual(new Set(aliceView), new Set(['a', 'b', 'c', 'd']));
		assert.equal(aliceView[0], 'a');
		assert.equal(aliceView[3], 'd');
	});
});
