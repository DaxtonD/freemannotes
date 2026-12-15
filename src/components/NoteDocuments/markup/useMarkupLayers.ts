import React from 'react';
import type { LayerPaint } from './MarkupLayer';
import {
	BASE_LAYER_ID,
	clampLayerOpacity,
	layerDisplayName,
	layerOf,
	MAX_LAYER_NAME_LENGTH,
	nextLayerColor,
	planLayerMove,
	planTradeSet,
	resolveLayerView,
	topOrder,
	type LayerTrade,
	type MarkupLayerDef,
	type ResolvedLayerView,
} from './markupLayers';
import type { PdfMarkup } from './markupStore';
import { createMarkupId, type Markup } from './markupTypes';
import { isMarkupColor } from './markupCustomColor';
import { useMarkupLayerView } from './useMarkupLayerView';
import { fadedLayerIdsOf, hiddenLayerIdsOf } from './hiddenLayerNotices';

// Everything the PDF viewer needs to know about layers, in one place so PdfViewer.tsx only wires it
// up: the shared layers from the markup doc, your own view of them (useMarkupLayerView), what that
// means for drawing the pages, which markup the pointer tools may touch, and the actions behind the
// Layers tab and the tool bar.

type Translate = (key: string) => string;

/** A layer as the tool bar shows it. */
export type MarkupLayerEntry = { id: string; name: string; color?: string };

export type MarkupLayersController = {
	/** Bottom first, always including base. */
	layers: readonly MarkupLayerDef[];
	/** Top first, with the names shown on screen (the base layer's translated default included). */
	entries: readonly MarkupLayerEntry[];
	view: ResolvedLayerView;
	/** How each page paints its layers. Changes only when a layer or a fade changes. */
	paint: LayerPaint;
	knownLayerIds: ReadonlySet<string>;
	/** Layers drawn on the page. Changes only when that set changes, not on every slider step. */
	visibleLayerIds: ReadonlySet<string>;
	/** What the pointer tools may touch: the active layer's markup plus comment pins. With no layers
	 *  it is the markup list itself, the same array as before layers existed. */
	editableItems: readonly Markup[];
	activeOpacity: number;
	/** Markup count per layer, comments not counted (they aren't on layers). */
	counts: ReadonlyMap<string, number>;
	/** Layers off the page that have markup on them: what the export's "Include hidden layers" counts. */
	hiddenWithMarkup: number;
	/** Layers off the page, empty or not (solo counts). Its size is the tool bar chip's hidden count. */
	hiddenLayerIds: ReadonlySet<string>;
	/** Layers on the page but faded to FADED_NOTICE_OPACITY or less: a collaborator's work there is easy to miss. */
	fadedLayerIds: ReadonlySet<string>;
	/** Is this markup on a layer that's off the page? Comments never are. */
	isHiddenMarkup: (item: Markup) => boolean;
	nameOf: (layerId: string) => string;
	activate: (layerId: string) => void;
	toggleHidden: (layerId: string) => void;
	/** Puts a layer back on the page if it's off it (ending solo, like any eye). Never hides one. */
	show: (layerId: string) => void;
	toggleSolo: (layerId: string) => void;
	setOpacity: (layerId: string, opacity: number) => void;
	/** Makes a new layer on top and draws on it. Returns its id. */
	create: () => string | null;
	rename: (layerId: string, name: string) => void;
	recolor: (layerId: string, color: string) => void;
	move: (layerId: string, direction: 'up' | 'down') => void;
	remove: (layerId: string) => void;
	addTradeSet: (trade: LayerTrade) => void;
	/** Would this trade set add anything? (Everything in it already here: nothing to add.) */
	tradeSetComplete: (trade: LayerTrade) => boolean;
	moveMarkups: (ids: readonly string[], layerId: string) => void;
	/** A markup about to be shown and selected from the markup list: draw on its layer, unhidden. */
	focusLayerOf: (markup: Markup) => void;
};

