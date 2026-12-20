'use strict';

// The Archive section: what's in it, what stays out of it, and whose archive it is.
//
// Run individually:  node --test tests/note-archive.test.js

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

// Bundled, because noteModel reaches browser-only code that plain Node can't load.
const {
	canArchiveNote, isArchivedHere,
	initTextNoteDoc, readArchiveState, readTrashState, setNoteArchived, setNoteTrashed,
	fitNotesToBudget,
	getVisibleNotes,
} = bundleClient(`
	export { canArchiveNote, isArchivedHere } from './src/core/noteArchive';
	export { initTextNoteDoc, readArchiveState, readTrashState, setNoteArchived, setNoteTrashed } from './src/core/noteModel';
	export { fitNotesToBudget } from './src/core/workspaceRenderSnapshot';
	export { getVisibleNotes } from './src/utilities/getVisibleNotes';
`);

const note = (id, overrides = {}) => ({
	id,
	title: id,
	createdAt: 1,
	updatedAt: 1,
	collectionId: null,
	labelIds: [],
	reminderAt: null,
	isPinned: false,
	lastAccessedAt: null,
	trashed: false,
	archived: false,
	...overrides,
});
const ids = (notes) => notes.map((entry) => entry.id);

describe('what each view shows', () => {
	const notes = [note('live'), note('filed', { archived: true }), note('binned', { trashed: true })];

	it('puts every note in exactly one of notes, archive and trash', () => {
		assert.deepEqual(ids(getVisibleNotes(notes, {})), ['live']);
		assert.deepEqual(ids(getVisibleNotes(notes, { showArchived: true })), ['filed']);
		assert.deepEqual(ids(getVisibleNotes(notes, { showTrashed: true })), ['binned']);
	});

	it('does not show a card held on the main grid in the archive as well', () => {
		// keepNoteIds holds a card somebody else trashed where it was. It was never in the archive.
		assert.deepEqual(ids(getVisibleNotes(notes, { showArchived: true, keepNoteIds: new Set(['binned', 'live']) })), ['filed']);
	});

	it('filters inside the archive by collection and label', () => {
		const filed = [
			note('work', { archived: true, collectionId: 'c1', labelIds: ['l1'] }),
			note('home', { archived: true, collectionId: 'c2' }),
		];
		assert.deepEqual(ids(getVisibleNotes(filed, { showArchived: true, selectedCollectionId: 'c2' })), ['home']);
		assert.deepEqual(ids(getVisibleNotes(filed, { showArchived: true, selectedLabelIds: ['l1'] })), ['work']);
	});
});

describe('whose archive it is', () => {
	it('never lets the owner archiving a note take it out of the grid of someone they shared it with', () => {
		assert.equal(isArchivedHere('note-1', true), true);
		assert.equal(isArchivedHere('shared-placement:abc', true), false);
		assert.equal(isArchivedHere('note-1', false), false);
	});

	it('only offers to archive your own notes', () => {
		assert.equal(canArchiveNote('note-1'), true);
		assert.equal(canArchiveNote('shared-placement:abc'), false);
		assert.equal(canArchiveNote(''), false);
	});

	it('does not remember a shared note as archived when the saved grid runs out of room', () => {
		const result = fitNotesToBudget([note('shared-placement:abc', { archived: true }), note('mine', { archived: true })], 1);
		assert.deepEqual(result.archivedIds, ['mine']);
	});
});

describe('the flag itself', () => {
	function textNote() {
		const doc = new Y.Doc();
		initTextNoteDoc(doc, 'Title', 'Body');
		return doc;
	}

	it('goes there and back', () => {
		const doc = textNote();
		setNoteArchived(doc, true);
		assert.equal(readArchiveState(doc).archived, true);
		assert.ok(readArchiveState(doc).archivedAt);
		setNoteArchived(doc, false);
		assert.deepEqual(readArchiveState(doc), { archived: false, archivedAt: null });
	});

	it('is never both archived and in the trash', () => {
		const doc = textNote();
		setNoteArchived(doc, true);
		setNoteTrashed(doc, true);
		assert.equal(readArchiveState(doc).archived, false);
		setNoteArchived(doc, true);
		assert.equal(readTrashState(doc).trashed, false);
	});
});
