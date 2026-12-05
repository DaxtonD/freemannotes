'use strict';

// Tests for markup/markupLayers.ts: which layer a markup is on, how new markup gets stamped, the
// trade starter sets, and the personal hide/fade/solo view. Plain data only, plus one Yjs check that
// a trade set added on two offline devices converges instead of doubling.

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Y = require('yjs');
const {
	BASE_LAYER_ID,
	DEFAULT_LAYER_VIEW,
	LAYER_TRADE_SETS,
	MIN_LAYER_OPACITY,
	clampLayerOpacity,
	isMarkupEditable,
	isMarkupShown,
	layerOf,
	nextLayerColor,
	normalizeLayerView,
	normalizeLayerViewStore,
	orderedLayers,
	planLayerMove,
	planTradeSet,
	putLayerView,
	sameLayers,
	resolveLayerView,
	sortByLayer,
	stampLayer,
	tradeLayerId,
	withLayer,
} = require('../src/components/NoteDocuments/markup/markupLayers.ts');
const { MARKUP_PEN_COLORS } = require('../src/components/NoteDocuments/markup/markupTypes.ts');

const locale = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'locales', `${name}.json`), 'utf8'));
const EN = locale('en');
const ES = locale('es');
const lookup = (messages, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), messages);
const english = (key) => lookup(EN, key) ?? '';

const line = (overrides = {}) => ({ id: 'm1', kind: 'line', page: 1, color: '#e02424', width: 3, createdAt: 1, updatedAt: 1, x1: 0, y1: 0, x2: 10, y2: 10, ...overrides });
const comment = (overrides = {}) => ({ id: 'c1', kind: 'comment', page: 1, color: '#1c64f2', width: 1, createdAt: 1, updatedAt: 1, x: 5, y: 5, number: 1, text: 'hi', status: 'open', ...overrides });
const layer = (id, order, overrides = {}) => ({ id, name: id, order, createdAt: 1, updatedAt: 1, ...overrides });

describe('orderedLayers', () => {
	it('always has the base layer, implied when nothing is stored', () => {
		const layers = orderedLayers([]);
		assert.equal(layers.length, 1);
		assert.equal(layers[0].id, BASE_LAYER_ID);
		assert.equal(layers[0].name, '');
	});

	it('sorts bottom first by order, ties by id, so every device draws them the same way', () => {
		const ids = orderedLayers([layer('b', 2), layer('a', 2), layer('c', 1)]).map((entry) => entry.id);
		assert.deepEqual(ids, [BASE_LAYER_ID, 'c', 'a', 'b']);
	});

	it('uses a stored base layer over the implied one, so a renamed base keeps its name', () => {
		const layers = orderedLayers([layer(BASE_LAYER_ID, 5, { name: 'Existing' }), layer('x', 1)]);
		assert.deepEqual(layers.map((entry) => entry.id), ['x', BASE_LAYER_ID]);
		assert.equal(layers[1].name, 'Existing');
	});

	it('skips malformed entries instead of drawing them', () => {
		const ids = orderedLayers([null, { id: 'x' }, { id: '', name: 'n', order: 1 }, layer('ok', 1), { id: 'nan', name: 'n', order: Number.NaN }]).map((entry) => entry.id);
		assert.deepEqual(ids, [BASE_LAYER_ID, 'ok']);
	});
});

describe('layerOf', () => {
	const known = new Set([BASE_LAYER_ID, 'power']);
	it('reads no layer as base (everything drawn before layers, or by an older app)', () => {
		assert.equal(layerOf(line(), known), BASE_LAYER_ID);
	});
	it('reads a known layer as itself', () => {
		assert.equal(layerOf(line({ layerId: 'power' }), known), 'power');
	});
	it('reads a deleted or unknown layer as base, so the markup stays visible', () => {
		assert.equal(layerOf(line({ layerId: 'gone' }), known), BASE_LAYER_ID);
	});
	it('reads a malformed layer id as base rather than failing', () => {
		assert.equal(layerOf(line({ layerId: 42 }), known), BASE_LAYER_ID);
	});
});