export function useMarkupLayers(args: {
	versionId: string | null;
	userId: string | null;
	/** Can mark up. Someone who can only look may hide every layer; nobody is drawing on one. */
	canEdit: boolean;
	markup: Pick<PdfMarkup, 'items' | 'layers' | 'putLayers' | 'deleteLayer' | 'moveToLayer'>;
	/** Read by the markup store at save time to put new markup on the active layer. */
	activeLayerRef: { current: string };
	t: Translate;
	/** Switching to a coloured layer switches the pen (and text) to its colour. */
	onPenColor: (color: string) => void;
}): MarkupLayersController {
	const { versionId, userId, canEdit, markup, activeLayerRef, t, onPenColor } = args;
	const { items, layers, putLayers, deleteLayer, moveToLayer } = markup;
	const [savedView, updateView] = useMarkupLayerView(versionId, userId);
	const view = React.useMemo(() => resolveLayerView(savedView, layers, { canDraw: canEdit }), [canEdit, layers, savedView]);
	activeLayerRef.current = view.active;

	const knownLayerIds = React.useMemo<ReadonlySet<string>>(() => new Set(layers.map((layer) => layer.id)), [layers]);

	// The view changes on every step of an opacity drag. These keys let the memos below change only
	// when what they produce changes: a fade must not re-filter every page, and showing or hiding a
	// layer must not repaint the fades.
	const visibleKey = layers.filter((layer) => view.visible.has(layer.id)).map((layer) => layer.id).join('\n');
	const visibleLayerIds = React.useMemo<ReadonlySet<string>>(() => new Set(visibleKey ? visibleKey.split('\n') : []), [visibleKey]);
	const opacityKey = layers.map((layer) => `${layer.id}\t${view.opacity.get(layer.id) ?? 1}`).join('\n');
	const paint = React.useMemo<LayerPaint>(() => {
		const opacity = new Map<string, number>();
		for (const entry of opacityKey.split('\n')) {
			const [id, level] = entry.split('\t');
			opacity.set(id, Number(level));
		}
		return { layerOf: (item) => layerOf(item, knownLayerIds), order: layers.map((layer) => layer.id), opacity };
	}, [knownLayerIds, layers, opacityKey]);

	const editableItems = React.useMemo<readonly Markup[]>(() => {
		if (layers.length <= 1) return items;
		return items.filter((item) => item.kind === 'comment' || layerOf(item, knownLayerIds) === view.active);
	}, [items, knownLayerIds, layers.length, view.active]);

	const entries = React.useMemo<readonly MarkupLayerEntry[]>(
		() => layers.slice().reverse().map((layer) => ({ id: layer.id, name: layerDisplayName(layer, t), color: layer.color })),
		[layers, t],
	);

	const counts = React.useMemo<ReadonlyMap<string, number>>(() => {
		const result = new Map<string, number>();
		for (const item of items) {
			if (item.kind === 'comment') continue;
			const id = layerOf(item, knownLayerIds);
			result.set(id, (result.get(id) ?? 0) + 1);
		}
		return result;
	}, [items, knownLayerIds]);

	const hiddenWithMarkup = layers.reduce((total, layer) => total + (!visibleLayerIds.has(layer.id) && (counts.get(layer.id) ?? 0) > 0 ? 1 : 0), 0);
	const hiddenLayerIds = React.useMemo<ReadonlySet<string>>(() => hiddenLayerIdsOf(layers, visibleLayerIds), [layers, visibleLayerIds]);
	// Off `paint`, which only changes when a fade does: an opacity drag doesn't rebuild this per step
	// unless a layer crosses the line.
	const fadedKey = Array.from(fadedLayerIdsOf(layers, visibleLayerIds, paint.opacity)).join('\n');
	const fadedLayerIds = React.useMemo<ReadonlySet<string>>(() => new Set(fadedKey ? fadedKey.split('\n') : []), [fadedKey]);
	const isHiddenMarkup = React.useCallback(
		(item: Markup): boolean => item.kind !== 'comment' && !visibleLayerIds.has(layerOf(item, knownLayerIds)),
		[knownLayerIds, visibleLayerIds],
	);

	// Latest values for the actions, so they stay the same functions and don't re-render the tab.
	const latest = React.useRef({ layers, view, t, onPenColor, canEdit });
	latest.current = { layers, view, t, onPenColor, canEdit };

	const findLayer = (layerId: string): MarkupLayerDef | undefined => latest.current.layers.find((layer) => layer.id === layerId);

	const nameOf = React.useCallback((layerId: string): string => {
		const layer = latest.current.layers.find((entry) => entry.id === layerId);
		return layer ? layerDisplayName(layer, latest.current.t) : layerId;
	}, []);

	const switchPen = (layerId: string): void => {
		const color = latest.current.layers.find((layer) => layer.id === layerId)?.color;
		// Any colour a pen can take, custom ones included (markupCustomColor.ts).
		if (isMarkupColor(color)) latest.current.onPenColor(color);
	};

	const activate = React.useCallback((layerId: string): void => {
		const wasActive = latest.current.view.active === layerId;
		updateView((current) => ({
			...current,
			active: layerId,
			hidden: current.hidden.filter((id) => id !== layerId),
			// Soloing something else would hide the layer you just picked.
			solo: current.solo && current.solo !== layerId ? null : current.solo,
		}));
		if (!wasActive) switchPen(layerId);
	}, [updateView]);

	const toggleHidden = React.useCallback((layerId: string): void => {
		// The layer you're drawing on is always shown; its eye is disabled, this is the backstop.
		if (latest.current.canEdit && latest.current.view.active === layerId) return;
		// Decided by what's on screen, not by the hidden list: under solo, a layer that isn't in the
		// list is still off the page, and tapping its eye means "show it", not "hide it".
		const shown = latest.current.view.visible.has(layerId);
		updateView((current) => {
			const others = current.hidden.filter((id) => id !== layerId);
			// Any eye ends solo (the other layers come back as they were before it).
			return { ...current, solo: null, hidden: shown ? [...others, layerId] : others };
		});
	}, [updateView]);

	const show = React.useCallback((layerId: string): void => {
		if (latest.current.view.visible.has(layerId)) return;
		toggleHidden(layerId);
	}, [toggleHidden]);

	const toggleSolo = React.useCallback((layerId: string): void => {
		const { view: currentView } = latest.current;
		if (currentView.solo === layerId) {
			updateView((current) => ({ ...current, solo: null }));
			return;
		}
		const wasActive = currentView.active === layerId;
		updateView((current) => ({ ...current, solo: layerId, active: layerId, hidden: current.hidden.filter((id) => id !== layerId) }));
		if (!wasActive) switchPen(layerId);
	}, [updateView]);

	const setOpacity = React.useCallback((layerId: string, opacity: number): void => {
		updateView((current) => ({ ...current, opacity: { ...current.opacity, [layerId]: clampLayerOpacity(opacity) } }));
	}, [updateView]);

	const create = React.useCallback((): string | null => {
		const { layers: current, t: translate } = latest.current;
		const now = Date.now();
		const layer: MarkupLayerDef = {
			id: createMarkupId(),
			name: translate('documents.markupLayerNewName').replace('{n}', String(current.length)),
			color: nextLayerColor(current),
			order: topOrder(current),
			createdAt: now,
			updatedAt: now,
		};
		putLayers([layer]);
		// Straight onto it: making a layer and then having to find and tap it is one step too many.
		updateView((view) => ({ ...view, active: layer.id, solo: null }));
		if (layer.color) latest.current.onPenColor(layer.color);
		return layer.id;
	}, [putLayers, updateView]);

	const rename = React.useCallback((layerId: string, name: string): void => {
		const layer = findLayer(layerId);
		if (!layer) return;
		const trimmed = name.trim().slice(0, MAX_LAYER_NAME_LENGTH);
		// Clearing a layer's name would leave a nameless row; base goes back to its default instead.
		if (!trimmed && layerId !== BASE_LAYER_ID) return;
		if (trimmed === layer.name) return;
		putLayers([{ ...layer, name: trimmed, updatedAt: Date.now() }]);
	}, [putLayers]);

	const recolor = React.useCallback((layerId: string, color: string): void => {
		const layer = findLayer(layerId);
		if (!layer || layer.color === color) return;
		putLayers([{ ...layer, color, updatedAt: Date.now() }]);
		if (latest.current.view.active === layerId) latest.current.onPenColor(color);
	}, [putLayers]);

	const move = React.useCallback((layerId: string, direction: 'up' | 'down'): void => {
		putLayers(planLayerMove(latest.current.layers, layerId, direction, Date.now()));
	}, [putLayers]);

	const remove = React.useCallback((layerId: string): void => {
		if (layerId === BASE_LAYER_ID) return;
		deleteLayer(layerId);
	}, [deleteLayer]);

	const addTradeSet = React.useCallback((trade: LayerTrade): void => {
		putLayers(planTradeSet(trade, latest.current.layers, latest.current.t, Date.now()));
	}, [putLayers]);

	const tradeSetComplete = React.useCallback((trade: LayerTrade): boolean => (
		planTradeSet(trade, latest.current.layers, latest.current.t, 0).length === 0
	), []);

	const moveMarkups = React.useCallback((ids: readonly string[], layerId: string): void => {
		moveToLayer(ids, layerId);
	}, [moveToLayer]);

	const focusLayerOf = React.useCallback((target: Markup): void => {
		if (target.kind === 'comment') return;
		const layerId = layerOf(target, new Set(latest.current.layers.map((layer) => layer.id)));
		const { view: currentView } = latest.current;
		if (currentView.active === layerId && currentView.visible.has(layerId)) return;
		activate(layerId);
	}, [activate]);

	return {
		layers,
		entries,
		view,
		paint,
		knownLayerIds,
		visibleLayerIds,
		editableItems,
		activeOpacity: view.opacity.get(view.active) ?? 1,
		counts,
		hiddenWithMarkup,
		hiddenLayerIds,
		fadedLayerIds,
		isHiddenMarkup,
		nameOf,
		activate,
		toggleHidden,
		show,
		toggleSolo,
		setOpacity,
		create,
		rename,
		recolor,
		move,
		remove,
		addTradeSet,
		tradeSetComplete,
		moveMarkups,
		focusLayerOf,
	};
}
