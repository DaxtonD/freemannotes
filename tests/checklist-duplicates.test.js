'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Adding "Milk" to a grocery list clears the ticked-off "Milk"s out of its history. Made-up rows in
// the real document shape: one Y.Map per row in doc.getArray('checklist').
//
// The thing to protect is the difference from the auto-merge removed on 2026-11-27: nothing in the
// ACTIVE list may move or vanish. Only completed rows go.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { removeCompletedDuplicates, normalizeChecklistText } from './src/core/checklistDuplicates';
`);

function listOf(rows, doc = new Y.Doc()) {
	const checklist = doc.getArray('checklist');
	doc.transact(() => {
		for (const [id, text, completed = false, parentId = null] of rows) {
			const row = new Y.Map();
			row.set('id', id);
			row.set('text', text);
			row.set('completed', completed);
			row.set('parentId', parentId);
			checklist.push([row]);
		}
	});
	return { doc, checklist };
}
const ids = (checklist) => checklist.toArray().map((row) => row.get('id'));

describe('clearing completed duplicates', () => {
	it('removes every completed copy of what was typed, and nothing else', () => {
		const { checklist } = listOf([
			['m1', 'Milk', true], ['e1', 'Eggs', true], ['m2', 'milk ', true], ['m3', '  MILK', true],
			['b1', 'Bread'], ['new', 'Milk'],
		]);
		assert.equal(app.removeCompletedDuplicates(checklist, 'new'), 3);
		assert.deepEqual(ids(checklist), ['e1', 'b1', 'new'], 'the typed row stays where it was');
	});

	it('leaves an active duplicate alone: only history is cleared', () => {
		const { checklist } = listOf([['a', 'Milk'], ['done', 'Milk', true], ['new', 'Milk']]);
		app.removeCompletedDuplicates(checklist, 'new');
		assert.deepEqual(ids(checklist), ['a', 'new']);
	});

	it('does nothing when the typed row is itself completed, or empty', () => {
		const completed = listOf([['done', 'Milk', true], ['edited', 'Milk', true]]);
		assert.equal(app.removeCompletedDuplicates(completed.checklist, 'edited'), 0);
		const empty = listOf([['done', '', true], ['new', '   ']]);
		assert.equal(app.removeCompletedDuplicates(empty.checklist, 'new'), 0);
		assert.deepEqual(ids(empty.checklist), ['done', 'new']);
	});

	it('keeps a completed row that has children, and one under a different parent', () => {
		const { checklist } = listOf([
			['costco', 'Costco'], ['corner', 'Corner shop'],
			['withKids', 'Milk', true], ['kid', '2%', true, 'withKids'],
			['elsewhere', 'Milk', true, 'corner'],
			['sameParent', 'Milk', true, 'costco'],
			['new', 'Milk', false, 'costco'],
		]);
		assert.equal(app.removeCompletedDuplicates(checklist, 'new'), 1);
		assert.deepEqual(ids(checklist), ['costco', 'corner', 'withKids', 'kid', 'elsewhere', 'new']);
	});

	it('matches whole items only: "Egg" does not clear "Eggs"', () => {
		const { checklist } = listOf([['eggs', 'Eggs', true], ['new', 'Egg']]);
		assert.equal(app.removeCompletedDuplicates(checklist, 'new'), 0);
		assert.equal(app.normalizeChecklistText('  Brown   rice '), 'brown rice');
	});

	it('is one change, so a collaborator never sees it half done', () => {
		const { doc, checklist } = listOf([['m1', 'Milk', true], ['m2', 'Milk', true], ['new', 'Milk']]);
		let updates = 0;
		doc.on('update', () => { updates += 1; });
		app.removeCompletedDuplicates(checklist, 'new');
		assert.equal(updates, 1);
	});
});

describe('two people on one list', () => {
	const sync = (a, b) => {
		Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
		Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
	};
	const pair = (rows) => {
		const a = listOf(rows);
		const b = new Y.Doc();
		Y.applyUpdate(b, Y.encodeStateAsUpdate(a.doc));
		return { a, b: { doc: b, checklist: b.getArray('checklist') } };
	};

	it('both typing "Milk" at once ends with both new rows and no history, the same on both', () => {
		const { a, b } = pair([['m1', 'Milk', true], ['m2', 'Milk', true], ['bread', 'Bread']]);
		const add = (side, id) => side.doc.transact(() => {
			const row = new Y.Map();
			row.set('id', id); row.set('text', 'Milk'); row.set('completed', false); row.set('parentId', null);
			side.checklist.push([row]);
		});
		add(a, 'fromA');
		add(b, 'fromB');
		app.removeCompletedDuplicates(a.checklist, 'fromA');
		app.removeCompletedDuplicates(b.checklist, 'fromB');
		sync(a.doc, b.doc);
		assert.deepEqual(ids(a.checklist).sort(), ['bread', 'fromA', 'fromB']);
		assert.deepEqual(ids(a.checklist), ids(b.checklist), 'converged');
	});

	it('unticking an old "Milk" while the other person clears it: the delete wins, nothing duplicates', () => {
		const { a, b } = pair([['old', 'Milk', true], ['new', 'Milk']]);
		app.removeCompletedDuplicates(a.checklist, 'new');
		b.checklist.toArray().find((row) => row.get('id') === 'old').set('completed', false);
		sync(a.doc, b.doc);
		assert.deepEqual(ids(a.checklist), ['new']);
		assert.deepEqual(ids(b.checklist), ['new']);
	});
});
