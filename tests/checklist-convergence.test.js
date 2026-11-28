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
// The REAL conversion the app uses, not a stand-in. y-prosemirror and prosemirror-model both
// load in Node, so the one operation at the heart of this bug is exercised for real; only the
// four-line wrapper around it is mirrored here, and the source-guard block at the bottom pins
// that the wrapper still matches.
const { Schema } = require('prosemirror-model');
const { prosemirrorJSONToYXmlFragment } = require('y-prosemirror');

/**
 * A checklist row's rich content is a minimal doc: paragraphs of text. That is all this bug
 * needs, and a cut-down schema keeps the harness free of TipTap (which cannot load in Node).
 */
const schema = new Schema({
	nodes: {
		doc: { content: 'paragraph+' },
		paragraph: { content: 'text*', toDOM: () => ['p', 0] },
		text: {},
	},
});

const richDoc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] });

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

/** The rich fragment for a row: one paragraph holding the row's text, built the real way. */
function makeRichFragment(text) {
	const fragment = new Y.XmlFragment();
	prosemirrorJSONToYXmlFragment(schema, richDoc(text), fragment);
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
 * `replaceRichFragmentFromJson` as it stands NOW (richText.ts:1818) - no pre-clear.
 *
 * `prosemirrorJSONToYXmlFragment` runs y-prosemirror's `updateYFragment`, which diffs the
 * existing fragment against the target and applies only the difference. Identical content means
 * zero operations, which is what makes two clients writing the same thing a no-op rather than a
 * double insert.
 */
function replaceRichFragment(map, text) {
	const fragment = map.get(RICH_FIELD);
	const doc = map.doc;
	const apply = () => {
		prosemirrorJSONToYXmlFragment(schema, richDoc(text), fragment);
	};
	if (doc) doc.transact(apply);
	else apply();
}

/**
 * The OLD wrapper, kept so the bug stays reproducible on demand.
 *
 * This is the shape that caused the Costco report: clear the whole fragment, then insert. Its
 * only job now is to prove the pattern is unsafe, so that if anyone reintroduces a clear in the
 * real function the tests below say why it cannot come back.
 */
function clobberRichFragment(map, text) {
	const fragment = map.get(RICH_FIELD);
	const doc = map.doc;
	const apply = () => {
		if (fragment.length > 0) fragment.delete(0, fragment.length);
		prosemirrorJSONToYXmlFragment(schema, richDoc(text), fragment);
	};
	if (doc) doc.transact(apply);
	else apply();
}

function setRich(map, paragraphs) {
	const fragment = map.get(RICH_FIELD);
	const doc = map.doc;
	const json = {
		type: 'doc',
		content: paragraphs.length > 0
			? paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
			: [{ type: 'paragraph', content: [] }],
	};
	const apply = () => { prosemirrorJSONToYXmlFragment(schema, json, fragment); };
	if (doc) doc.transact(apply); else apply();
}

/**
 * Typing a new row, as `insertChecklistItemAfter` does now: it just adds a row.
 *
 * It used to look for an already-COMPLETED row with the same text and, if it found one, revive
 * that row and delete the one you had just typed. That is what put weeks-old ticked-off items
 * back in the active list, and it was removed on 2026-11-27. `typeRowOldWay` below keeps the old
 * behaviour so the tests can show what changed.
 */
function typeRow(shopper, { id, text }) {
	return addRow(shopper.checklist, { id, text });
}

/** The removed merge, kept only so a test can state what it used to do. */
function typeRowOldWay(shopper, { id, text }) {
	const checklist = shopper.checklist;
	const newRow = addRow(checklist, { id, text });

	// The match was computed against this client's OWN local state, which is the part that never
	// survived concurrency: offline, neither client can see the other's new row.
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

describe('FIXED: concurrent writes to one row converge to a single copy', () => {
	it('two people writing the same row', () => {
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Milk' }]);

		dax.online = false;
		carol.online = false;
		replaceRichFragment(dax.find('a'), 'Milk');
		replaceRichFragment(carol.find('a'), 'Milk');
		dax.online = true;
		carol.online = true;
		syncAll(dax, carol);

		assertConverged([dax, carol]);
		assert.equal(dax.rows().length, 1);
		assert.equal(dax.rows()[0].rendered, 'Milk');
	});

	it('three people - the shape in the report', () => {
		const all = [new Shopper('dax'), new Shopper('carol'), new Shopper('son')];
		seed(all, [{ id: 'a', text: 'Milk' }, { id: 'b', text: 'Bread' }]);

		for (const s of all) s.online = false;
		for (const s of all) {
			replaceRichFragment(s.find('a'), 'Milk');
			replaceRichFragment(s.find('b'), 'Bread');
		}
		for (const s of all) s.online = true;
		syncAll(...all);

		assertConverged(all);
		for (const s of all) assertNoTextDuplicatedInsideRow(s);
		assert.deepEqual(all[0].rows().map((r) => r.rendered), ['Milk', 'Bread']);
	});

	it('and with every client online, which is the second sighting', () => {
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Bread' }]);

		replaceRichFragment(dax.find('a'), 'Bread');
		replaceRichFragment(carol.find('a'), 'Bread');
		syncAll(dax, carol); // first sync AFTER both edits, as a round trip would be

		assert.equal(dax.rows()[0].rendered, 'Bread');
	});

	it('REGRESSION GUARD: the old clear-then-insert still duplicates, so it must not come back', () => {
		// This is the only test that uses the old wrapper. It exists so the reason for the fix
		// cannot be lost: if someone reintroduces a clear in replaceRichFragmentFromJson, the
		// source guard at the bottom fails and this explains what they just re-broke.
		const all = [new Shopper('dax'), new Shopper('carol'), new Shopper('son')];
		seed(all, [{ id: 'a', text: 'Milk' }]);

		for (const s of all) s.online = false;
		for (const s of all) clobberRichFragment(s.find('a'), 'Milk');
		for (const s of all) s.online = true;
		syncAll(...all);

		assert.equal(all[0].rows()[0].rendered, ['Milk', 'Milk', 'Milk'].join('\n'), 'the original bug, on demand');
		assert.equal(all[0].rows().length, 1, 'one row - the duplication is INSIDE it');
	});
});

describe('the fix did not turn the write into a no-op', () => {
	// Removing a clear is exactly the kind of change that quietly stops content from being
	// written at all, or leaves stale text behind when the new content is shorter. These are the
	// cases that would make the fix worse than the bug.

	it('a real edit still lands and still propagates', () => {
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Milk' }]);

		replaceRichFragment(dax.find('a'), 'Oat milk');
		syncAll(dax, carol);

		assert.equal(dax.rows()[0].rendered, 'Oat milk');
		assert.equal(carol.rows()[0].rendered, 'Oat milk');
	});

	it('replacing longer content with shorter removes the surplus', () => {
		// The job the clear used to do. updateYFragment's diff has to delete the extra nodes.
		const dax = new Shopper('dax');
		seed([dax], [{ id: 'a', text: 'x' }]);
		const map = dax.find('a');

		setRich(map, ['one', 'two', 'three']);
		assert.equal(renderRich(map), ['one', 'two', 'three'].join('\n'));

		setRich(map, ['one']);
		assert.equal(renderRich(map), 'one', 'surplus paragraphs must be gone');

		setRich(map, []);
		assert.equal(renderRich(map), '', 'emptying still works');
	});

	it('clearing a row to empty and back is still correct across clients', () => {
		const dax = new Shopper('dax');
		const carol = new Shopper('carol');
		seed([dax, carol], [{ id: 'a', text: 'Milk' }]);

		replaceRichFragment(dax.find('a'), '');
		syncAll(dax, carol);
		assert.equal(carol.rows()[0].rendered, '');

		replaceRichFragment(carol.find('a'), 'Milk');
		syncAll(dax, carol);
		assert.equal(dax.rows()[0].rendered, 'Milk');
	});
});

describe('FIXED: a weeks-old completed item is left where it is', () => {
	it('typing an item that matches a completed row no longer revives it', () => {
		// The report: "completed items from weeks ago somehow ended up merging into the list".
		// That was this, working exactly as designed.
		const dax = new Shopper('dax');
		seed([dax], [{ id: 'old', text: 'Milk', completed: true, completedAt: 1 }]);

		typeRow(dax, { id: 'new', text: 'Milk' });

		const rows = dax.rows();
		assert.equal(rows.length, 2, 'the typed row stays and the completed one is untouched');
		const old = rows.find((r) => r.id === 'old');
		assert.equal(old.completed, true, 'last week’s milk stays ticked off');
		assert.equal(rows.find((r) => r.id === 'new').completed, false);
	});

	it('for comparison: the OLD behaviour hauled the old row back into the active list', () => {
		const dax = new Shopper('dax');
		seed([dax], [{ id: 'old', text: 'Milk', completed: true, completedAt: 1 }]);

		typeRowOldWay(dax, { id: 'new', text: 'Milk' });

		const rows = dax.rows();
		assert.equal(rows.length, 1, 'the row you typed was deleted');
		assert.equal(rows[0].id, 'old', 'and a weeks-old completed row became the active one');
		assert.equal(rows[0].completed, false);
	});

	it('three people adding the same item offline get three rows, which is now correct', () => {
		// Each of them genuinely added an item, so three rows is the honest outcome and it is
		// what the user chose: visible, and fixable by hand. Do not "fix" this back into a
		// merge - that is the behaviour above.
		const all = [new Shopper('dax'), new Shopper('carol'), new Shopper('son')];
		seed(all, [{ id: 'old', text: 'Milk', completed: true, completedAt: 1 }]);

		for (const s of all) s.online = false;
		typeRow(all[0], { id: 'dax-milk', text: 'Milk' });
		typeRow(all[1], { id: 'carol-milk', text: 'Milk' });
		typeRow(all[2], { id: 'son-milk', text: 'Milk' });
		for (const s of all) s.online = true;
		syncAll(...all);

		assertConverged(all);
		assert.equal(all[0].rows().length, 4, 'three new rows plus the untouched completed one');
		assert.equal(all[0].rows().find((r) => r.id === 'old').completed, true);
		// And critically, none of the four has its own text duplicated INSIDE it - that was
		// the other bug, and it is the one that was never acceptable.
		for (const s of all) assertNoTextDuplicatedInsideRow(s);
	});
});

describe('the real source still matches this harness', () => {
	// The fragment conversion above is the REAL y-prosemirror function, so that part needs no
	// guarding. What does need guarding is the four-line wrapper around it and the document
	// shape, both of which are mirrored here. If one of these fails, the app changed and this
	// file is now describing code that no longer exists.
	const read = (relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

	it('replaceRichFragmentFromJson does NOT clear the fragment first', () => {
		// THE fix. Clearing first destroys the content updateYFragment needs to diff against,
		// which turns a careful diffing update into a blind double insert on every client.
		// The REGRESSION GUARD test above shows exactly what comes back if this is undone.
		const source = read('src/core/richText.ts');
		const start = source.indexOf('export function replaceRichFragmentFromJson');
		assert.notEqual(start, -1, 'the function was renamed or removed');
		const body = source.slice(start, source.indexOf('\n}', start));
		assert.doesNotMatch(
			body,
			/^\s*fragment\.delete\(/m,
			'a clear is back in replaceRichFragmentFromJson - this is the Costco bug'
		);
		assert.match(body, /prosemirrorJSONToYXmlFragment/, 'it must still write the content');
	});

	it('the conversion it relies on still diffs rather than appends', () => {
		// Removing our clear is only correct because y-prosemirror diffs internally. If the
		// library ever stops doing that, the fix silently becomes an append.
		const lib = read('node_modules/y-prosemirror/src/lib.js');
		const body = lib.slice(lib.indexOf('export function prosemirrorToYXmlFragment'));
		assert.match(body.slice(0, 400), /updateYFragment\(/);
	});

	it('a checklist row still stores its rich content in a nested fragment', () => {
		assert.match(read('src/core/richText.ts'), /CHECKLIST_ITEM_RICH_FIELD = 'contentRich'/);
		assert.match(read('src/core/noteModel.ts'), /getArray<Y\.Map<any>>\('checklist'\)/);
	});

	it('the completed-match merge is gone and stays gone', () => {
		// Removed 2026-11-27 by product decision. If any of these come back, a typed row can
		// once again revive somebody else's weeks-old completed item.
		const source = read('src/components/Editors/NoteEditor.tsx');
		assert.doesNotMatch(
			source,
			/^(?!\/\/).*findMostRecentCompletedChecklistMatch\s*\(/m,
			'the completed-match merge is back'
		);
		assert.doesNotMatch(source, /matchedCompleted\.set\('completed',\s*false\)/, 'a revive is back');
	});
});
