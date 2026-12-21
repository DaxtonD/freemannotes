'use strict';

// Select mode and the batch actions behind its bar (core/noteSelection.ts, core/noteBatchActions.ts).
// Asked for after a Keep import left a thousand-odd archived notes to delete one menu at a time.
// What matters here: the quick picks only ever touch what's on screen, a batch asks ONE question
// and only when it should, and a share is ended before its note is trashed, never after.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { selectAllVisible, invertSelection, toggleInSelection, pruneToVisible } from './src/core/noteSelection';
	export { runInBatches, trashNotes, setNotesArchived, restoreNotes, deleteNotesForever } from './src/core/noteBatchActions';
	export { isMobileDismissLayerHistoryState } from './src/core/overlayHistory';
`);

const sorted = (set) => [...set].sort();

describe('select mode: the quick picks', () => {
	it('All takes everything on screen', () => {
		assert.deepEqual(sorted(app.selectAllVisible(['b', 'a', 'c'])), ['a', 'b', 'c']);
	});

	it('Invert flips only what is on screen, and drops picks that have gone', () => {
		const result = app.invertSelection(['a', 'b', 'c'], new Set(['a', 'gone']));
		assert.deepEqual(sorted(result), ['b', 'c']);
	});

	it('a tap ticks, a second tap unticks', () => {
		const once = app.toggleInSelection(new Set(), 'a');
		assert.deepEqual(sorted(once), ['a']);
		assert.deepEqual(sorted(app.toggleInSelection(once, 'a')), []);
	});

	it('picks that left the screen are dropped, and an unchanged set is the same object', () => {
		const current = new Set(['a', 'b']);
		assert.equal(app.pruneToVisible(current, ['a', 'b', 'c']), current);
		assert.deepEqual(sorted(app.pruneToVisible(current, ['a'])), ['a']);
	});

	it("Back landing on select mode's history entry is a dismiss layer, not a view change", () => {
		assert.equal(app.isMobileDismissLayerHistoryState({ __noteSelection: true }), true);
	});
});

function makeDeps(overrides = {}) {
	const log = [];
	const deps = {
		lookupShares: async () => ({ collaboratorIds: [] }),
		sharedPlacementFor: () => null,
		trashOne: async (id) => { log.push(['trash', id]); },
		leaveSharedOne: (id, roomId) => { log.push(['leave', id, roomId]); },
		revokeCollaborator: async (id) => { log.push(['revoke', id]); },
		setArchivedOne: async (id, archived) => { log.push([archived ? 'archive' : 'unarchive', id]); },
		restoreOne: async (id) => { log.push(['restore', id]); },
		deleteForeverOne: async (id) => { log.push(['delete', id]); },
		confirm: (message) => { log.push(['confirm', message]); return true; },
		showMessage: (message) => { log.push(['message', message]); },
		t: (key) => `${key}:{count}`,
		...overrides,
	};
	return { deps, log };
}

describe('batch trash', () => {
	it('plain notes go straight to the trash: no question, one message', async () => {
		const { deps, log } = makeDeps();
		const moved = await app.trashNotes(['a', 'b'], deps);
		assert.equal(moved, 2);
		assert.equal(log.filter(([kind]) => kind === 'confirm').length, 0);
		assert.deepEqual(log.filter(([kind]) => kind === 'trash').map(([, id]) => id), ['a', 'b']);
		assert.deepEqual(log.filter(([kind]) => kind === 'message'), [['message', 'selection.trashed:2']]);
	});

	it('"Move all to trash" asks once, with the count', async () => {
		const { deps, log } = makeDeps();
		await app.trashNotes(['a', 'b', 'c'], deps, { confirmAll: true });
		const confirms = log.filter(([kind]) => kind === 'confirm');
		assert.equal(confirms.length, 1);
		assert.match(confirms[0][1], /selection\.trashAllConfirm:3/);
	});

	it('saying no touches nothing', async () => {
		const { deps, log } = makeDeps({ confirm: () => false });
		const moved = await app.trashNotes(['a'], deps, { confirmAll: true });
		assert.equal(moved, 0);
		assert.equal(log.length, 0);
	});

	it('shared notes: one question for the batch, and every share ends BEFORE its note is trashed', async () => {
		const { deps, log } = makeDeps({
			lookupShares: async (id) => ({ collaboratorIds: id === 'shared' ? ['c1', 'c2'] : [] }),
		});
		await app.trashNotes(['plain', 'shared'], deps);
		assert.equal(log.filter(([kind]) => kind === 'confirm').length, 1);
		const order = log.filter(([kind]) => kind === 'revoke' || kind === 'trash').map(([kind, id]) => `${kind}:${id}`);
		assert.ok(order.indexOf('revoke:c2') < order.indexOf('trash:shared'), order.join(' '));
	});

	it('a note whose share could not be ended stays put, and we say so', async () => {
		const { deps, log } = makeDeps({
			lookupShares: async (id) => ({ collaboratorIds: id === 'shared' ? ['c1'] : [] }),
			revokeCollaborator: async () => { throw new Error('offline'); },
		});
		await app.trashNotes(['plain', 'shared'], deps);
		assert.deepEqual(log.filter(([kind]) => kind === 'trash').map(([, id]) => id), ['plain']);
		assert.deepEqual(log.filter(([kind]) => kind === 'message'), [['message', 'selection.someNotTrashed:1']]);
	});

	it('a note shared WITH you is left, not trashed: the trashed flag on it is the owner\'s', async () => {
		const { deps, log } = makeDeps({
			sharedPlacementFor: (id) => (id === 'alias' ? { roomId: 'ws:n1' } : null),
		});
		await app.trashNotes(['alias', 'mine'], deps);
		assert.deepEqual(log.filter(([kind]) => kind === 'leave'), [['leave', 'alias', 'ws:n1']]);
		assert.deepEqual(log.filter(([kind]) => kind === 'trash').map(([, id]) => id), ['mine']);
		assert.equal(log.filter(([kind]) => kind === 'confirm').length, 1);
	});

	it('a share lookup that fails does not block the trash (the gate fails open)', async () => {
		const { deps, log } = makeDeps({ lookupShares: async () => { throw new Error('nope'); } });
		await app.trashNotes(['a'], deps);
		assert.deepEqual(log.filter(([kind]) => kind === 'trash').map(([, id]) => id), ['a']);
	});
});

describe('the other batch actions', () => {
	it('archive skips notes shared with you (not yours to archive)', async () => {
		const { deps, log } = makeDeps();
		const count = await app.setNotesArchived(['a', 'shared-placement:x'], true, deps);
		assert.equal(count, 1);
		assert.deepEqual(log.filter(([kind]) => kind === 'archive').map(([, id]) => id), ['a']);
	});

	it('restore runs each note through the one-note path', async () => {
		const { deps, log } = makeDeps();
		await app.restoreNotes(['a', 'b'], deps);
		assert.deepEqual(log.filter(([kind]) => kind === 'restore').map(([, id]) => id), ['a', 'b']);
	});

	it('delete forever always asks, and does nothing on no', async () => {
		const { deps, log } = makeDeps({ confirm: () => false });
		assert.equal(await app.deleteNotesForever(['a'], deps), 0);
		assert.equal(log.filter(([kind]) => kind === 'delete').length, 0);
	});

	it('works through a big pile in slices and reports progress to the end', async () => {
		const ids = Array.from({ length: 30 }, (_, index) => `n${index}`);
		const progress = [];
		const seen = [];
		const { failed } = await app.runInBatches(ids, async (id) => { seen.push(id); }, (value) => progress.push(value), 12);
		assert.equal(failed.length, 0);
		assert.equal(seen.length, 30);
		assert.deepEqual(progress, [{ done: 12, total: 30 }, { done: 24, total: 30 }, { done: 30, total: 30 }, null]);
	});

	it('one note failing does not stop the rest', async () => {
		const { failed } = await app.runInBatches(['a', 'b', 'c'], async (id) => {
			if (id === 'b') throw new Error('broken');
		});
		assert.deepEqual(failed, ['b']);
	});
});
