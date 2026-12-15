'use strict';

// Telling you when a collaborator's work lands on a layer you've hidden (hiddenLayerNotices.ts).
// A coworker once drew on Base for ten minutes while it was hidden on the other device, and nobody
// knew why nothing was showing up. These pin down who counts as "a collaborator", which layer the
// work is on, and that it's said once per layer, never for your own work and never for a layer
// that's showing.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const {
	FADED_NOTICE_OPACITY,
	fadedLayerIdsOf,
	hiddenLayerIdsOf,
	hiddenLayerNotices,
	markupEditor,
	remoteMarkupChanges,
} = require('../src/components/NoteDocuments/markup/hiddenLayerNotices.ts');

const DEAN = { id: 'u-dean', name: 'Dean' };
const ME = 'u-me';

const ink = (id, extra = {}) => ({
	id,
	kind: 'ink',
	page: 1,
	color: '#000000',
	width: 2,
	points: [0, 0, 10, 10],
	createdAt: 1,
	updatedAt: 1,
	...extra,
});

const known = new Set(['base', 'lighting', 'power']);

function notices(changes, { hidden = ['base'], faded = [], notified = [], userId = ME, knownIds = known } = {}) {
	return hiddenLayerNotices({
		changes,
		knownLayerIds: knownIds,
		hiddenLayerIds: new Set(hidden),
		fadedLayerIds: new Set(faded),
		userId,
		alreadyNotified: new Set(notified),
	});
}

describe('hidden-layer notices', () => {
	it('names the collaborator drawing on a layer you have hidden', () => {
		const result = notices([{ markup: ink('a', { editedBy: DEAN }), live: true }]);
		assert.deepEqual(result, [{ layerId: 'base', reason: 'hidden', who: 'Dean', live: true }]);
	});

	it('says nothing about a layer that is showing', () => {
		assert.deepEqual(notices([{ markup: ink('a', { layerId: 'lighting', editedBy: DEAN }), live: true }]), []);
	});

	it('says nothing about your own work from another device', () => {
		assert.deepEqual(notices([{ markup: ink('a', { editedBy: { id: ME, name: 'Me' } }), live: true }]), []);
	});

	it('says it once per layer: not again for a layer already told about this visit', () => {
		assert.deepEqual(notices([{ markup: ink('a', { editedBy: DEAN }), live: true }], { notified: ['base'] }), []);
	});

	it('folds a burst of strokes on one layer into one notice, keeping a name and "right now"', () => {
		const result = notices([
			{ markup: ink('a'), live: false },
			{ markup: ink('b', { editedBy: DEAN }), live: false },
			{ markup: ink('c', { editedBy: { id: 'u-sam', name: 'Sam' } }), live: true },
		]);
		assert.deepEqual(result, [{ layerId: 'base', reason: 'hidden', who: 'Dean', live: true }]);
	});

	it('gives one notice per hidden layer', () => {
		const result = notices([
			{ markup: ink('a', { editedBy: DEAN }), live: true },
			{ markup: ink('b', { layerId: 'power', editedBy: DEAN }), live: true },
		], { hidden: ['base', 'power'] });
		assert.deepEqual(result.map((notice) => notice.layerId), ['base', 'power']);
	});

	it('a layer this device has not rendered yet is never "hidden" (new layers come in showing)', () => {
		// The doc knows "plumbing" (it arrived with the stroke), the last render didn't.
		const result = notices([{ markup: ink('a', { layerId: 'plumbing', editedBy: DEAN }), live: true }], {
			hidden: ['base'],
			knownIds: new Set([...known, 'plumbing']),
		});
		assert.deepEqual(result, []);
	});

	it('a layer id the doc does not know reads as base, the way the page draws it', () => {
		const result = notices([{ markup: ink('a', { layerId: 'gone', editedBy: DEAN }), live: true }]);
		assert.deepEqual(result, [{ layerId: 'base', reason: 'hidden', who: 'Dean', live: true }]);
	});

	it('work from an app that does not stamp a name is "someone" (who: null)', () => {
		assert.deepEqual(notices([{ markup: ink('a'), live: true }]), [{ layerId: 'base', reason: 'hidden', who: null, live: true }]);
		assert.deepEqual(notices([{ markup: ink('a', { editedBy: { id: 'u-x', name: '   ' } }), live: true }]), [{ layerId: 'base', reason: 'hidden', who: null, live: true }]);
	});

	it('a mangled stamp never throws and never names anyone', () => {
		assert.equal(markupEditor(ink('a', { editedBy: 'Dean' })), null);
		assert.equal(markupEditor(ink('a', { editedBy: { name: 'Dean' } })), null);
		assert.deepEqual(markupEditor(ink('a', { editedBy: { id: 'u-x', name: 42 } })), { id: 'u-x', name: '' });
		assert.deepEqual(notices([{ markup: ink('a', { editedBy: { id: 'u-x', name: 42 } }), live: true }]), [{ layerId: 'base', reason: 'hidden', who: null, live: true }]);
	});

	it('with no signed-in user, everyone is somebody else', () => {
		assert.equal(notices([{ markup: ink('a', { editedBy: { id: ME, name: 'Me' } }), live: true }], { userId: null }).length, 1);
	});

	it('a layer faded to 30% or less gets a "faded" notice; fainter than that is easy to miss', () => {
		const result = notices([{ markup: ink('a', { layerId: 'lighting', editedBy: DEAN }), live: true }], { faded: ['lighting'] });
		assert.deepEqual(result, [{ layerId: 'lighting', reason: 'faded', who: 'Dean', live: true }]);
	});

	it('hidden wins over faded, and faded shares the once-per-layer rule', () => {
		const both = notices([{ markup: ink('a', { editedBy: DEAN }), live: true }], { hidden: ['base'], faded: ['base'] });
		assert.equal(both[0].reason, 'hidden');
		assert.deepEqual(notices([{ markup: ink('a', { layerId: 'lighting', editedBy: DEAN }), live: true }], { faded: ['lighting'], notified: ['lighting'] }), []);
	});

	it('which layers are faded past the line: 30% counts, 35% does not, hidden ones are left out', () => {
		assert.equal(FADED_NOTICE_OPACITY, 0.3);
		const layers = [{ id: 'base' }, { id: 'lighting' }, { id: 'power' }, { id: 'plumbing' }];
		const visible = new Set(['base', 'lighting', 'power']);
		const opacity = new Map([['base', 1], ['lighting', 30 / 100], ['power', 0.35], ['plumbing', 0.1]]);
		assert.deepEqual([...fadedLayerIdsOf(layers, visible, opacity)], ['lighting']);
		// A layer with no fade recorded is at full strength.
		assert.equal(fadedLayerIdsOf([{ id: 'base' }], new Set(['base']), new Map()).size, 0);
	});

	it('counts what is off the page', () => {
		const layers = [{ id: 'base' }, { id: 'lighting' }, { id: 'power' }];
		assert.deepEqual([...hiddenLayerIdsOf(layers, new Set(['lighting']))].sort(), ['base', 'power']);
		assert.equal(hiddenLayerIdsOf(layers, new Set(['base', 'lighting', 'power'])).size, 0);
	});
});

