'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// THE COSTCO HARNESS — three people on one shared checklist, bad connectivity.
//
// The reported bug, verbatim: three of us walk around a warehouse ticking items
// off a shared checklist. Parts of the store have no signal, the rest has 5G
// that carries nothing. When connectivity returns, the list comes back as
//
//     [ ] Milk
//         Milk
//         Milk
//     [ ] Bread
//         Bread
//
// and completed items from WEEKS ago reappear in the active list. It happened a
// second time with a good connection on both ends, in a different shopping
// complex, on a different list — which is the detail that matters most, because
// it means this is not primarily about being offline.
//
// WHY THIS IS A NODE TEST AND NOT A FIELD REPORT
//
// Yjs is a CRDT: concurrent merges converge, and merging never duplicates. So
// "the merge duplicated my items" cannot be what happened. Something else is
// creating those nodes, and whatever it is must be reachable without a store, a
// phone, or a bad radio — CRDT convergence is pure logic. This file runs the
// real document shape through real divergence in milliseconds.
//
// WHAT THIS MODELS, AND HOW FAITHFULLY
//
// The document shape is the real one: `doc.getArray('checklist')` holding one
// `Y.Map` per row, each with a nested `Y.XmlFragment` under `contentRich`
// (noteModel.ts:290, richText.ts:35).
//
// The OPERATIONS are transcribed from the shipped code rather than imported,
// because neither `richText.ts` nor `noteModel.ts` can be loaded in Node today
// (an ESM/CJS wall and a require cycle respectively — the same reason the
// highest-churn files have no tests at all). Transcription is a real weakness:
// it can drift from the code it mimics. So `describe('the real source still
// does it this way')` at the bottom reads the actual source files and asserts
// the patterns are still there. If somebody fixes the real code, that block
// fails and tells you to come back here. Treat those assertions as part of the
// harness, not decoration.
//
// Run individually:  node --test tests/checklist-convergence.test.js
// Run with suite:    npm test
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Y = require('yjs');

const CHECKLIST_FIELD = 'checklist';
const RICH_FIELD = 'contentRich';

// ─── The shoppers ────────────────────────────────────────────────────────────

/**
 * One person's device. `online` decides whether `syncAll` includes them, which
 * is the only thing "being in the dead aisle by the freezers" means here.
 */
class Shopper {
	constructor(name) {
		this.name = name;
		this.doc = new Y.Doc();
		this.online = true;
	}

	get checklist() {
		return this.doc.getArray(CHECKLIST_FIELD);
	}

	/** Visible rows, the way the editor renders them: active first, then completed. */
	rows() {
		return this.checklist.toArray().map((map) => ({
			id: map.get('id'),
			text: map.get('text'),
			completed: map.get('completed') === true,
			// What the user actually SEES inside the row, which is the rich fragment and
			// not the plain `text` field. The duplication in the report is visible here.
			rendered: renderRich(map),
		}));
	}

	find(id) {
		return this.checklist.toArray().find((map) => map.get('id') === id) ?? null;
	}
}

/**
 * Everyone online exchanges state, twice, until it settles — which is what a
 * real server round trip does (each client sends what the other lacks).
 */
function syncAll(...shoppers) {
	const live = shoppers.filter((s) => s.online);
	for (let pass = 0; pass < 2; pass += 1) {
		for (const a of live) {
			for (const b of live) {
				if (a === b) continue;
				Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc)));
			}
		}
	}
}

/** Everyone starts from the same list, as they would from the server. */
function seed(shoppers, items) {
	const [first] = shoppers;
	first.doc.transact(() => {
		for (const item of items) addRow(first.checklist, item);
	});
	for (const other of shoppers.slice(1)) {
		Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(first.doc));
	}
}

// ─── Operations, transcribed from the shipped code ───────────────────────────

/** The rich fragment for a row: one paragraph holding the row's text. */
function makeRichFragment(text) {
	const fragment = new Y.XmlFragment();
	const paragraph = new Y.XmlElement('paragraph');
	paragraph.insert(0, [new Y.XmlText(text)]);
	fragment.insert(0, [paragraph]);
	return fragment;
}

function renderRich(map) {
	const fragment = map.get(RICH_FIELD);
	if (!(fragment instanceof Y.XmlFragment)) return null;
	return fragment
		.toArray()
		.map((node) => (node instanceof Y.XmlElement ? node.toArray().map((t) => t.toString()).join('') : node.toString()))
		.join('\n');
}

function addRow(checklist, { id, text, completed = false, completedAt = null }, index) {
	const map = new Y.Map();
	checklist.insert(index ?? checklist.length, [map]);
	map.set('id', id);
	map.set('text', text);
	map.set('completed', completed);
	map.set('completedAt', completedAt);
	map.set(RICH_FIELD, makeRichFragment(text));
	return map;
}

