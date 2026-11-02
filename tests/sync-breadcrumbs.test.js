'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Tests for src/core/syncBreadcrumbs.ts — the always-on forensic trail for the
// sync layer.
//
// Why this is tested rather than trusted: it exists to explain a fault nobody
// can reproduce on demand. A phone on a terrible connection kept local checklist
// edits, never sent them, showed "connecting" for hours and only recovered on a
// force-close. Every existing instrument had rolled over or was switched off by
// the time anyone looked. So this module gets exactly one chance per incident,
// and the two things it must not get wrong are:
//
//   1. the ring must roll WITHOUT losing the verdict — after a long session the
//      disable that stranded everything is long gone from the tail, and
//      lastDisable/lastEnable plus the never-rolling counters are the only
//      things left that can answer "was sync ever switched back on".
//   2. it must never throw. It runs inside DocumentManager's switch and inside
//      the marker writes; a diagnostic that breaks sync would be worse than no
//      diagnostic at all.
//
// The verdict line is tested directly because that is what a human reads first,
// and getting it backwards would actively mislead the next investigation.
//
// Run individually:  node --test tests/sync-breadcrumbs.test.js
// Run with suite:    npm test
// ─────────────────────────────────────────────────────────────────────────────

const store = new Map();
globalThis.localStorage = {
	getItem: (key) => (store.has(key) ? store.get(key) : null),
	setItem: (key, value) => { store.set(key, String(value)); },
	removeItem: (key) => { store.delete(key); },
	clear: () => { store.clear(); },
};

require('ts-node/register/transpile-only');

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
	clearSyncBreadcrumbs,
	formatSyncBreadcrumbs,
	readSyncBreadcrumbs,
	recordSyncBreadcrumb,
} = require('../src/core/syncBreadcrumbs.ts');

const KEY = 'freemannotes.syncBreadcrumbs.v1';

beforeEach(() => { store.clear(); });

describe('recordSyncBreadcrumb', () => {
	it('starts from nothing without throwing or inventing state', () => {
		const state = readSyncBreadcrumbs();
		assert.deepEqual(state.events, []);
		assert.equal(state.lastDisable, null);
		assert.equal(state.lastEnable, null);
		assert.deepEqual(state.counts, {});
	});

	it('records a transition with its details', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'probeSession#11' });
		const state = readSyncBreadcrumbs();
		assert.equal(state.events.length, 1);
		assert.equal(state.events[0].e, 'ws-off');
		assert.equal(state.events[0].d.reason, 'probeSession#11');
		assert.match(state.events[0].t, /^\d{4}-\d{2}-\d{2}T/);
	});

	it('ignores an empty event kind rather than writing a useless row', () => {
		recordSyncBreadcrumb('');
		recordSyncBreadcrumb('   ');
		assert.deepEqual(readSyncBreadcrumbs().events, []);
	});

	it('omits the details object entirely when there is nothing to say', () => {
		recordSyncBreadcrumb('ws-on');
		assert.equal('d' in readSyncBreadcrumbs().events[0], false);
	});

	it('survives garbage in storage instead of throwing', () => {
		store.set(KEY, '{not json at all');
		assert.deepEqual(readSyncBreadcrumbs().events, []);
		recordSyncBreadcrumb('ws-off', { reason: 'x' });
		assert.equal(readSyncBreadcrumbs().events.length, 1);
	});

	it('discards malformed rows but keeps the well-formed ones', () => {
		store.set(KEY, JSON.stringify({
			v: 1,
			events: [{ t: '2026-10-31T00:00:00.000Z', e: 'ws-off' }, { nonsense: true }, null, 7],
			counts: { 'ws-off': 1, bogus: 'not a number' },
		}));
		const state = readSyncBreadcrumbs();
		assert.equal(state.events.length, 1);
		assert.equal(state.counts['ws-off'], 1);
		assert.equal('bogus' in state.counts, false);
	});
});

