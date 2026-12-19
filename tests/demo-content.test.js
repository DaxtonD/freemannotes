'use strict';

// The screenshot demo (scripts/demo). Its notes are built by the app's own note code, so these fail
// if that code stops loading outside a browser or changes shape, instead of the demo quietly
// filling itself with broken notes the day somebody needs a screenshot.
//
// Nothing here connects to a database, and nothing here should: only the name check is tested, never
// the functions that rely on it, because a test that did would do the damage if the check ever broke.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');

const { assertDemoDatabase } = require('../scripts/demo/demoEnv.cjs');
const { loadAppCode } = require('../scripts/demo/appCode.cjs');
const { planNotes, referencesFor, buildNote } = require('../scripts/demo/notes.cjs');
const { richDoc, checklistRows } = require('../scripts/demo/writing.cjs');
const { PEOPLE, WORKSPACES, SIGN_UP_ORDER } = require('../scripts/demo/content/people.cjs');

const GROUPS = [
	require('../scripts/demo/content/home.cjs'),
	require('../scripts/demo/content/northline.cjs'),
	...require('../scripts/demo/content/personal.cjs'),
];

const clients = Object.fromEntries(Object.entries(PEOPLE).map(([key, person]) => [key, {
	key,
	id: `user-${key}`,
	name: person.name,
	avatarUrl: null,
	personalWorkspaceId: `personal-${key}`,
}]));
const noReferences = { person: () => ({}), note: () => ({}) };

describe('the demo database names', () => {
	it('allows the demo and its saved copy', () => {
		assert.equal(assertDemoDatabase('freemandemo'), 'freemandemo');
		assert.equal(assertDemoDatabase('freemandemo_saved'), 'freemandemo_saved');
	});

	it('refuses every other name', () => {
		for (const name of ['freemannotes', 'freemannotes_dev', 'postgres', 'FREEMANDEMO', 'freemandemo2', '', undefined]) {
			assert.throws(() => assertDemoDatabase(name), /Refusing to touch/);
		}
	});
});

describe('demo writing', () => {
	it('reads headings, lists, tasks and tables', () => {
		const doc = richDoc(`
			## Plan
			- one
			- two

			[x] done
			| A | B |
			| 1 | **2** |
		`, noReferences);
		assert.deepEqual(doc.content.map((block) => block.type), ['heading', 'bulletList', 'taskList', 'table']);
		assert.equal(doc.content[1].content.length, 2);
		assert.equal(doc.content[2].content[0].attrs.checked, true);
		assert.deepEqual(doc.content[3].content.map((row) => row.content[0].type), ['tableHeader', 'tableCell']);
	});

	it('reads children, done rows and counts in a checklist', () => {
		const rows = checklistRows(`
			Kitchen
			  [x] Boxes up
			20 - Couplings
		`, noReferences, (json) => json.content[0].content[0].text, 1000);
		assert.deepEqual(rows.map((row) => row.text), ['Kitchen', 'Boxes up', 'Couplings']);
		assert.equal(rows[1].parentId, rows[0].id);
		assert.equal(rows[1].completed, true);
		assert.equal(rows[2].countValue, 20);
		assert.equal(rows[2].parentId, null);
	});
});

describe('demo content', () => {
	const app = loadAppCode();
	const workspaceIds = Object.fromEntries(Object.keys(WORKSPACES).map((key) => [key, `workspace-${key}`]));
	const plan = planNotes(GROUPS, workspaceIds, clients);
	const refs = referencesFor(plan, clients);

	it('signs everybody up exactly once', () => {
		assert.deepEqual([...SIGN_UP_ORDER].sort(), Object.keys(PEOPLE).sort());
	});

	it('builds every note with the app\'s own code', () => {
		for (const group of GROUPS) {
			const named = (names) => Object.fromEntries(names.map((name) => [name, `id of ${name}`]));
			const organizers = { labels: named(Object.keys(group.labels ?? {})), collections: named(group.collections ?? []) };
			for (const { key } of group.notes) {
				const note = plan.get(key);
				const doc = new Y.Doc();
				buildNote(app, doc, note, { refs, organizers, empty: false });
				const metadata = doc.getMap('metadata');
				assert.equal(doc.getText('title').toString(), note.title);
				assert.equal(metadata.get('type'), note.type);
				assert.ok(metadata.get('createdAt') <= metadata.get('updatedAt'), `${key} was changed before it was made`);
				const size = note.type === 'checklist' ? doc.getArray('checklist').length : doc.getXmlFragment('contentRich').length;
				assert.ok(size > 0, `${key} is empty`);
				doc.destroy();
			}
		}
	});
});
