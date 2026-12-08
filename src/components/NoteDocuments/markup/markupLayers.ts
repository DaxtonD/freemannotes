// Markup layers: one per system on a print (lighting, power, data, supply air...), so a busy sheet
// can be planned one trade at a time with the others faded back for reference.
//
// Two halves, and the split matters:
// - SHARED (in the version's markup doc, synced): which layers exist, their names, colours and
//   order, and which layer each markup is on (`Markup.layerId`).
// - PERSONAL (this device, never synced): which layer you're drawing on, what you've hidden, how
//   faded each one is, and solo. Fading lighting so you can plan power must not fade it on
//   somebody else's screen.
//
// Everything here is plain data in, plain data out, so tests/markup-layers.test.js can pin it down.

import { MARKUP_PEN_COLORS, type Markup } from './markupTypes';

/**
 * Where every markup without a layer lives: everything drawn before layers existed, and anything an
 * older version of the app draws (it doesn't know the field exists). It always exists, can be
 * renamed, recoloured and moved, and can never be deleted. Stored in the layers map only once it has
 * been changed; until then it's implied.
 */
export const BASE_LAYER_ID = 'base';

/** Faintest a layer can be turned down to. Gone completely is what the eye button is for. */
export const MIN_LAYER_OPACITY = 0.1;

/** Long enough for "Emergency Lighting — Level 2", short enough to fit a row on a phone. */
export const MAX_LAYER_NAME_LENGTH = 60;

export type MarkupLayerDef = {
	id: string;
	/** As typed. Empty only for the base layer, which then shows its translated default name. */
	name: string;
	/** A `#rrggbb`: one of MARKUP_PEN_COLORS or a custom one. Making the layer active switches the pen to it. */
	color?: string;
	/** Drawing order: higher is drawn on top. Ties are broken by id so every device agrees. */
	order: number;
	createdAt: number;
	updatedAt: number;
};

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isMarkupLayerDef(value: unknown): value is MarkupLayerDef {
	if (!value || typeof value !== 'object') return false;
	const layer = value as Partial<MarkupLayerDef>;
	return typeof layer.id === 'string'
		&& layer.id.length > 0
		&& typeof layer.name === 'string'
		&& (layer.color === undefined || typeof layer.color === 'string')
		&& isNumber(layer.order);
}

const IMPLIED_BASE: MarkupLayerDef = Object.freeze({ id: BASE_LAYER_ID, name: '', order: 0, createdAt: 0, updatedAt: 0 });

/** What a layer is called on screen: its own name, or the base layer's translated default. */
export function layerDisplayName(layer: Pick<MarkupLayerDef, 'id' | 'name'>, translate: (key: string) => string): string {
	const name = layer.name.trim();
	if (name) return name;
	return layer.id === BASE_LAYER_ID ? translate('documents.markupLayerBase') : layer.id;
}

/**
 * Every layer, bottom first (the order they're drawn in). The base layer is always there, stored or
 * implied. Entries that fail the check are skipped rather than trusted, same as markup itself.
 */