describe('the ring rolls but the verdict survives', () => {
	it('caps the tail at 80 transitions, keeping the most recent', () => {
		for (let i = 0; i < 120; i += 1) recordSyncBreadcrumb('marker-set', { room: `room-${i}` });
		const state = readSyncBreadcrumbs();
		assert.equal(state.events.length, 80);
		assert.equal(state.events[0].d.room, 'room-40');
		assert.equal(state.events[79].d.room, 'room-119');
	});

	it('keeps lastDisable after the ring has dropped it — THE point of this module', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'restoreCachedAuthSession' });
		for (let i = 0; i < 200; i += 1) recordSyncBreadcrumb('marker-set', { room: `r${i}` });
		const state = readSyncBreadcrumbs();
		assert.equal(state.events.some((crumb) => crumb.e === 'ws-off'), false, 'the tail should have rolled past it');
		assert.equal(state.lastDisable.d.reason, 'restoreCachedAuthSession', 'but the verdict must remain');
	});

	it('counts every kind for the life of the store, without rolling', () => {
		for (let i = 0; i < 200; i += 1) recordSyncBreadcrumb('marker-set', { room: `r${i}` });
		recordSyncBreadcrumb('ws-off', { reason: 'a' });
		recordSyncBreadcrumb('ws-on', { reason: 'b' });
		recordSyncBreadcrumb('ws-off', { reason: 'c' });
		const { counts } = readSyncBreadcrumbs();
		assert.equal(counts['marker-set'], 200);
		assert.equal(counts['ws-off'], 2);
		assert.equal(counts['ws-on'], 1);
	});

	it('tracks the latest disable and enable independently', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'first-off' });
		recordSyncBreadcrumb('ws-on', { reason: 'first-on' });
		recordSyncBreadcrumb('ws-off', { reason: 'second-off' });
		const state = readSyncBreadcrumbs();
		assert.equal(state.lastDisable.d.reason, 'second-off');
		assert.equal(state.lastEnable.d.reason, 'first-on');
	});
});

describe('formatSyncBreadcrumbs verdict', () => {
	it('says sync is OFF when the last disable has no enable after it', () => {
		recordSyncBreadcrumb('ws-on', { reason: 'probeSession#8' });
		recordSyncBreadcrumb('ws-off', { reason: 'probeSession#11' });
		const text = formatSyncBreadcrumbs();
		assert.match(text, /SYNC IS OFF and nothing re-enabled it/);
		assert.match(text, /probeSession#11/);
	});

	it('says sync is off when it was never enabled at all', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'restoreCachedAuthSession' });
		const text = formatSyncBreadcrumbs();
		assert.match(text, /SYNC IS OFF/);
		assert.match(text, /no record of it ever being enabled/);
	});

	it('does NOT cry wolf when an enable followed the disable', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'probeSession#5' });
		recordSyncBreadcrumb('ws-on', { reason: 'probeSession#8' });
		const text = formatSyncBreadcrumbs();
		assert.doesNotMatch(text, /SYNC IS OFF/);
		assert.match(text, /last ENABLED/);
		assert.match(text, /probeSession#8/);
	});

	it('reports honestly when nothing has happened', () => {
		assert.match(formatSyncBreadcrumbs(), /never switched off or on/);
		assert.match(formatSyncBreadcrumbs(), /\(nothing recorded\)/);
	});

	it('includes the totals line and the marker rows a reader needs', () => {
		recordSyncBreadcrumb('marker-set', { room: 'ws1:note1', owing: 1 });
		recordSyncBreadcrumb('marker-cleared', { room: 'ws1:note1', by: 'ws-sync', stillOwing: 0 });
		const text = formatSyncBreadcrumbs();
		assert.match(text, /marker-set=1/);
		assert.match(text, /marker-cleared=1/);
		assert.match(text, /by":"ws-sync"/);
	});
});

describe('clearSyncBreadcrumbs', () => {
	it('empties the store without throwing', () => {
		recordSyncBreadcrumb('ws-off', { reason: 'x' });
		clearSyncBreadcrumbs();
		const state = readSyncBreadcrumbs();
		assert.deepEqual(state.events, []);
		assert.equal(state.lastDisable, null);
		assert.deepEqual(state.counts, {});
	});
});

describe('never throws, whatever storage does', () => {
	it('tolerates storage that refuses to write', () => {
		const original = globalThis.localStorage;
		globalThis.localStorage = {
			getItem: () => null,
			setItem: () => { throw new Error('QuotaExceededError'); },
			removeItem: () => { throw new Error('nope'); },
		};
		try {
			assert.doesNotThrow(() => recordSyncBreadcrumb('ws-off', { reason: 'x' }));
			assert.doesNotThrow(() => clearSyncBreadcrumbs());
			assert.doesNotThrow(() => formatSyncBreadcrumbs());
		} finally {
			globalThis.localStorage = original;
		}
	});

	it('tolerates storage that throws on read', () => {
		const original = globalThis.localStorage;
		globalThis.localStorage = {
			getItem: () => { throw new Error('SecurityError'); },
			setItem: () => {},
			removeItem: () => {},
		};
		try {
			assert.doesNotThrow(() => readSyncBreadcrumbs());
			assert.deepEqual(readSyncBreadcrumbs().events, []);
		} finally {
			globalThis.localStorage = original;
		}
	});
});