describe('remote markup changes from a Yjs transaction', () => {
	// Doc A is the collaborator; doc B is this device. Updates cross with a stand-in provider as the
	// origin, the way y-websocket applies them (the store checks for the real class).
	function pair() {
		const a = new Y.Doc();
		const b = new Y.Doc();
		const provider = { synced: true };
		a.on('update', (update) => Y.applyUpdate(b, update, provider));
		const seen = [];
		const items = b.getMap('markups');
		items.observe((event, transaction) => {
			if (transaction.origin !== provider) return;
			seen.push(...remoteMarkupChanges(event, items, provider.synced));
		});
		return { a: a.getMap('markups'), provider, seen };
	}

	it('hands over added and changed markup, with whether it came in live', () => {
		const { a, provider, seen } = pair();
		a.set('a', ink('a', { editedBy: DEAN }));
		provider.synced = false;
		a.set('a', ink('a', { editedBy: DEAN, points: [0, 0, 20, 20] }));
		assert.deepEqual(seen.map((change) => [change.markup.id, change.live]), [['a', true], ['a', false]]);
		assert.deepEqual(seen[1].markup.points, [0, 0, 20, 20]);
	});

	it('leaves out deletions, comments and anything that is not markup', () => {
		const { a, seen } = pair();
		a.set('a', ink('a'));
		seen.length = 0;
		a.delete('a');
		a.set('c', { id: 'c', kind: 'comment', page: 1, color: '#000000', width: 0, x: 1, y: 1, text: 'hi', number: 1, createdAt: 1, updatedAt: 1, author: DEAN });
		a.set('junk', { hello: 'world' });
		assert.deepEqual(seen, []);
	});
});