describe('sortByLayer', () => {
	it('draws the bottom layer first and keeps each layer in its own order', () => {
		const layers = orderedLayers([layer('top', 5), layer('mid', 3)]);
		const items = [
			line({ id: 'a', layerId: 'top' }),
			line({ id: 'b' }),
			line({ id: 'c', layerId: 'mid' }),
			line({ id: 'd', layerId: 'top' }),
			line({ id: 'e', layerId: 'gone' }),
		];
		assert.deepEqual(sortByLayer(items, layers).map((item) => item.id), ['b', 'e', 'c', 'a', 'd']);
	});
	it('leaves the order alone when there are no layers', () => {
		const items = [line({ id: 'z' }), line({ id: 'a' })];
		assert.deepEqual(sortByLayer(items, orderedLayers([])).map((item) => item.id), ['z', 'a']);
	});
});

describe('withLayer', () => {
	it('moving onto base removes the field, so older apps read it the same', () => {
		const moved = withLayer(line({ layerId: 'power' }), BASE_LAYER_ID);
		assert.equal('layerId' in moved, false);
	});
	it('sets the layer otherwise', () => {
		assert.equal(withLayer(line(), 'power').layerId, 'power');
	});
	it('hands back the same object when nothing changes', () => {
		const markup = line({ layerId: 'power' });
		assert.equal(withLayer(markup, 'power'), markup);
		const plain = line();
		assert.equal(withLayer(plain, BASE_LAYER_ID), plain);
	});
});

describe('stampLayer', () => {
	it('puts a new markup on the layer being drawn on', () => {
		assert.equal(stampLayer(line(), undefined, 'power').layerId, 'power');
	});
	it('leaves a new markup on base without the field', () => {
		assert.equal('layerId' in stampLayer(line(), undefined, BASE_LAYER_ID), false);
	});
	it('keeps an edited markup on its own layer even when the edited copy lost the field', () => {
		const existing = line({ layerId: 'lighting' });
		assert.equal(stampLayer(line({ x2: 99 }), existing, 'power').layerId, 'lighting');
	});
	it('keeps an edited base markup on base, whatever layer is active', () => {
		assert.equal('layerId' in stampLayer(line({ x2: 99 }), line(), 'power'), false);
	});
	it('respects a layer the markup already names (move to layer, paste)', () => {
		assert.equal(stampLayer(line({ layerId: 'data' }), line({ layerId: 'lighting' }), 'power').layerId, 'data');
	});
	it('never puts a comment on a layer', () => {
		assert.equal('layerId' in stampLayer(comment(), undefined, 'power'), false);
	});
});

