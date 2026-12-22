'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// The back-button recorder in the ?syncDiag=1 report. Its whole value is that a line can be read
// at a glance on a phone report, so pin down what each kind of history entry is written as: the
// exit guard, an editor entry, the grid, and everybody else's dismiss-layer entries.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { describeHistoryEntry } from './src/core/historyDiagnostics';
	export { OVERLAY_HISTORY_KEY, EMPTY_OVERLAY_SNAPSHOT } from './src/core/overlayHistory';
`);

function entry(kind, snapshot) {
	return { [app.OVERLAY_HISTORY_KEY]: true, kind, snapshot: { ...app.EMPTY_OVERLAY_SNAPSHOT, ...snapshot } };
}

describe('describeHistoryEntry', () => {
	it('names the exit guard', () => {
		assert.equal(app.describeHistoryEntry(entry('root', {})), '[ROOT grid]');
	});

	it('names an editor entry by the first eight characters of its note id', () => {
		const state = entry('overlay', { selectedNoteId: 'd2641774-0000-4000-8000-000000000000', noteNavHistory: ['d2641774-0000-4000-8000-000000000000'] });
		assert.equal(app.describeHistoryEntry(state), '[app note=d2641774]');
	});

	it('says when an entry is a link chain, a sidebar view or has the drawer open', () => {
		const state = entry('overlay', {
			selectedNoteId: 'bbbbbbbb-1',
			noteNavHistory: ['aaaaaaaa-1', 'bbbbbbbb-1'],
			sidebarView: 'archive',
			isMobileSidebarOpen: true,
		});
		assert.equal(app.describeHistoryEntry(state), '[app note=bbbbbbbb archive chain=2 mobilesidebar]');
	});

	it('lists the keys of anyone else\u2019s entry, and copes with nothing at all', () => {
		assert.equal(app.describeHistoryEntry({ __noteEditorMediaDock: 'token' }), '{__noteEditorMediaDock}');
		assert.equal(app.describeHistoryEntry(null), 'null');
		assert.equal(app.describeHistoryEntry({}), '{}');
	});
});
