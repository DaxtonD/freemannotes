import React from 'react';
import type { useI18n } from '../../../core/i18n';
import type { PageLayout } from '../sheet/sheetLayout';
import { currentCircuitColors, hasCircuitLines } from './circuitColors';
import { copyableMarkups, prepareMarkupPaste, readMarkupClipboard, writeMarkupClipboard } from './markupClipboard';
import { clampMoveToPage, fitStampWidth, markupsBounds, roundUnit, translateMarkup, withHeightKeepingTopLeft } from './markupGeometry';
import { canTurnQuarter, turnSelectionQuarter } from './markupTurn';
import { layerOf, withLayer } from './markupLayers';
import type { MarkupTextEditorHandlers } from './MarkupLayer';
import { createMarkupGroupDraftStore, type PdfMarkup } from './markupStore';
import { restackOrders, stampDefinition, type Markup, type MarkupTool, type TypedMarkup } from './markupTypes';
import type { MarqueeRect } from './useMarkupDrawing';
import type { useMarkupLayers } from './useMarkupLayers';

// Everything you do to markup once it is on the page, apart from drawing it: what is picked, the
// note being typed, cut/copy/paste, nudging, a quarter turn, moving to another layer, and the
// per-page lists the pages draw from (with whatever is mid-drag or mid-edit left out). Lifted out
// of PdfViewer.tsx as it was, so the drawing editor edits its markup the same way.

const NO_MARKUP_IDS: ReadonlySet<string> = new Set();
const NO_MARKUPS: readonly Markup[] = [];

export type MarkupEditingOptions = {
	markup: PdfMarkup;
	layers: ReturnType<typeof useMarkupLayers>;
	/** The tool out, or null when not marking up. */
	tool: MarkupTool | null;
	canEdit: boolean;
	/** Recorded on copied markup, so a paste can tell where it came from. */
	clipboardSourceId: string;
	pageSizesRef: { readonly current: ReadonlyMap<number, { width: number; height: number }> };
	layoutRef: { readonly current: PageLayout };
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	/** The page the counter shows: Ctrl+A picks up everything on it. */
	currentPageRef: { readonly current: number };
	/** The layer new markup goes on: pastes land there. */
	activeLayerRef: { readonly current: string };
	t: ReturnType<typeof useI18n>['t'];
};