describe('trade starter sets', () => {
	it('cover every trade the symbol library has (except General and Flowchart)', () => {
		assert.deepEqual(LAYER_TRADE_SETS.map((set) => set.trade), ['electrical', 'plumbing', 'hvac', 'network', 'fire']);
	});

	it('use only pen colours, so switching to a layer can always set the pen to its colour', () => {
		for (const set of LAYER_TRADE_SETS) {
			for (const preset of set.layers) assert.ok(MARKUP_PEN_COLORS.includes(preset.color), `${set.trade}.${preset.key}`);
		}
	});

	it('have unique keys within each set and unique names across all of them', () => {
		const nameKeys = new Set();
		for (const set of LAYER_TRADE_SETS) {
			assert.equal(new Set(set.layers.map((preset) => preset.key)).size, set.layers.length, set.trade);
			for (const preset of set.layers) {
				assert.ok(!nameKeys.has(preset.nameKey), preset.nameKey);
				nameKeys.add(preset.nameKey);
			}
		}
	});

	it('have every name and trade label translated in English and Spanish', () => {
		for (const set of LAYER_TRADE_SETS) {
			for (const key of [set.labelKey, ...set.layers.map((preset) => preset.nameKey)]) {
				assert.equal(typeof lookup(EN, key), 'string', `en ${key}`);
				assert.equal(typeof lookup(ES, key), 'string', `es ${key}`);
			}
		}
	});

	it('adds the whole set on top, first preset topmost, with fixed ids', () => {
		const existing = orderedLayers([]);
		const added = planTradeSet('electrical', existing, english, 100);
		assert.deepEqual(added.map((entry) => entry.id), ['lighting', 'power', 'emergency', 'controls', 'data'].map((key) => tradeLayerId('electrical', key)));
		const orders = added.map((entry) => entry.order);
		assert.deepEqual(orders, [...orders].sort((a, b) => b - a), 'first preset has the highest order');
		assert.ok(Math.min(...orders) > existing[0].order, 'all of them above base');
		assert.ok(added.every((entry) => entry.createdAt === 100 && entry.updatedAt === 100 && entry.color));
	});

	it('only adds what is missing when a set is added twice', () => {
		const once = orderedLayers(planTradeSet('fire', orderedLayers([]), english, 1));
		assert.deepEqual(planTradeSet('fire', once, english, 2), []);
		const missingOne = once.filter((entry) => entry.id !== tradeLayerId('fire', 'sprinkler'));
		assert.deepEqual(planTradeSet('fire', missingOne, english, 3).map((entry) => entry.id), [tradeLayerId('fire', 'sprinkler')]);
	});

	it('skips a name that is already there, so Electrical then IT & AV gives one Data', () => {
		const electrical = orderedLayers(planTradeSet('electrical', orderedLayers([]), english, 1));
		const network = planTradeSet('network', electrical, english, 2);
		assert.equal(network.some((entry) => entry.name === english('documents.markupLayerNetworkData')), false);
		assert.equal(network.length, 4);
	});

	it('matches names ignoring case and spaces at the ends', () => {
		const existing = orderedLayers([layer('mine', 1, { name: '  lighting ' })]);
		assert.equal(planTradeSet('electrical', existing, english, 1).some((entry) => entry.id === tradeLayerId('electrical', 'lighting')), false);
	});

	it('skips a preset whose name has no translation rather than adding a blank layer', () => {
		const added = planTradeSet('hvac', orderedLayers([]), (key) => (key.endsWith('Supply') ? '' : english(key)), 1);
		assert.equal(added.length, 4);
	});

	it('returns nothing for a trade it does not know', () => {
		assert.deepEqual(planTradeSet('carpentry', orderedLayers([]), english, 1), []);
	});

	it('converges when two offline devices add the same set (same ids, not two of each)', () => {
		const left = new Y.Doc();
		const right = new Y.Doc();
		for (const [doc, at] of [[left, 1], [right, 2]]) {
			const map = doc.getMap('layers');
			for (const entry of planTradeSet('plumbing', orderedLayers(map.values()), english, at)) map.set(entry.id, entry);
		}
		Y.applyUpdate(left, Y.encodeStateAsUpdate(right));
		Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
		assert.equal(left.getMap('layers').size, 5);
		assert.deepEqual(Array.from(left.getMap('layers').keys()).sort(), Array.from(right.getMap('layers').keys()).sort());
	});
});

describe('sameLayers', () => {
	const a = [layer(BASE_LAYER_ID, 0), layer('p', 1, { color: '#e02424' })];
	it('is true for equal layers in a different array', () => {
		assert.equal(sameLayers(a, a.map((entry) => ({ ...entry, updatedAt: 99 }))), true);
	});
	it('is false when a name, colour, order or the count changes', () => {
		assert.equal(sameLayers(a, [a[0], { ...a[1], name: 'x' }]), false);
		assert.equal(sameLayers(a, [a[0], { ...a[1], color: '#000' }]), false);
		assert.equal(sameLayers(a, [a[0], { ...a[1], order: 7 }]), false);
		assert.equal(sameLayers(a, [a[0]]), false);
	});
});