/**
 * `replaceRichFragmentFromJson` (richText.ts:1818).
 *
 *     if (doc && fragment.length > 0) fragment.delete(0, fragment.length);
 *     prosemirrorJSONToYXmlFragment(schema, json, fragment);
 *
 * Delete-everything-then-insert, inside one transaction. On a single client that
 * is a replace. Across two clients it is not, and that is the whole bug.
 */
function replaceRichFragment(map, text) {
	const fragment = map.get(RICH_FIELD);
	const doc = map.doc;
	const apply = () => {
		if (fragment.length > 0) fragment.delete(0, fragment.length);
		const paragraph = new Y.XmlElement('paragraph');
		paragraph.insert(0, [new Y.XmlText(text)]);
		fragment.insert(0, [paragraph]);
	};
	if (doc) doc.transact(apply);
	else apply();
}

/**
 * `findMostRecentCompletedChecklistMatch` + the merge branch in
 * `insertChecklistItemAfter` / `acceptChecklistAutocompleteSuggestion`
 * (NoteEditor.tsx:3344-3358 and :3408-3416).
 *
 * Typing text that matches an already-COMPLETED row revives that row and deletes
 * the one you just typed. The match is computed against this client's own local
 * state — which is the part that does not survive concurrency.
 */
function typeRow(shopper, { id, text }) {
	const checklist = shopper.checklist;
	const newRow = addRow(checklist, { id, text });

	const matched = checklist
		.toArray()
		.filter((map) => map.get('completed') === true && map.get('text') === text && map.get('id') !== id)
		.sort((a, b) => (b.get('completedAt') ?? 0) - (a.get('completedAt') ?? 0))[0];

	if (matched) {
		shopper.doc.transact(() => {
			matched.set('completed', false);
			matched.set('completedAt', null);
			const index = checklist.toArray().indexOf(newRow);
			if (index !== -1) checklist.delete(index, 1);
		});
	}
	return newRow;
}

/** Ticking an item off. A plain Y.Map set — the one operation here that is safe. */
function tick(shopper, id, at = Date.now()) {
	const map = shopper.find(id);
	if (!map) return;
	shopper.doc.transact(() => {
		map.set('completed', true);
		map.set('completedAt', at);
	});
}

// ─── Invariants ──────────────────────────────────────────────────────────────

function assertConverged(shoppers) {
	const [first, ...rest] = shoppers;
	const reference = JSON.stringify(first.rows());
	for (const other of rest) {
		assert.equal(JSON.stringify(other.rows()), reference, `${other.name} diverged from ${first.name}`);
	}
}

/** Nobody's row should contain its own text twice. This is the reported symptom. */
function assertNoTextDuplicatedInsideRow(shopper) {
	for (const row of shopper.rows()) {
		if (row.rendered == null) continue;
		const occurrences = row.rendered.split(row.text).length - 1;
		assert.equal(
			occurrences,
			1,
			`${shopper.name}: row "${row.text}" renders its text ${occurrences}x -> ${JSON.stringify(row.rendered)}`
		);
	}
}

function assertNoDuplicateRowText(shopper) {
	const seen = new Map();
	for (const row of shopper.rows()) seen.set(row.text, (seen.get(row.text) ?? 0) + 1);
	const dupes = [...seen].filter(([, count]) => count > 1);
	assert.deepEqual(dupes, [], `${shopper.name} has duplicate rows: ${JSON.stringify(dupes)}`);
}

// ─────────────────────────────────────────────────────────────────────────────

describe('baseline: the CRDT itself is not the problem', () => {
	it('three people ticking different items offline converge perfectly', () => {
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		const son = new Shopper('son');
		const all = [dax, carol, son];
		seed(all, [
			{ id: 'a', text: 'Milk' },
			{ id: 'b', text: 'Bread' },
			{ id: 'c', text: 'Eggs' },
		]);

		for (const s of all) s.online = false;
		tick(dax, 'a', 1000);
		tick(carol, 'b', 1001);
		tick(son, 'c', 1002);
		for (const s of all) s.online = true;
		syncAll(...all);

		assertConverged(all);
		assertNoDuplicateRowText(dax);
		assertNoTextDuplicatedInsideRow(dax);
		assert.deepEqual(dax.rows().map((r) => r.completed), [true, true, true]);
	});
});

