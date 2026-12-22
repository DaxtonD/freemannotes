'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The "Save to" screen's moving parts that don't need a browser: search rows that hold still while
// late results arrive, the recent-destinations list, the current workspace's list, and the wait for
// a note's real content before anything is written into it.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { keepPlaces, nextStableResults } from './src/components/Share/stableResults';
	export { readShareDestinations, rememberShareDestination, forgetShareDestination } from './src/core/shareDestinations';
	export { workspaceTargets, targetFromSearchResult, targetFromDestination } from './src/components/Share/shareTargets';
	export { waitForRealNote, isRealNote } from './src/core/shareIntoNote';
	export { initTextNoteDoc } from './src/core/noteModel';
`);

const key = (row) => row.id;

describe('search rows hold still', () => {
	it('keeps shown rows in place and puts new ones underneath', () => {
		const shown = [{ id: 'a' }, { id: 'b' }];
		const batch = [{ id: 'c' }, { id: 'b', v: 2 }, { id: 'a' }, { id: 'd' }];
		assert.deepEqual(app.keepPlaces(shown, batch, key), [{ id: 'a' }, { id: 'b', v: 2 }, { id: 'c' }, { id: 'd' }]);
	});

	it('keeps a shown row the new batch left out, so nothing below it moves up', () => {
		assert.deepEqual(app.keepPlaces([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }], key).map(key), ['a', 'b']);
	});

	it('starts fresh, in the batch order, when the query changes', () => {
		const current = { query: 'mi', rows: [{ id: 'a' }, { id: 'b' }] };
		const same = app.nextStableResults(current, 'mi', [{ id: 'c' }, { id: 'a' }], key);
		assert.deepEqual(same.rows.map(key), ['a', 'b', 'c']);
		const typed = app.nextStableResults(current, 'mil', [{ id: 'c' }, { id: 'a' }], key);
		assert.deepEqual(typed, { query: 'mil', rows: [{ id: 'c' }, { id: 'a' }] });
	});
});

describe('recent destinations', () => {
	beforeEach(() => {
		const store = new Map();
		// An EventTarget, so code later in the file that listens for 'offline' finds a real window.
		global.window = Object.assign(new EventTarget(), {
			localStorage: {
				getItem: (k) => (store.has(k) ? store.get(k) : null),
				setItem: (k, v) => store.set(k, String(v)),
				removeItem: (k) => store.delete(k),
			},
		});
	});

	const entry = (docId, at, extra = {}) => ({
		docId, openNoteId: docId.split(':')[1], openWorkspaceId: docId.split(':')[0], title: docId, type: 'checklist', groupKind: 'workspace', folderName: null, at, ...extra,
	});

	it('newest first, one entry per note, refreshed when shared into again', () => {
		app.rememberShareDestination('u1', entry('ws:groceries', 1));
		app.rememberShareDestination('u1', entry('ws:recipes', 2));
		app.rememberShareDestination('u1', entry('ws:groceries', 3, { title: 'Groceries!' }));
		const list = app.readShareDestinations('u1');
		assert.deepEqual(list.map((e) => e.docId), ['ws:groceries', 'ws:recipes']);
		assert.equal(list[0].title, 'Groceries!');
	});

	it('is per user, and forgets a note that turned out to be gone', () => {
		app.rememberShareDestination('u1', entry('ws:a', 1));
		app.rememberShareDestination('u2', entry('ws:b', 1));
		assert.deepEqual(app.readShareDestinations('u1').map((e) => e.docId), ['ws:a']);
		app.forgetShareDestination('u1', 'ws:a');
		assert.deepEqual(app.readShareDestinations('u1'), []);
		assert.equal(app.readShareDestinations('u2').length, 1);
	});

	it('keeps at most eight, and shrugs off junk in storage', () => {
		for (let i = 0; i < 12; i += 1) app.rememberShareDestination('u1', entry(`ws:n${i}`, i));
		assert.equal(app.readShareDestinations('u1').length, 8);
		global.window.localStorage.setItem('freemannotes.shareDestinations.v1:u3', '{not json');
		assert.deepEqual(app.readShareDestinations('u3'), []);
		assert.deepEqual(app.readShareDestinations(null), []);
	});

	it('greys a recent note out when you are now a viewer of it', () => {
		const target = app.targetFromDestination(entry('ws:a', 1), { workspaceId: 'ws', workspaceCanEdit: false, sharedPlacements: [] });
		assert.equal(target.canEdit, false);
		const shared = app.targetFromDestination(
			entry('ws:x', 1, { openNoteId: 'shared-placement:p1', groupKind: 'shared' }),
			{ workspaceId: 'ws', workspaceCanEdit: true, sharedPlacements: [{ aliasId: 'shared-placement:p1', role: 'VIEWER', roomId: 'other:x' }] },
		);
		assert.equal(shared.canEdit, false);
		const elsewhere = app.targetFromDestination(entry('other:a', 1), { workspaceId: 'ws', workspaceCanEdit: false, sharedPlacements: [] });
		assert.equal(elsewhere.canEdit, true, 'another workspace is judged when it is picked');
	});
});

describe('the current workspace list', () => {
	const note = (id, extra = {}) => ({ id, type: 'text', title: id, content: '', checklistItems: [], trashed: false, archived: false, docId: null, ...extra });
	const noDocs = { hasDoc: () => false, getDoc: () => { throw new Error('none'); } };

	it('is the grid order, without the archived and trashed, with shared notes by their room', () => {
		const snapshot = {
			workspaceId: 'ws',
			notes: [
				note('pinned'), note('old', { archived: true }), note('gone'), note('shared-placement:p1', { title: 'Mom' }),
				note('shared-placement:p2'), note('list', { type: 'checklist', title: '', checklistItems: [{ text: 'Milk' }] }),
			],
			archivedIds: [],
			trashedIds: ['gone'],
		};
		const rows = app.workspaceTargets({
			snapshot, workspaceId: 'ws', workspaceCanEdit: true,
			sharedPlacements: [{ aliasId: 'shared-placement:p1', roomId: 'mom:recipes', role: 'VIEWER', folderName: null }],
			docs: noDocs,
		});
		assert.deepEqual(rows.map((row) => row.docId), ['ws:pinned', 'mom:recipes', 'ws:list']);
		assert.equal(rows[1].canEdit, false);
		assert.equal(rows[1].groupKind, 'shared');
		assert.equal(rows[2].preview, 'Milk', 'an untitled checklist is told apart by its first item');
	});

	it('prefers a loaded note’s own title, and drops one the live copy says is trashed', () => {
		const live = new Y.Doc();
		app.initTextNoteDoc(live, 'Renamed', 'Body');
		const trashed = new Y.Doc();
		app.initTextNoteDoc(trashed, 'Bye', '');
		trashed.getMap('metadata').set('trashed', true);
		const docs = { hasDoc: (id) => id === 'a' || id === 'b', getDoc: (id) => (id === 'a' ? live : trashed) };
		const rows = app.workspaceTargets({
			snapshot: { workspaceId: 'ws', notes: [note('a', { title: 'Old' }), note('b')], archivedIds: [], trashedIds: [] },
			workspaceId: 'ws', workspaceCanEdit: true, sharedPlacements: [], docs,
		});
		assert.deepEqual(rows.map((row) => row.title), ['Renamed']);
	});

	it('is empty for another workspace’s snapshot', () => {
		assert.deepEqual(app.workspaceTargets({
			snapshot: { workspaceId: 'other', notes: [note('a')], archivedIds: [], trashedIds: [] },
			workspaceId: 'ws', workspaceCanEdit: true, sharedPlacements: [], docs: noDocs,
		}), []);
	});
});

describe('search results as rows', () => {
	it('carries the room, how to open it, and whether it can be written to', () => {
		const target = app.targetFromSearchResult({
			docId: 'fam:list', noteId: 'list', title: 'Untitled', snippet: 'Milk eggs', archived: true, type: 'checklist',
			group: { kind: 'workspace', label: 'Family', workspaceId: 'fam' }, openWorkspaceId: 'fam', openNoteId: 'list', folderName: null, canEdit: false,
		});
		assert.deepEqual(
			[target.docId, target.openWorkspaceId, target.title, target.preview, target.canEdit, target.archived],
			['fam:list', 'fam', '', 'Milk eggs', false, true],
		);
		const older = app.targetFromSearchResult({
			docId: 'fam:a', noteId: 'a', title: 'A', snippet: '', archived: false, type: 'text',
			group: { kind: 'workspace', label: 'Family', workspaceId: 'fam' }, openWorkspaceId: 'fam', openNoteId: 'a', folderName: null,
		});
		assert.equal(older.canEdit, true, 'an older server sends no canEdit: the note has the last word');
	});
});

describe('waiting for a note to arrive', () => {
	it('is done at once for a note already here', async () => {
		const doc = new Y.Doc();
		app.initTextNoteDoc(doc, 'Here', '');
		assert.equal(await app.waitForRealNote(doc, { signal: new AbortController().signal, isOffline: () => true }), true);
	});

	it('gives up at once for an empty stub when offline', async () => {
		assert.equal(await app.waitForRealNote(new Y.Doc(), { signal: new AbortController().signal, isOffline: () => true }), false);
	});

	it('waits for the server copy, then says yes', async () => {
		const stub = new Y.Doc();
		const server = new Y.Doc();
		app.initTextNoteDoc(server, 'From the server', 'Body');
		const waiting = app.waitForRealNote(stub, { signal: new AbortController().signal, isOffline: () => false });
		assert.equal(app.isRealNote(stub), false);
		Y.applyUpdate(stub, Y.encodeStateAsUpdate(server));
		assert.equal(await waiting, true);
	});

	it('stops when the user gives up', async () => {
		const abort = new AbortController();
		const waiting = app.waitForRealNote(new Y.Doc(), { signal: abort.signal, isOffline: () => false });
		abort.abort();
		assert.equal(await waiting, false);
	});

	it('stops when the phone goes offline while waiting', async () => {
		global.window = new EventTarget();
		const waiting = app.waitForRealNote(new Y.Doc(), { signal: new AbortController().signal, isOffline: () => false });
		global.window.dispatchEvent(new Event('offline'));
		assert.equal(await waiting, false);
	});
});