export function orderedLayers(stored: Iterable<unknown>): MarkupLayerDef[] {
	const byId = new Map<string, MarkupLayerDef>();
	for (const value of stored) {
		if (isMarkupLayerDef(value)) byId.set(value.id, value);
	}
	if (!byId.has(BASE_LAYER_ID)) byId.set(BASE_LAYER_ID, IMPLIED_BASE);
	return Array.from(byId.values()).sort((left, right) => left.order - right.order || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/**
 * The layer a markup is on. No layer, or a layer that no longer exists, means base: someone can
 * delete a layer on one device while someone else is still drawing on it offline, and those markups
 * must land somewhere visible rather than vanish.
 */
export function layerOf(markup: Pick<Markup, 'layerId'>, knownLayerIds: ReadonlySet<string>): string {
	const id = markup.layerId;
	return typeof id === 'string' && knownLayerIds.has(id) ? id : BASE_LAYER_ID;
}

/**
 * Markup in the order it's drawn: bottom layer first, each layer in its own order. The exported PDF
 * draws in list order, so this is what keeps a top layer on top there too.
 */
export function sortByLayer<T extends Markup>(items: readonly T[], layers: readonly MarkupLayerDef[]): T[] {
	if (layers.length <= 1) return items.slice();
	const known = new Set(layers.map((layer) => layer.id));
	const rank = new Map(layers.map((layer, index) => [layer.id, index]));
	return items
		.map((item, index) => ({ item, index, rank: rank.get(layerOf(item, known)) ?? 0 }))
		.sort((left, right) => left.rank - right.rank || left.index - right.index)
		.map((entry) => entry.item);
}

/** The markup moved onto a layer. Base is "no field", so older versions of the app read it the same. */
export function withLayer<T extends Markup>(markup: T, layerId: string): T {
	if (layerId === BASE_LAYER_ID) {
		if (markup.layerId === undefined) return markup;
		const copy = { ...markup };
		delete copy.layerId;
		return copy;
	}
	return markup.layerId === layerId ? markup : { ...markup, layerId };
}

/**
 * Decides the layer of a markup about to be saved.
 * - Comments are conversation, not drawing: never on a layer, always shown.
 * - A markup that already names its layer keeps it (moving to a layer, pasting).
 * - An edit to an existing markup keeps the layer it's on, even if the edited copy was built
 *   without the field.
 * - Anything new goes on the layer being drawn on.
 */
export function stampLayer<T extends Markup>(markup: T, existing: Markup | undefined, activeLayerId: string): T {
	if (markup.kind === 'comment') return markup;
	if (markup.layerId !== undefined) return markup;
	if (existing) return existing.layerId !== undefined ? { ...markup, layerId: existing.layerId } : markup;
	return withLayer(markup, activeLayerId);
}

/** Next free colour for a new layer: the first pen colour nobody uses yet, then round again. */
export function nextLayerColor(layers: readonly MarkupLayerDef[]): string {
	const used = new Set(layers.map((layer) => layer.color));
	return MARKUP_PEN_COLORS.find((color) => !used.has(color)) ?? MARKUP_PEN_COLORS[layers.length % MARKUP_PEN_COLORS.length];
}

/** An order that puts a new layer on top of everything there is. */
export function topOrder(layers: readonly MarkupLayerDef[]): number {
	return layers.reduce((highest, layer) => Math.max(highest, layer.order), 0) + 1;
}

/** Same layers, same names, colours and order? (Then the old array can be kept, see markupStore.) */
export function sameLayers(left: readonly MarkupLayerDef[], right: readonly MarkupLayerDef[]): boolean {
	if (left === right) return true;
	if (left.length !== right.length) return false;
	return left.every((layer, index) => {
		const other = right[index];
		return layer.id === other.id && layer.name === other.name && layer.color === other.color && layer.order === other.order;
	});
}

/**
 * Moving a layer one step up (drawn above its neighbour) or down. Orders are renumbered 0, 1, 2...
 * bottom first and only the layers whose number actually changes are returned to be saved, so a
 * move touches two layers in the usual case. Empty when it's already at that end.
 */
export function planLayerMove(layers: readonly MarkupLayerDef[], layerId: string, direction: 'up' | 'down', now: number): MarkupLayerDef[] {
	const index = layers.findIndex((layer) => layer.id === layerId);
	const target = direction === 'up' ? index + 1 : index - 1;
	if (index < 0 || target < 0 || target >= layers.length) return [];
	const next = layers.slice();
	[next[index], next[target]] = [next[target], next[index]];
	const changed: MarkupLayerDef[] = [];
	next.forEach((layer, order) => {
		if (layer.order !== order) changed.push({ ...layer, order, updatedAt: now });
	});
	return changed;
}

const foldName = (name: string): string => name.trim().toLocaleLowerCase();

// ── Trade starter sets ───────────────────────────────────────────────────────

/** The trades the symbol library already has (SymbolCategory), minus General and Flowchart. */
export type LayerTrade = 'electrical' | 'plumbing' | 'hvac' | 'network' | 'fire';

const [RED, BLUE, GREEN, ORANGE, PURPLE] = MARKUP_PEN_COLORS;

export type TradeLayerPreset = { key: string; nameKey: string; color: string };

/**
 * One tap sets a print up for a trade. Listed top first, which is how they land in the panel.
 * Everything here is a starting point: every name and colour can be changed afterwards.
 */
export const LAYER_TRADE_SETS: ReadonlyArray<{ trade: LayerTrade; labelKey: string; layers: readonly TradeLayerPreset[] }> = [
	{
		trade: 'electrical',
		labelKey: 'documents.symbolCategoryElectrical',
		layers: [
			{ key: 'lighting', nameKey: 'documents.markupLayerElectricalLighting', color: ORANGE },
			{ key: 'power', nameKey: 'documents.markupLayerElectricalPower', color: RED },
			{ key: 'emergency', nameKey: 'documents.markupLayerElectricalEmergency', color: GREEN },
			{ key: 'controls', nameKey: 'documents.markupLayerElectricalControls', color: PURPLE },
			{ key: 'data', nameKey: 'documents.markupLayerElectricalData', color: BLUE },
		],
	},
	{
		trade: 'plumbing',
		labelKey: 'documents.symbolCategoryPlumbing',
		layers: [
			{ key: 'coldWater', nameKey: 'documents.markupLayerPlumbingColdWater', color: BLUE },
			{ key: 'hotWater', nameKey: 'documents.markupLayerPlumbingHotWater', color: RED },
			{ key: 'sanitary', nameKey: 'documents.markupLayerPlumbingSanitary', color: GREEN },
			{ key: 'storm', nameKey: 'documents.markupLayerPlumbingStorm', color: PURPLE },
			{ key: 'gas', nameKey: 'documents.markupLayerPlumbingGas', color: ORANGE },
		],
	},
	{
		trade: 'hvac',
		labelKey: 'documents.symbolCategoryHvac',
		layers: [
			{ key: 'supply', nameKey: 'documents.markupLayerHvacSupply', color: BLUE },
			{ key: 'return', nameKey: 'documents.markupLayerHvacReturn', color: GREEN },
			{ key: 'exhaust', nameKey: 'documents.markupLayerHvacExhaust', color: ORANGE },
			{ key: 'hydronic', nameKey: 'documents.markupLayerHvacHydronic', color: RED },
			{ key: 'controls', nameKey: 'documents.markupLayerHvacControls', color: PURPLE },
		],
	},
	{
		trade: 'network',
		labelKey: 'documents.symbolCategoryNetwork',
		layers: [
			{ key: 'data', nameKey: 'documents.markupLayerNetworkData', color: BLUE },
			{ key: 'wireless', nameKey: 'documents.markupLayerNetworkWireless', color: GREEN },
			{ key: 'cameras', nameKey: 'documents.markupLayerNetworkCameras', color: RED },
			{ key: 'access', nameKey: 'documents.markupLayerNetworkAccess', color: PURPLE },
			{ key: 'av', nameKey: 'documents.markupLayerNetworkAv', color: ORANGE },
		],
	},
	{
		trade: 'fire',
		labelKey: 'documents.symbolCategoryFire',
		layers: [
			{ key: 'alarm', nameKey: 'documents.markupLayerFireAlarm', color: RED },
			{ key: 'sprinkler', nameKey: 'documents.markupLayerFireSprinkler', color: BLUE },
			{ key: 'exit', nameKey: 'documents.markupLayerFireExit', color: GREEN },
			{ key: 'extinguishers', nameKey: 'documents.markupLayerFireExtinguishers', color: ORANGE },
		],
	},
];

/**
 * A trade layer's id is fixed rather than random, so adding the same set on two devices while both
 * are offline gives the same layers once they sync, not two of each. Identity, not timing.
 */
export function tradeLayerId(trade: LayerTrade, key: string): string {
	return `trade:${trade}:${key}`;
}

/**
 * The layers a trade set would add: the ones not already there, by id, and not already there by
 * name either, so Electrical then IT & AV gives one "Data", not two. They go on top, in the
 * set's own order (its first layer ends up topmost).
 */
export function planTradeSet(
	trade: LayerTrade,
	existing: readonly MarkupLayerDef[],
	translate: (key: string) => string,
	now: number,
): MarkupLayerDef[] {
	const set = LAYER_TRADE_SETS.find((entry) => entry.trade === trade);
	if (!set) return [];
	const ids = new Set(existing.map((layer) => layer.id));
	const names = new Set(existing.map((layer) => foldName(layer.name)));
	const fresh: Array<{ id: string; name: string; color: string }> = [];
	for (const preset of set.layers) {
		const id = tradeLayerId(trade, preset.key);
		const name = translate(preset.nameKey).trim();
		if (!name || ids.has(id) || names.has(foldName(name))) continue;
		names.add(foldName(name));
		fresh.push({ id, name, color: preset.color });
	}
	const base = topOrder(existing);
	return fresh.map((layer, index) => ({ ...layer, order: base + (fresh.length - 1 - index), createdAt: now, updatedAt: now }));
}

// ── Personal view: hidden, faded, active, solo ──────────────────────────────

export type MarkupLayerView = {
	/** The layer new markup goes on, and the only one the pointer tools act on. */
	active: string;
	hidden: readonly string[];
	/** Layer id → 0.1..1. Missing means fully shown. */
	opacity: Readonly<Record<string, number>>;
	/** Show only this layer (and make it the active one). */
	solo: string | null;
};

export const DEFAULT_LAYER_VIEW: MarkupLayerView = Object.freeze({ active: BASE_LAYER_ID, hidden: Object.freeze([]) as readonly string[], opacity: Object.freeze({}), solo: null });

export function clampLayerOpacity(value: unknown): number {
	if (!isNumber(value)) return 1;
	return Math.min(1, Math.max(MIN_LAYER_OPACITY, value));
}

/** Anything read back from storage is checked before it's used, like markupPrefs. */
export function normalizeLayerView(value: unknown): MarkupLayerView {
	if (!value || typeof value !== 'object') return DEFAULT_LAYER_VIEW;
	const raw = value as Partial<Record<keyof MarkupLayerView, unknown>>;
	const opacity: Record<string, number> = {};
	if (raw.opacity && typeof raw.opacity === 'object') {
		for (const [id, level] of Object.entries(raw.opacity as Record<string, unknown>)) {
			if (isNumber(level) && clampLayerOpacity(level) < 1) opacity[id] = clampLayerOpacity(level);
		}
	}
	return {
		active: typeof raw.active === 'string' && raw.active ? raw.active : BASE_LAYER_ID,
		hidden: Array.isArray(raw.hidden) ? Array.from(new Set(raw.hidden.filter((id): id is string => typeof id === 'string'))) : [],
		opacity,
		solo: typeof raw.solo === 'string' && raw.solo ? raw.solo : null,
	};
}

/** The view as it actually applies to the layers that exist right now. */
export type ResolvedLayerView = {
	active: string;
	solo: string | null;
	/** Layers drawn on the page. */
	visible: ReadonlySet<string>;
	/** Every existing layer's opacity, 1 when not faded. */
	opacity: ReadonlyMap<string, number>;
	/** Existing layers left off the page (hidden, or not the soloed one). */
	hiddenCount: number;
};

/**
 * Reconciles the saved view with the layers that exist now. A deleted active layer falls back to
 * base, a deleted solo layer stops soloing, and for someone who can draw, the active layer is always
 * shown: you can't draw on something you can't see. Someone who can only look draws nothing, so for
 * them every layer can be hidden.
 */
export function resolveLayerView(view: MarkupLayerView, layers: readonly MarkupLayerDef[], options: { canDraw?: boolean } = {}): ResolvedLayerView {
	const canDraw = options.canDraw !== false;
	const ids = new Set(layers.map((layer) => layer.id));
	const solo = view.solo && ids.has(view.solo) ? view.solo : null;
	const active = solo ?? (ids.has(view.active) ? view.active : BASE_LAYER_ID);
	const hidden = new Set(view.hidden);
	const visible = new Set<string>();
	const opacity = new Map<string, number>();
	for (const layer of layers) {
		opacity.set(layer.id, clampLayerOpacity(view.opacity[layer.id] ?? 1));
		const shown = solo ? layer.id === solo : (canDraw && layer.id === active) || !hidden.has(layer.id);
		if (shown) visible.add(layer.id);
	}
	return { active, solo, visible, opacity, hiddenCount: layers.length - visible.size };
}

/** Comments are always shown; everything else only when its layer is. */
export function isMarkupShown(markup: Markup, knownLayerIds: ReadonlySet<string>, view: ResolvedLayerView): boolean {
	return markup.kind === 'comment' || view.visible.has(layerOf(markup, knownLayerIds));
}

/** The markup the pointer tools may touch: the active layer's, plus comment pins. */
export function isMarkupEditable(markup: Markup, knownLayerIds: ReadonlySet<string>, view: ResolvedLayerView): boolean {
	return markup.kind === 'comment' || layerOf(markup, knownLayerIds) === view.active;
}

// ── Saving the personal view ─────────────────────────────────────────────────

export type LayerViewStore = Record<string, MarkupLayerView & { touchedAt: number }>;

/** Prints opened long ago stop taking up room: only the most recently used this many are kept. */
export const MAX_REMEMBERED_LAYER_VIEWS = 100;

/** Reads the saved store, dropping anything malformed. */
export function normalizeLayerViewStore(value: unknown): LayerViewStore {
	const result: LayerViewStore = {};
	if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
	for (const [versionId, entry] of Object.entries(value as Record<string, unknown>)) {
		if (!versionId || !entry || typeof entry !== 'object') continue;
		const touchedAt = (entry as { touchedAt?: unknown }).touchedAt;
		result[versionId] = { ...normalizeLayerView(entry), touchedAt: isNumber(touchedAt) ? touchedAt : 0 };
	}
	return result;
}

/** The store with one version's view replaced, trimmed to the most recently used. */
export function putLayerView(store: LayerViewStore, versionId: string, view: MarkupLayerView, now: number, cap = MAX_REMEMBERED_LAYER_VIEWS): LayerViewStore {
	const next: LayerViewStore = { ...store, [versionId]: { ...view, touchedAt: now } };
	const ids = Object.keys(next);
	if (ids.length <= cap) return next;
	const keep = new Set(ids.sort((left, right) => next[right].touchedAt - next[left].touchedAt).slice(0, cap));
	for (const id of ids) if (!keep.has(id)) delete next[id];
	return next;
}
