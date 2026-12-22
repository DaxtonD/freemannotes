'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Sharing into a note that already exists: text goes on the end as new paragraphs (text note) or new
// rows (checklist), links become previews. Made-up notes in the real document shape.
//
// The thing to protect: nothing already in the note is rewritten. The note may be open on somebody
// else's phone, so the convergence tests below edit the same note on a second doc at the same time
// and check both changes survive, once each.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { shareIntoNote, shareLinesForChecklist, canShareIntoType, shareHasText } from './src/core/shareIntoNote';
	export { initTextNoteDoc, initChecklistNoteDoc, initDrawingNoteDoc } from './src/core/noteModel';
	export { getPlainTextFromRichFragment } from './src/core/richText';
	export { getNotePreviewLinksFromDoc } from './src/core/noteLinks';
`);

const share = (body, links = []) => ({ body, links, images: [], documents: [] });
const textOf = (doc) => app.getPlainTextFromRichFragment(doc.getXmlFragment('contentRich'), 'full');
const rows = (doc) => doc.getArray('checklist').toArray().map((row) => [row.get('text'), row.get('completed')]);

function textNote(body) {
	const doc = new Y.Doc();
	app.initTextNoteDoc(doc, 'Recipes', body);
	return doc;
}

function checklistNote(items) {
	const doc = new Y.Doc();
	app.initChecklistNoteDoc(doc, 'Groceries', items.map(([text, completed = false], index) => ({
		id: `row-${index}`, text, completed, parentId: null,
	})));
	return doc;
}

function sync(a, b) {
	Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
	Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

function copyOf(doc) {
	const copy = new Y.Doc();
	Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
	return copy;
}

describe('checklist lines', () => {
	it('takes bullets and boxes off and skips blank lines', () => {
		assert.deepEqual(
			app.shareLinesForChecklist('- Milk\n* Eggs\n\n• Bread\n[ ] Butter\n- [ ] Jam\n[x] Tea\r\n   Flour  \n\t\n'),
			['Milk', 'Eggs', 'Bread', 'Butter', 'Jam', 'Tea', 'Flour'],
		);
	});

	it('leaves a dash inside a line alone', () => {
		assert.deepEqual(app.shareLinesForChecklist('Half-and-half\n-5 degrees'), ['Half-and-half', '-5 degrees']);
	});
});

describe('which notes can take a share', () => {
	it('drawings take photos and documents, but not text or links', () => {
		assert.equal(app.canShareIntoType({ body: '', links: [], images: [{}], documents: [] }, 'drawing'), true);
		assert.equal(app.canShareIntoType({ body: 'hello', links: [], images: [{}], documents: [] }, 'drawing'), false);
		assert.equal(app.canShareIntoType({ body: '', links: ['https://example.com'], images: [], documents: [] }, 'drawing'), false);
		assert.equal(app.canShareIntoType(share('hello'), 'text'), true);
		assert.equal(app.canShareIntoType(share('hello'), 'checklist'), true);
		assert.equal(app.canShareIntoType(share('hello'), undefined), false);
	});
});

describe('sharing into a text note', () => {
	it('adds a paragraph per line after what was there', () => {
		const doc = textNote('Pancakes\nFlour, eggs');
		const result = app.shareIntoNote(doc, share('\nWaffles\n\nSyrup\n'));
		assert.equal(result.added, 3);
		assert.equal(textOf(doc), 'Pancakes\nFlour, eggs\nWaffles\n\nSyrup');
		assert.equal(doc.getText('content').toString(), textOf(doc), 'the plain copy follows');
	});

	it('goes in front of the one empty line of a blank note rather than after it', () => {
		const doc = textNote('');
		app.shareIntoNote(doc, share('First line'));
		assert.equal(textOf(doc).replace(/\n+$/, ''), 'First line');
	});

	it('adds links as previews, once', () => {
		const doc = textNote('Pancakes');
		const first = app.shareIntoNote(doc, share('', ['https://example.com/a']));
		const again = app.shareIntoNote(doc, share('', ['https://example.com/a', 'https://example.com/b']));
		assert.deepEqual([first.links, again.links], [1, 1]);
		assert.deepEqual(app.getNotePreviewLinksFromDoc(doc).map((link) => link.url), ['https://example.com/a', 'https://example.com/b']);
		assert.equal(textOf(doc), 'Pancakes', 'a link-only share adds no text');
	});

	it('keeps somebody else typing in the note at the same moment', () => {
		const mine = textNote('Pancakes\nFlour');
		const theirs = copyOf(mine);
		// They type into the first paragraph while the share goes on the end here.
		const first = theirs.getXmlFragment('contentRich').get(0).get(0);
		first.insert(first.length, ' (fluffy)');
		app.shareIntoNote(mine, share('Waffles'));
		sync(mine, theirs);
		assert.equal(textOf(mine), 'Pancakes (fluffy)\nFlour\nWaffles');
		assert.equal(textOf(theirs), textOf(mine));
	});

	it('two phones sharing into the same note at once keep both, once each', () => {
		const mine = textNote('Pancakes');
		const theirs = copyOf(mine);
		app.shareIntoNote(mine, share('Waffles'));
		app.shareIntoNote(theirs, share('Crepes'));
		sync(mine, theirs);
		const lines = textOf(mine).split('\n');
		assert.equal(lines[0], 'Pancakes');
		assert.deepEqual(lines.slice(1).sort(), ['Crepes', 'Waffles']);
		assert.equal(textOf(theirs), textOf(mine));
	});
});

describe('sharing into a checklist', () => {
	it('adds a row per line at the bottom, unticked', () => {
		const doc = checklistNote([['Bread']]);
		const result = app.shareIntoNote(doc, share('- Milk\n- Eggs'));
		assert.equal(result.added, 2);
		assert.deepEqual(rows(doc), [['Bread', false], ['Milk', false], ['Eggs', false]]);
		const row = doc.getArray('checklist').get(1);
		assert.equal(row.get('parentId'), null);
		assert.equal(typeof row.get('id'), 'string');
	});

	it('clears the ticked-off copies of a shared line, as if it had been typed', () => {
		const doc = checklistNote([['Milk', true], ['Bread'], ['milk', true], ['Eggs', true]]);
		const result = app.shareIntoNote(doc, share('Milk'));
		assert.equal(result.cleared, 2);
		assert.deepEqual(rows(doc), [['Bread', false], ['Eggs', true], ['Milk', false]]);
	});

	it('keeps somebody ticking a row at the same moment', () => {
		const mine = checklistNote([['Bread'], ['Jam']]);
		const theirs = copyOf(mine);
		theirs.getArray('checklist').get(0).set('completed', true);
		app.shareIntoNote(mine, share('Milk'));
		sync(mine, theirs);
		assert.deepEqual(rows(mine), [['Bread', true], ['Jam', false], ['Milk', false]]);
		assert.deepEqual(rows(theirs), rows(mine));
	});
});

describe('sharing into a drawing', () => {
	it('writes nothing: a drawing takes only the photos and documents', () => {
		const doc = new Y.Doc();
		app.initDrawingNoteDoc(doc, 'Plan');
		const before = Y.encodeStateVector(doc);
		const result = app.shareIntoNote(doc, share('hello', ['https://example.com']));
		assert.deepEqual(result, { added: 0, links: 0, cleared: 0 });
		assert.deepEqual(Y.encodeStateVector(doc), before);
	});
});