describe('planLayerMove', () => {
	const layers = orderedLayers([layer('a', 1), layer('b', 2), layer('c', 3)]);
	const apply = (changed) => orderedLayers([...layers.filter((entry) => !changed.some((c) => c.id === entry.id)), ...changed]).map((entry) => entry.id);

	it('swaps a layer with the one above it', () => {
		const changed = planLayerMove(layers, 'a', 'up', 5);
		assert.deepEqual(apply(changed), [BASE_LAYER_ID, 'b', 'a', 'c']);
		assert.ok(changed.every((entry) => entry.updatedAt === 5));
	});

	it('swaps a layer with the one below it, including base', () => {
		assert.deepEqual(apply(planLayerMove(layers, 'a', 'down', 5)), ['a', BASE_LAYER_ID, 'b', 'c']);
	});

	it('does nothing at either end or for an unknown layer', () => {
		assert.deepEqual(planLayerMove(layers, 'c', 'up', 5), []);
		assert.deepEqual(planLayerMove(layers, BASE_LAYER_ID, 'down', 5), []);
		assert.deepEqual(planLayerMove(layers, 'nope', 'up', 5), []);
	});

	it('only saves the layers whose order actually changed', () => {
		assert.deepEqual(planLayerMove(layers, 'b', 'up', 5).map((entry) => entry.id).sort(), ['b', 'c']);
	});

	it('untangles tied orders while it is at it', () => {
		const tied = orderedLayers([layer('a', 1), layer('b', 1), layer('c', 1)]);
		const ids = (() => {
			const changed = planLayerMove(tied, 'c', 'down', 5);
			return orderedLayers([...tied.filter((entry) => !changed.some((c) => c.id === entry.id)), ...changed]).map((entry) => entry.id);
		})();
		assert.deepEqual(ids, [BASE_LAYER_ID, 'a', 'c', 'b']);
	});
});

describe('deleting a layer in the markup doc', () => {
	// Mirrors markupStore's deleteLayer transaction: the layer and its markup go in ONE transaction,
	// so one Undo has to bring both back. If someone splits it, this is what breaks.
	it('takes its markup with it, and one undo brings both back', () => {
		const doc = new Y.Doc();
		const items = doc.getMap('markups');
		const layers = doc.getMap('layers');
		const LOCAL = Symbol('local');
		const undo = new Y.UndoManager([items, layers], { trackedOrigins: new Set([LOCAL]), captureTimeout: 0 });
		doc.transact(() => {
			layers.set('power', layer('power', 1));
			items.set('m1', line({ id: 'm1', layerId: 'power' }));
			items.set('m2', line({ id: 'm2' }));
			items.set('c1', comment());
		}, LOCAL);
		undo.clear();

		const known = new Set(orderedLayers(layers.values()).map((entry) => entry.id));
		doc.transact(() => {
			for (const [id, item] of Array.from(items.entries())) {
				if (item.kind !== 'comment' && layerOf(item, known) === 'power') items.delete(id);
			}
			layers.delete('power');
		}, LOCAL);
		assert.deepEqual(Array.from(items.keys()).sort(), ['c1', 'm2']);
		assert.equal(layers.has('power'), false);

		undo.undo();
		assert.deepEqual(Array.from(items.keys()).sort(), ['c1', 'm1', 'm2']);
		assert.equal(layers.has('power'), true);
		assert.equal(undo.canUndo(), false, 'it was a single undo step');
	});
});

describe('nextLayerColor', () => {
	it('picks the first pen colour nobody uses', () => {
		const layers = [layer('a', 1, { color: MARKUP_PEN_COLORS[0] }), layer('b', 2, { color: MARKUP_PEN_COLORS[1] })];
		assert.equal(nextLayerColor(layers), MARKUP_PEN_COLORS[2]);
	});
	it('goes round again once every colour is taken', () => {
		const layers = MARKUP_PEN_COLORS.map((color, index) => layer(`l${index}`, index, { color }));
		assert.ok(MARKUP_PEN_COLORS.includes(nextLayerColor(layers)));
	});
});