describe('BUG 1 — a "replace" of a row\'s rich content duplicates it under concurrency', () => {
	it('two people editing the same row end up with the text twice INSIDE one row', { todo: 'KNOWN BUG, not yet fixed - this is the Costco duplication. Remove the todo flag when the fix lands.' }, () => {
		// This is the exact shape in the report: one checkbox, the label repeated
		// underneath it. Not two rows — one row rendering two paragraphs.
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Milk' }]);

		dax.online = false;
		carol.online = false;
		// Both "replace" the fragment. Each deletes only the paragraph IT can see and
		// inserts its own; the deletes cancel their own targets, both inserts survive.
		replaceRichFragment(dax.find('a'), 'Milk');
		replaceRichFragment(carol.find('a'), 'Milk');
		dax.online = true;
		carol.online = true;
		syncAll(dax, carol);

		assertConverged([dax, carol]);
		assert.equal(dax.rows().length, 1, 'still one row - so this is not a row-level duplicate');
		assert.equal(
			dax.rows()[0].rendered,
			'Milk',
			`REPRODUCED: one row renders its text more than once -> ${JSON.stringify(dax.rows()[0].rendered)}`
		);
	});

	it('three people produce three copies, which is what the report showed', { todo: 'KNOWN BUG, not yet fixed - this is the Costco duplication. Remove the todo flag when the fix lands.' }, () => {
		const all = [new Shopper('dax'), new Shopper('carol'), new Shopper('son')];
		seed(all, [{ id: 'a', text: 'Milk' }]);

		for (const s of all) s.online = false;
		for (const s of all) replaceRichFragment(s.find('a'), 'Milk');
		for (const s of all) s.online = true;
		syncAll(...all);

		const rendered = all[0].rows()[0].rendered;
		const copies = rendered.split('Milk').length - 1;
		assert.equal(copies, 1, `REPRODUCED: ${copies} copies of "Milk" in one row -> ${JSON.stringify(rendered)}`);
	});

	it('and it needs no bad connection at all - only two edits close together', { todo: 'KNOWN BUG, not yet fixed - this is the Costco duplication. Remove the todo flag when the fix lands.' }, () => {
		// The second sighting had good signal on both ends. Concurrency is not the same
		// thing as being offline: any two edits between syncs are concurrent, and on a
		// slow link "between syncs" can be a couple of seconds.
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Bread' }]);

		replaceRichFragment(dax.find('a'), 'Bread');
		replaceRichFragment(carol.find('a'), 'Bread');
		syncAll(dax, carol); // first sync AFTER both edits, as a round trip would be

		assert.equal(
			dax.rows()[0].rendered,
			'Bread',
			`REPRODUCED with both clients online -> ${JSON.stringify(dax.rows()[0].rendered)}`
		);
	});
});

describe('BUG 2 — a weeks-old completed item is revived into the active list', () => {
	it('typing an item that matches a completed row un-completes the old row', () => {
		// Single client, no concurrency: this is the designed behaviour, and it is also
		// precisely "completed items from weeks ago ended up merging into the list".
		const dax = new Shopper('dax');
		seed([dax], [{ id: 'old', text: 'Milk', completed: true, completedAt: 1 }]);

		typeRow(dax, { id: 'new', text: 'Milk' });

		const rows = dax.rows();
		assert.equal(rows.length, 1, 'the row you typed is deleted and the old one reused');
		assert.equal(rows[0].id, 'old', 'REVIVED: a completed row from weeks ago is now the active row');
		assert.equal(rows[0].completed, false);
	});

	it('two people typing the same item each keep a row, because neither saw the other', () => {
		// The match is computed from local state. Offline, neither client can see the
		// other's new row, so neither suppresses it - and the old completed row gets
		// revived twice over. Three shoppers, three "Milk"s.
		const all = [new Shopper('dax'), new Shopper('carol'), new Shopper('son')];
		seed(all, [{ id: 'old', text: 'Milk', completed: true, completedAt: 1 }]);

		for (const s of all) s.online = false;
		typeRow(all[0], { id: 'dax-milk', text: 'Milk' });
		typeRow(all[1], { id: 'carol-milk', text: 'Milk' });
		typeRow(all[2], { id: 'son-milk', text: 'Milk' });
		for (const s of all) s.online = true;
		syncAll(...all);

		assertConverged(all);
		assertNoDuplicateRowText(all[0]);
	});
});

describe('the real source still does it this way', () => {
	// The operations above are transcribed, not imported, so these guard against the
	// harness quietly describing code that no longer exists. If one of these fails,
	// the fix landed and the transcription needs updating to match.
	const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

	it('replaceRichFragmentFromJson still clears the whole fragment before inserting', () => {
		const source = read('src/core/richText.ts');
		const body = source.slice(source.indexOf('export function replaceRichFragmentFromJson'));
		assert.match(body.slice(0, 700), /fragment\.delete\(0,\s*fragment\.length\)/);
		assert.match(body.slice(0, 700), /prosemirrorJSONToYXmlFragment/);
	});

	it('a checklist row still stores its rich content in a nested fragment', () => {
		assert.match(read('src/core/richText.ts'), /CHECKLIST_ITEM_RICH_FIELD = 'contentRich'/);
		assert.match(read('src/core/noteModel.ts'), /getArray<Y\.Map<any>>\('checklist'\)/);
	});

	it('the completed-match merge still revives a completed row and deletes the typed one', () => {
		const source = read('src/components/Editors/NoteEditor.tsx');
		assert.match(source, /findMostRecentCompletedChecklistMatch/);
		// The revive: completed -> false on a row the user did not touch.
		assert.match(source, /matchedCompleted\.set\('completed',\s*false\)/);
		assert.match(source, /checklistArray\.delete\(index,\s*1\)/);
	});
});