export function useMarkupEditing(options: MarkupEditingOptions) {
	const { markup, layers: markupLayers, tool: markupTool, canEdit: canMarkup, clipboardSourceId, pageSizesRef, layoutRef, scrollerRef, currentPageRef, activeLayerRef, t } = options;
	const { removeMany: removeMarkups, add: putMarkup, addMany: putMarkups } = markup;
	const markupItemsRef = React.useRef(markup.items);
	markupItemsRef.current = markup.items;
	// Read by the clipboard actions, which need a page's scale without depending on a render.
	const markupPageScalesRef = React.useRef(markup.pageScales);
	markupPageScalesRef.current = markup.pageScales;
	const [erasingMarkupIds, setErasingMarkupIds] = React.useState<ReadonlySet<string>>(NO_MARKUP_IDS);
	// One source of truth for what's picked. A single selection is a set of one, so everything that
	// only makes sense for one item (resize handles, editing text, opening a comment) reads
	// selectedMarkupId below and goes quiet the moment a second thing joins the selection.
	const [selectedMarkupIds, setSelectedMarkupIds] = React.useState<ReadonlySet<string>>(NO_MARKUP_IDS);
	const selectedMarkupIdsRef = React.useRef(selectedMarkupIds);
	selectedMarkupIdsRef.current = selectedMarkupIds;
	const selectedMarkupId = React.useMemo(
		() => (selectedMarkupIds.size === 1 ? selectedMarkupIds.values().next().value ?? null : null),
		[selectedMarkupIds],
	);
	const selectedMarkupIdRef = React.useRef(selectedMarkupId);
	selectedMarkupIdRef.current = selectedMarkupId;
	/** Pick exactly one thing, or nothing. Every single-selection path goes through here. */
	const selectOnlyMarkup = React.useCallback((id: string | null): void => {
		setSelectedMarkupIds(id ? new Set([id]) : NO_MARKUP_IDS);
	}, []);
	const selectManyMarkups = React.useCallback((ids: readonly string[]): void => {
		setSelectedMarkupIds(ids.length === 0 ? NO_MARKUP_IDS : new Set(ids));
	}, []);

	/** The rubber band while it's being dragged. */
	const [marqueeRect, setMarqueeRect] = React.useState<MarqueeRect | null>(null);
	/** Touch: whether a blank-page drag marquees instead of scrolling. Toolbar toggle. */
	const [marqueeEnabled, setMarqueeEnabled] = React.useState(false);
	/**
	 * A group mid-move. The geometry goes through a store so dragging doesn't re-render the page
	 * each frame; only the set of hidden ids lives in React state, because hiding the originals
	 * genuinely does need a render — and it changes twice per drag, not sixty times a second.
	 */
	const [groupDraftStore] = React.useState(createMarkupGroupDraftStore);
	const [groupPreviewIds, setGroupPreviewIds] = React.useState<ReadonlySet<string>>(NO_MARKUP_IDS);
	const handleGroupPreview = React.useCallback((items: readonly Markup[]): void => {
		groupDraftStore.set(items);
		setGroupPreviewIds((current) => {
			if (items.length === 0) return current.size === 0 ? current : NO_MARKUP_IDS;
			if (current.size === items.length && items.every((item) => current.has(item.id))) return current;
			return new Set(items.map((item) => item.id));
		});
	}, [groupDraftStore]);
	/** Set when there is something on the clipboard, so Paste can be shown as available. */
	const [clipboardReady, setClipboardReady] = React.useState(() => readMarkupClipboard() !== null);
	/** A short-lived line over the page, for the one case where a paste can't do what you asked. */
	const [markupNotice, setMarkupNotice] = React.useState<string | null>(null);
	const markupNoticeTimerRef = React.useRef<number | null>(null);
	const showMarkupNotice = React.useCallback((text: string): void => {
		setMarkupNotice(text);
		if (markupNoticeTimerRef.current !== null) window.clearTimeout(markupNoticeTimerRef.current);
		markupNoticeTimerRef.current = window.setTimeout(() => {
			markupNoticeTimerRef.current = null;
			setMarkupNotice(null);
		}, 4000);
	}, []);
	React.useEffect(() => () => {
		if (markupNoticeTimerRef.current !== null) window.clearTimeout(markupNoticeTimerRef.current);
	}, []);

	const editableMarkupItemsRef = React.useRef(markupLayers.editableItems);
	editableMarkupItemsRef.current = markupLayers.editableItems;
	// The markup being dragged: hidden on its page while its preview follows the pointer.
	const [previewMarkupId, setPreviewMarkupId] = React.useState<string | null>(null);
	const [textEdit, setTextEdit] = React.useState<{ markup: TypedMarkup; isNew: boolean } | null>(null);
	const textEditRef = React.useRef(textEdit);
	textEditRef.current = textEdit;
	const textEditorElementRef = React.useRef<HTMLElement | null>(null);
	// Assigned once commitTextEdit exists further down; closing the viewer calls it first.
	const commitTextEditRef = React.useRef<() => void>(() => undefined);

	const handleEraseCommit = React.useCallback((ids: readonly string[]): void => {
		removeMarkups(ids);
		setErasingMarkupIds(NO_MARKUP_IDS);
	}, [removeMarkups]);

	const commitTextEdit = React.useCallback((): void => {
		const current = textEditRef.current;
		if (!current) return;
		textEditRef.current = null;
		setTextEdit(null);
		const target = current.markup;
		if (target.kind === 'stamp') {
			const typed = target.text.trim();
			// A custom stamp is nothing but its wording; an RFI stamp still says RFI without a number.
			if (!typed && stampDefinition(target.stamp).input === 'label') {
				if (!current.isNew) removeMarkups([target.id]);
				return;
			}
			putMarkup(fitStampWidth({ ...target, text: typed, updatedAt: Date.now() }));
			return;
		}
		const text = target.text.replace(/\s+$/, '');
		if (!text.trim()) {
			// Emptied out: an existing note goes away, and a new one was never really there.
			if (!current.isNew) removeMarkups([target.id]);
			return;
		}
		// Store the height it actually took up (a callout's author line included), so selecting and
		// erasing it hit the whole box.
		const size = pageSizesRef.current.get(target.page);
		const scale = size && size.width > 0 ? layoutRef.current.pageWidth / size.width : 0;
		const element = textEditorElementRef.current;
		const measured = element && scale > 0 ? element.offsetHeight / scale : target.h;
		const h = roundUnit(Math.max(measured, target.fontSize));
		// Turned text grew from its top-left corner while it was typed; keep that corner where it was.
		const next = target.kind === 'text' ? { ...withHeightKeepingTopLeft(target, h), text, updatedAt: Date.now() } : { ...target, text, h, updatedAt: Date.now() };
		// A circuit line pasted from the Count card ("PP-101:2, 4, 6, N") keeps its phase colours:
		// the text saves the scheme it was written with, so everyone sees the same thing.
		if (next.kind === 'text' || next.kind === 'callout') {
			// A table's rows have no panel on them ("9, 11, N" under "2M"), so it keeps the colours it has.
			const colors = next.kind === 'text' && next.table ? next.circuitColors ?? null : hasCircuitLines(text) ? currentCircuitColors() : null;
			if (colors) next.circuitColors = colors;
			else delete next.circuitColors;
		}
		putMarkup(next);
	}, [putMarkup, removeMarkups]);
	commitTextEditRef.current = commitTextEdit;

	const startTextEdit = React.useCallback((target: TypedMarkup, isNew: boolean): void => {
		commitTextEditRef.current();
		selectOnlyMarkup(null);
		const next = { markup: target, isNew };
		textEditRef.current = next;
		setTextEdit(next);
	}, []);


	const textEditorHandlers = React.useMemo<MarkupTextEditorHandlers>(() => ({
		placeholders: {
			text: t('documents.markupTextPlaceholder'),
			stampNumber: t('documents.markupStampNumberPlaceholder'),
			stampLabel: t('documents.markupStampLabelPlaceholder'),
		},
		onChange: (text) => {
			const current = textEditRef.current;
			if (!current) return;
			// A stamp widens as its number is typed, so the frame always fits the wording.
			const edited: TypedMarkup = current.markup.kind === 'stamp' ? fitStampWidth({ ...current.markup, text }) : { ...current.markup, text };
			const next = { ...current, markup: edited };
			textEditRef.current = next;
			setTextEdit(next);
		},
		onCommit: () => commitTextEditRef.current(),
		setElement: (element) => {
			textEditorElementRef.current = element;
		},
	}), [t]);

	const deleteSelectedMarkup = React.useCallback((): void => {
		const ids = Array.from(selectedMarkupIdsRef.current);
		if (ids.length === 0) return;
		// removeMany is already one transaction, so deleting a whole marquee's worth is one undo.
		removeMarkups(ids);
		selectOnlyMarkup(null);
	}, [removeMarkups, selectOnlyMarkup]);

	/** Everything currently selected, in page order, comments excluded. */
	const collectSelectedForClipboard = React.useCallback((): readonly Markup[] => {
		const ids = selectedMarkupIdsRef.current;
		if (ids.size === 0) return NO_MARKUPS;
		return copyableMarkups(markupItemsRef.current.filter((item) => ids.has(item.id)));
	}, []);

	const copySelectedMarkup = React.useCallback((): number => {
		const picked = collectSelectedForClipboard();
		if (picked.length === 0) return 0;
		const sourcePage = picked[0].page;
		writeMarkupClipboard({
			markups: picked,
			sourcePage,
			sourceScale: markupPageScalesRef.current.get(sourcePage) ?? null,
			sourceVersionId: clipboardSourceId,
			copiedAt: Date.now(),
		});
		setClipboardReady(true);
		return picked.length;
	}, [clipboardSourceId, collectSelectedForClipboard]);

	const cutSelectedMarkup = React.useCallback((): void => {
		if (!canMarkup) return;
		const picked = collectSelectedForClipboard();
		if (copySelectedMarkup() === 0) return;
		removeMarkups(picked.map((item) => item.id));
		selectOnlyMarkup(null);
	}, [canMarkup, collectSelectedForClipboard, copySelectedMarkup, removeMarkups, selectOnlyMarkup]);

	/** Ctrl+A picks up everything on the page you're looking at, not the whole document — a plan set
	 *  can carry thousands of markups, and "select all" across 200 sheets is never what anyone meant.
	 *  Only on the layer being drawn on, like every other pointer and keyboard tool. */
	const selectAllOnCurrentPage = React.useCallback((): void => {
		const page = currentPageRef.current;
		const ids = editableMarkupItemsRef.current
			.filter((item) => item.page === page && item.kind !== 'comment')
			.map((item) => item.id);
		selectManyMarkups(ids);
	}, [selectManyMarkups]);

	const pasteMarkup = React.useCallback((): void => {
		if (!canMarkup) return;
		const clipboard = readMarkupClipboard();
		if (!clipboard) return;
		// In the middle of the screen, on the page that's there: where you're looking, not back where
		// it was copied from (his ask: copy zoomed in, pan away, paste, and it was off screen). When the
		// middle falls in the gap between pages, the current page's nearest point. The paste is
		// still trimmed to stay on the sheet.
		let targetPage = currentPageRef.current;
		let center: { x: number; y: number } | null = null;
		const scroller = scrollerRef.current;
		if (scroller) {
			const view = scroller.getBoundingClientRect();
			const middleX = view.left + view.width / 2;
			const middleY = view.top + view.height / 2;
			const hosts = Array.from(scroller.querySelectorAll<HTMLElement>('[data-pdf-page]'));
			const under = hosts.find((host) => {
				const rect = host.getBoundingClientRect();
				return middleX >= rect.left && middleX <= rect.right && middleY >= rect.top && middleY <= rect.bottom;
			});
			const host = under ?? hosts.find((candidate) => Number(candidate.dataset.pdfPage) === targetPage);
			const size = host ? pageSizesRef.current.get(Number(host.dataset.pdfPage)) : undefined;
			if (host && size) {
				targetPage = Number(host.dataset.pdfPage);
				const rect = host.getBoundingClientRect();
				const fractionX = rect.width > 0 ? Math.min(1, Math.max(0, (middleX - rect.left) / rect.width)) : 0.5;
				const fractionY = rect.height > 0 ? Math.min(1, Math.max(0, (middleY - rect.top) / rect.height)) : 0.5;
				center = { x: fractionX * size.width, y: fractionY * size.height };
			}
		}
		const { markups, skippedMeasurements } = prepareMarkupPaste({
			clipboard,
			targetPage,
			targetScale: markupPageScalesRef.current.get(targetPage) ?? null,
			targetSize: pageSizesRef.current.get(targetPage) ?? null,
			center,
		});
		if (markups.length > 0) {
			// Onto the layer being drawn on, wherever they were copied from: copied markup still names
			// its old layer, which may not even exist on this print.
			const active = activeLayerRef.current;
			putMarkups(markups.map((item) => withLayer(item, active)));
			selectManyMarkups(markups.map((item) => item.id));
		}
		if (skippedMeasurements > 0) {
			showMarkupNotice(t('documents.markupPasteScaleMismatch').replace('{n}', String(skippedMeasurements)));
		}
	}, [canMarkup, putMarkups, selectManyMarkups, showMarkupNotice, t]);

	const nudgeSelectedMarkup = React.useCallback((dx: number, dy: number): void => {
		const ids = selectedMarkupIdsRef.current;
		if (ids.size === 0) return;
		const targets = markupItemsRef.current.filter((item) => ids.has(item.id));
		if (targets.length === 0) return;
		const size = pageSizesRef.current.get(targets[0].page);
		const box = markupsBounds(targets);
		// Clamped like a drag is, and as a group so the arrangement holds. Arrow keys are also the
		// way back for anything already sitting off-page from before this was enforced: select it in
		// the markup list, tap an arrow, and it lands back on the sheet.
		const moved = size && box
			? clampMoveToPage(box, dx, dy, size.width, size.height)
			: { dx, dy };
		if (moved.dx === 0 && moved.dy === 0) return;
		const updatedAt = Date.now();
		putMarkups(targets.map((item) => ({ ...translateMarkup(item, moved.dx, moved.dy), updatedAt })));
	}, [putMarkups]);

	// Bring to front / Send to back: the selection moves to the top or bottom of the stack as a group,
	// keeping its own order. Comment pins aren't drawn in the stack, so they're left alone.
	const restackSelection = React.useCallback((direction: 'front' | 'back'): void => {
		const ids = selectedMarkupIdsRef.current;
		if (ids.size === 0) return;
		const items = markupItemsRef.current.filter((item) => item.kind !== 'comment');
		const orders = restackOrders(items, ids, direction);
		if (orders.size === 0) return;
		const updatedAt = Date.now();
		putMarkups(items.filter((item) => orders.has(item.id)).map((item) => ({ ...item, order: orders.get(item.id), updatedAt })));
	}, [putMarkups]);

	const rotateSelectedMarkup = React.useCallback((): void => {
		const ids = selectedMarkupIdsRef.current;
		const turned = turnSelectionQuarter(markupItemsRef.current.filter((item) => ids.has(item.id)));
		if (turned.length === 0) return;
		const updatedAt = Date.now();
		putMarkups(turned.map((item) => ({ ...item, updatedAt })));
	}, [putMarkups]);

	// "Move to layer": the selection goes, and with it the selection itself — it's no longer on the
	// layer being drawn on, so the pointer can't touch it. The notice says where it went.
	const { moveMarkups, nameOf: layerNameOf } = markupLayers;
	const moveSelectionToLayer = React.useCallback((layerId: string): void => {
		const ids = Array.from(selectedMarkupIdsRef.current);
		if (ids.length === 0) return;
		moveMarkups(ids, layerId);
		selectOnlyMarkup(null);
		showMarkupNotice(t('documents.markupMovedToLayer').replace('{name}', layerNameOf(layerId)));
	}, [layerNameOf, moveMarkups, selectOnlyMarkup, showMarkupNotice, t]);

	// Switching layer (or a layer vanishing under you) leaves selected markup the pointer can no
	// longer touch; let go of it. Only once there are layers: without them nothing changes here.
	const { editableItems: editableMarkupItems } = markupLayers;
	const hasLayers = markupLayers.layers.length > 1;
	React.useEffect(() => {
		if (!hasLayers || selectedMarkupIds.size === 0) return;
		const editable = new Set(editableMarkupItems.map((item) => item.id));
		const kept = Array.from(selectedMarkupIds).filter((id) => editable.has(id));
		if (kept.length !== selectedMarkupIds.size) selectManyMarkups(kept);
	}, [editableMarkupItems, hasLayers, selectManyMarkups, selectedMarkupIds]);

	// Switching away from the select tool drops the selection. Switching to anything other than select
	// or the tool that made the thing being typed (another tool, Done, Escape, Back) saves it.
	React.useEffect(() => {
		if (markupTool !== 'select') selectOnlyMarkup(null);
		// Marquee mode is a select-tool thing. Leaving it armed while you draw would mean coming
		// back to a viewer that no longer scrolls on a one-finger drag, with nothing on screen
		// saying why.
		if (markupTool !== 'select') setMarqueeEnabled(false);
		const typingKind = textEditRef.current?.markup.kind;
		if (markupTool !== 'select' && markupTool !== typingKind) commitTextEditRef.current();
	}, [markupTool]);

	// Hidden from the page: markups mid-erase, the one being dragged (its preview is drawn instead),
	// and a text note being edited (the editor shows it).
	const editingMarkupId = textEdit && !textEdit.isNew ? textEdit.markup.id : null;
	const hiddenMarkupIds = React.useMemo<ReadonlySet<string>>(() => {
		if (!previewMarkupId && !editingMarkupId && groupPreviewIds.size === 0) return erasingMarkupIds;
		const hidden = new Set(erasingMarkupIds);
		if (previewMarkupId) hidden.add(previewMarkupId);
		if (editingMarkupId) hidden.add(editingMarkupId);
		// A group mid-move is drawn by the preview layer instead, all of it following the pointer.
		for (const id of groupPreviewIds) hidden.add(id);
		return hidden;
	}, [editingMarkupId, erasingMarkupIds, groupPreviewIds, previewMarkupId]);

	// Per-page markup lists. A page whose markup didn't change keeps the same array, so drawing on
	// page 3 doesn't re-render every other page. Hidden layers are left out here; comment pins are
	// on no layer and always stay.
	const markupsByPageRef = React.useRef(new Map<number, readonly Markup[]>());
	const { knownLayerIds, visibleLayerIds } = markupLayers;

	const markupsByPage = React.useMemo(() => {
		const grouped = new Map<number, Markup[]>();
		for (const item of markup.items) {
			if (hiddenMarkupIds.has(item.id)) continue;
			if (item.kind !== 'comment' && !visibleLayerIds.has(layerOf(item, knownLayerIds))) continue;
			const list = grouped.get(item.page);
			if (list) list.push(item);
			else grouped.set(item.page, [item]);
		}
		const previous = markupsByPageRef.current;
		const stable = new Map<number, readonly Markup[]>();
		for (const [page, list] of grouped) {
			const old = previous.get(page);
			stable.set(page, old && old.length === list.length && old.every((item, index) => item === list[index]) ? old : list);
		}
		markupsByPageRef.current = stable;
		return stable;
	}, [hiddenMarkupIds, knownLayerIds, markup.items, visibleLayerIds]);

	// A multi-selection and a group mid-move are both page-local, so they're grouped the same way.
	// Pages not involved get NO_MARKUPS at the call site — the same array every time, so they don't
	// re-render while a group is dragged around on some other page.
	const groupSelectionByPage = React.useMemo(() => {
		const grouped = new Map<number, Markup[]>();
		if (selectedMarkupIds.size > 1) {
			for (const item of markup.items) {
				if (!selectedMarkupIds.has(item.id)) continue;
				const list = grouped.get(item.page);
				if (list) list.push(item);
				else grouped.set(item.page, [item]);
			}
		}
		return grouped;
	}, [markup.items, selectedMarkupIds]);

	/** Is anything in the selection actually copyable? (A comment pin on its own isn't.) */
	const selectionHasCopyable = React.useMemo(
		() => selectedMarkupIds.size > 0 && markup.items.some((item) => selectedMarkupIds.has(item.id) && item.kind !== 'comment'),
		[markup.items, selectedMarkupIds],
	);

	const selectedMarkup = selectedMarkupId ? markup.items.find((item) => item.id === selectedMarkupId) ?? null : null;
	/** Whether Space or the Rotate button would turn what's selected. */
	const canRotateSelection = React.useMemo(
		() => markupTool === 'select' && selectedMarkupIds.size > 0 && canTurnQuarter(markup.items.filter((item) => selectedMarkupIds.has(item.id))),
		[markup.items, markupTool, selectedMarkupIds],
	);

	return {
		clipboardReady,
		commitTextEdit,
		commitTextEditRef,
		copySelectedMarkup,
		cutSelectedMarkup,
		deleteSelectedMarkup,
		groupDraftStore,
		canRotateSelection,
		groupSelectionByPage,
		handleEraseCommit,
		handleGroupPreview,
		markupNotice,
		markupsByPage,
		marqueeEnabled,
		marqueeRect,
		moveSelectionToLayer,
		nudgeSelectedMarkup,
		pasteMarkup,
		previewMarkupId,
		restackSelection,
		rotateSelectedMarkup,
		selectAllOnCurrentPage,
		selectManyMarkups,
		selectOnlyMarkup,
		selectedMarkup,
		selectedMarkupId,
		selectedMarkupIdRef,
		selectedMarkupIds,
		selectedMarkupIdsRef,
		selectionHasCopyable,
		setErasingMarkupIds,
		setMarqueeEnabled,
		setMarqueeRect,
		setPreviewMarkupId,
		setSelectedMarkupIds,
		setTextEdit,
		startTextEdit,
		textEdit,
		textEditRef,
		textEditorHandlers,
	};
}