describe('personal layer view', () => {
	const layers = orderedLayers([layer('lighting', 1), layer('power', 2), layer('data', 3)]);

	it('reads garbage as the default view', () => {
		assert.deepEqual(normalizeLayerView(null), DEFAULT_LAYER_VIEW);
		assert.deepEqual(normalizeLayerView('x'), DEFAULT_LAYER_VIEW);
		assert.deepEqual(normalizeLayerView({ active: 5, hidden: 'no', opacity: 3, solo: {} }), DEFAULT_LAYER_VIEW);
	});

	it('clamps fades into range, drops "fully shown", and dedupes hidden', () => {
		const view = normalizeLayerView({ active: 'power', hidden: ['data', 'data', 7], opacity: { a: 0, b: 0.5, c: 1, d: 'x', e: 4 }, solo: null });
		assert.deepEqual(view.hidden, ['data']);
		assert.deepEqual(view.opacity, { a: MIN_LAYER_OPACITY, b: 0.5 });
		assert.equal(clampLayerOpacity(undefined), 1);
	});

	it('shows everything when nothing is hidden', () => {
		const resolved = resolveLayerView(DEFAULT_LAYER_VIEW, layers);
		assert.equal(resolved.visible.size, layers.length);
		assert.equal(resolved.hiddenCount, 0);
		assert.equal(resolved.active, BASE_LAYER_ID);
	});

	it('hides what is hidden, but never the layer being drawn on', () => {
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, active: 'power', hidden: ['power', 'data'] }, layers);
		assert.ok(resolved.visible.has('power'));
		assert.ok(!resolved.visible.has('data'));
		assert.equal(resolved.hiddenCount, 1);
	});

	it('lets someone who can only look hide any layer, the "active" one included', () => {
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, active: 'power', hidden: ['power', BASE_LAYER_ID] }, layers, { canDraw: false });
		assert.ok(!resolved.visible.has('power'));
		assert.ok(!resolved.visible.has(BASE_LAYER_ID));
		assert.equal(resolved.hiddenCount, 2);
	});

	it('solo shows one layer and makes it the one being drawn on', () => {
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, active: 'power', solo: 'lighting' }, layers);
		assert.equal(resolved.active, 'lighting');
		assert.deepEqual(Array.from(resolved.visible), ['lighting']);
		assert.equal(resolved.hiddenCount, layers.length - 1);
	});

	it('falls back to base when the active or solo layer has been deleted', () => {
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, active: 'gone', solo: 'gone-too' }, layers);
		assert.equal(resolved.active, BASE_LAYER_ID);
		assert.equal(resolved.solo, null);
		assert.equal(resolved.visible.size, layers.length);
	});

	it('gives every layer an opacity, 1 unless faded', () => {
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, opacity: { lighting: 0.3 } }, layers);
		assert.equal(resolved.opacity.get('lighting'), 0.3);
		assert.equal(resolved.opacity.get('power'), 1);
	});

	it('always shows comments and lets the pointer reach them, whatever layer is active', () => {
		const known = new Set(layers.map((entry) => entry.id));
		const resolved = resolveLayerView({ ...DEFAULT_LAYER_VIEW, active: 'power', solo: 'power' }, layers);
		assert.equal(isMarkupShown(comment(), known, resolved), true);
		assert.equal(isMarkupEditable(comment(), known, resolved), true);
		assert.equal(isMarkupShown(line({ layerId: 'data' }), known, resolved), false);
		assert.equal(isMarkupEditable(line({ layerId: 'data' }), known, resolved), false);
		assert.equal(isMarkupEditable(line({ layerId: 'power' }), known, resolved), true);
	});
});

describe('saved layer views', () => {
	it('drops malformed entries when reading the store back', () => {
		const store = normalizeLayerViewStore({ v1: { active: 'x', touchedAt: 5 }, v2: 'junk', '': { active: 'y' } });
		assert.deepEqual(Object.keys(store), ['v1']);
		assert.equal(store.v1.active, 'x');
		assert.equal(store.v1.touchedAt, 5);
		assert.deepEqual(normalizeLayerViewStore([1, 2]), {});
	});

	it('keeps only the most recently used prints once over the cap', () => {
		let store = {};
		for (let index = 0; index < 5; index += 1) store = putLayerView(store, `v${index}`, DEFAULT_LAYER_VIEW, index, 3);
		assert.deepEqual(Object.keys(store).sort(), ['v2', 'v3', 'v4']);
		store = putLayerView(store, 'v2', DEFAULT_LAYER_VIEW, 10, 3);
		store = putLayerView(store, 'v5', DEFAULT_LAYER_VIEW, 11, 3);
		assert.deepEqual(Object.keys(store).sort(), ['v2', 'v4', 'v5']);
	});
});
