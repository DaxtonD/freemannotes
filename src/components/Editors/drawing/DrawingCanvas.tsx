import React from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookmark, faRotateLeft, faRotateRight, faTableColumns } from '@fortawesome/free-solid-svg-icons';
import type * as Y from 'yjs';
import { DEFAULT_DRAWING_BACKGROUND, readDrawingBackgroundColorFromMetadata } from '../../../core/drawingBackground';
import { useI18n } from '../../../core/i18n';
import { resolveKnownUserById } from '../../../core/userIdentityCache';
import { PdfPageNavigator, type PdfThumbnailCache } from '../../NoteDocuments/PdfPageNavigator';
import { BOOKMARKS_TOGGLE_ATTRIBUTE, PdfBookmarksPanel } from '../../NoteDocuments/PdfBookmarksPanel';
import { createPdfPageRenderer, pdfRenderBudget } from '../../NoteDocuments/pdfPageRenderer';
import { BASE_LAYER_ID } from '../../NoteDocuments/markup/markupLayers';
import { useMarkupLayers } from '../../NoteDocuments/markup/useMarkupLayers';
import { useAddRails } from '../../NoteDocuments/markup/useAddRails';
import { renumberWires } from '../../NoteDocuments/markup/wireNumbers';
import { useHiddenLayerNotices } from '../../NoteDocuments/markup/useHiddenLayerNotices';
import { HiddenLayerBanner } from '../../NoteDocuments/markup/HiddenLayerBanner';
import { MarkupToolbar, type MarkupStylePatch, type MarkupToolbarProps } from '../../NoteDocuments/markup/MarkupToolbar';
import { MarkupPhoneBar, type PhoneTray } from '../../NoteDocuments/markup/MarkupPhoneBar';
import { changeMarkupStyle, markupStyleControls } from '../../NoteDocuments/markup/markupStyleControls';
import { MAX_RECENT_SYMBOLS, styleForTool, useMarkupPrefs } from '../../NoteDocuments/markup/markupPrefs';
import { MarkupLayersPanel } from '../../NoteDocuments/markup/MarkupPanel';
import { MarkupLayersTab } from '../../NoteDocuments/markup/MarkupLayersTab';
import { useMarkupMeasure } from '../../NoteDocuments/markup/useMarkupMeasure';
import { createMarkupDraftStore, useDocMarkup } from '../../NoteDocuments/markup/markupStore';
import { buildSheets, type BlankPaper, type Sheet } from '../../NoteDocuments/markup/markupSheets';
import { stampDefinition, type Markup, type MarkupAuthor, type MarkupTool } from '../../NoteDocuments/markup/markupTypes';
import { useMarkupDrawing, type MarkupStampChoice, type PolyControls } from '../../NoteDocuments/markup/useMarkupDrawing';
import { useSymbolPlacement } from '../../NoteDocuments/markup/useSymbolPlacement';
import { useMarkupEditing } from '../../NoteDocuments/markup/useMarkupEditing';
import { handleMarkupKeyDown, MARKUP_TOOL_KEYS } from '../../NoteDocuments/markup/markupKeyboard';
import { drawingBlankPages, drawingOpeningView, drawingPageInsert, impliedPagesToStore } from '../../NoteDocuments/markup/drawingPages';
import { SheetPage } from '../../NoteDocuments/sheet/SheetPage';
import { useSheetViewport } from '../../NoteDocuments/sheet/useSheetViewport';
import { useSheetBookmarks } from '../../NoteDocuments/sheet/useSheetBookmarks';
import { MIN_ZOOM, PAGE_PILL_CLEARANCE_PX } from '../../NoteDocuments/sheet/sheetLayout';
import viewerStyles from '../../NoteDocuments/PdfViewer.module.css';
import styles from './DrawingCanvas.module.css';
import { useSheetBackEntry } from './useSheetBackEntry';
import { DrawingPageSize } from './DrawingPageSize';

// The page a drawing note is drawn on: the PDF markup engine on blank pages, with no PDF anywhere
// (drawings-on-markup-plan.md). Everything here is the shared pieces PdfViewer.tsx was carved into,
// wired up for drawing instead of reading: the pen is out from the first frame, the tool bar never
// goes away, and the page is plain paper with nothing round it (white, until the fill bucket says otherwise).
//
// Simple or Advanced (drawingMode.ts). The mode only changes which tools are offered, never what's
// drawn: a drawing with symbols opened in Simple still shows them. Advanced reuses PDF markup's own
// pieces: the symbol pop-up, the Layers panel (no trade sets), measuring and scale, graph paper.

/** Simple mode's tools (the bar puts them in its own order). */
const SIMPLE_TOOLS: readonly MarkupTool[] = ['select', 'pen', 'highlighter', 'eraser', 'line', 'arrow', 'rect', 'ellipse', 'bucket', 'text'];
/** Advanced: everything PDF markup has but callouts, comments, stamps and Count circuits
 *  (drawings-on-markup-plan.md), plus the bucket. Calibrating is reached from the scale panel. */
const ADVANCED_TOOLS: readonly MarkupTool[] = [...SIMPLE_TOOLS, 'shape', 'cloud', 'move', 'symbol', 'wire', 'length', 'path', 'area'];

function toolKeysFor(tools: readonly MarkupTool[]): Record<string, MarkupTool | undefined> {
	const offered = new Set<MarkupTool>(tools);
	return {
		...Object.fromEntries(Object.entries(MARKUP_TOOL_KEYS).filter(([, tool]) => tool !== undefined && offered.has(tool))),
		// The bucket is drawings-only, so its key isn't in the shared map the PDF viewer reads.
		g: 'bucket',
	};
}
const SIMPLE_TOOL_KEYS = toolKeysFor(SIMPLE_TOOLS);
const ADVANCED_TOOL_KEYS = toolKeysFor(ADVANCED_TOOLS);
/** Simple adds plain pages only; Advanced adds graph paper too. */
const SIMPLE_PAPERS: readonly BlankPaper[] = ['plain'];
const ADVANCED_PAPERS: readonly BlankPaper[] = ['plain', 'graph'];
const NO_MARKUPS: readonly Markup[] = [];
const NO_TITLES: ReadonlyMap<number, string> = new Map();
/** Where the hidden-layer banner sits: under the floating undo/redo (.history: 12px down, 44px buttons) plus a gap. */
const HISTORY_CLEARANCE_PX = 12 + 44 + 8;
const noop = (): void => undefined;

type PageSize = { width: number; height: number };

export type DrawingCanvasProps = {
	noteId: string;
	doc: Y.Doc;
	readOnly: boolean;
	userId: string | null;
	isCoarsePointer: boolean;
	/** Advanced mode's tools (drawingMode.ts); otherwise Simple's. */
	advanced: boolean;
	/** Filled in here for the header: its Layers button, and closing the drawing with a sheet up. */
	controlsRef?: React.MutableRefObject<DrawingCanvasControls | null>;
	/** The Layers panel opened or closed, so the header's Layers button can show it. */
	onLayersOpenChange?: (open: boolean) => void;
};

export type DrawingCanvasControls = {
	toggleLayers: () => void;
	/** Runs `leave` (closing the drawing) once any phone sheet is closed and its Back entry gone (useSheetBackEntry). */
	beforeLeave: (leave: () => void) => void;
};

export function DrawingCanvas(props: DrawingCanvasProps): React.JSX.Element {
	const { noteId, doc, isCoarsePointer } = props;
	const { t } = useI18n();
	const canEdit = !props.readOnly;

	// The layer new markup lands on. A drawing in Simple mode only ever has Base, but the store and
	// the editing hook read it the same way the PDF viewer does.
	const activeLayerRef = React.useRef<string>(BASE_LAYER_ID);
	// Who's saving, stamped on every markup, so a collaborator who has hidden the layer gets told
	// who's drawing on it. Set once markupAuthor is worked out below.
	const markupEditorRef = React.useRef<MarkupAuthor | null>(null);
	const markup = useDocMarkup(doc, { canEdit, activeLayerRef, editorRef: markupEditorRef });
	const [markupPrefs, updateMarkupPrefs] = useMarkupPrefs('drawings');
	// Every page's colour: the note's drawingBackgroundColor, which the fill bucket sets (and Undo
	// takes back, markupStore.setPageColor). Read live, so a collaborator's change shows here too.
	const metadata = React.useMemo(() => doc.getMap<unknown>('metadata'), [doc]);
	const pageColor = React.useSyncExternalStore(
		React.useCallback((onChange: () => void) => {
			metadata.observe(onChange);
			return () => metadata.unobserve(onChange);
		}, [metadata]),
		() => readDrawingBackgroundColorFromMetadata(metadata),
	);
	// The pen the moment it opens, so a new drawing is ready to draw on. A phone also has the Hand,
	// which only moves the page: a drawing that already has something on it opens with that instead
	// (the opening view below), because a finger's first move there is to look around, not to draw.
	const [markupTool, setMarkupTool] = React.useState<MarkupTool | null>(canEdit ? 'pen' : null);
	const [handActive, setHandActive] = React.useState(false);
	/** What the page is doing: the Hand leaves it with no markup tool at all, so a drag just pans. */
	const activeTool = handActive ? null : markupTool;
	const markupToolRef = React.useRef(activeTool);
	markupToolRef.current = activeTool;
	/** Set once a tool (or the Hand) is picked, so the opening choice never overrides one. */
	const toolPickedRef = React.useRef(false);
	const spaceHeldRef = React.useRef(false);
	const [markupDraftStore] = React.useState(createMarkupDraftStore);
	const polyControlsRef = React.useRef<PolyControls | null>(null);
	const advanced = props.advanced;
	const offeredTools = advanced ? ADVANCED_TOOLS : SIMPLE_TOOLS;
	// Advanced measures exactly the way a print does (markup/useMarkupMeasure.tsx).
	const measuring = useMarkupMeasure({ tool: markupTool, toolRef: markupToolRef, setTool: setMarkupTool, polyControlsRef });
	const [layersOpen, setLayersOpen] = React.useState(false);
	const layersOpenRef = React.useRef(layersOpen);
	layersOpenRef.current = layersOpen;
	// Back to Simple: a tool it doesn't offer goes back to the pen, and the Layers panel closes. What
	// was drawn with Advanced tools stays on the page either way.
	React.useEffect(() => {
		if (advanced) return;
		setLayersOpen(false);
		setMarkupTool((current) => (current && !SIMPLE_TOOLS.includes(current) ? 'pen' : current));
	}, [advanced]);
	const rotateDragRef = React.useRef<(() => boolean) | null>(null);
	const thumbnailCacheRef = React.useRef<PdfThumbnailCache>(new Map());
	const [navigatorOpen, setNavigatorOpen] = React.useState(false);
	const [bookmarksOpen, setBookmarksOpen] = React.useState(false);
	/** The phone tool bar's open tray (MarkupPhoneBar). Held here so phone Back closes it like a sheet. */
	const [phoneTray, setPhoneTray] = React.useState<PhoneTray | null>(null);
	const navigatorOpenRef = React.useRef(navigatorOpen);
	navigatorOpenRef.current = navigatorOpen;
	const bookmarksOpenRef = React.useRef(bookmarksOpen);
	bookmarksOpenRef.current = bookmarksOpen;

	const markupLayers = useMarkupLayers({
		versionId: `drawing:${noteId}`,
		userId: props.userId,
		canEdit,
		markup,
		activeLayerRef,
		t,
		onPenColor: (color) => updateMarkupPrefs({ penColor: color, textColor: color }),
	});
	// A collaborator drawing on a layer you've hidden says so, as in PDF markup. In Simple mode too:
	// layers hidden in Advanced stay hidden there, and the banner's Show is then the only way back.
	const hiddenLayerNotices = useHiddenLayerNotices({
		visitKey: `drawing:${noteId}`,
		userId: props.userId,
		subscribeRemoteChanges: markup.subscribeRemoteChanges,
		layers: markupLayers,
	});

	// Blank pages draw nothing through the renderer, but the page component and the viewport share
	// its queue and budget, so there's one here as there is in the PDF viewer.
	const [pageRenderer] = React.useState(() => createPdfPageRenderer({
		getView: () => scrollerRef.current?.getBoundingClientRect() ?? null,
		budget: pdfRenderBudget(isCoarsePointer),
	}));

	const sheets = React.useMemo<readonly Sheet[]>(() => buildSheets([], drawingBlankPages(markup.blankPages)), [markup.blankPages]);
	const sheetSizeByPage = React.useMemo(
		() => new Map(sheets.map((sheet) => [sheet.page, { width: sheet.width, height: sheet.height }] as const)),
		[sheets],
	);
	const sheetIndexByPage = React.useMemo(() => new Map(sheets.map((sheet, index) => [sheet.page, index] as const)), [sheets]);
	const pageLabelByPage = React.useMemo(() => new Map(sheets.map((sheet, index) => [sheet.page, index + 1] as const)), [sheets]);
	const sheetsRef = React.useRef(sheets);
	sheetsRef.current = sheets;
	const sheetIndexByPageRef = React.useRef(sheetIndexByPage);
	sheetIndexByPageRef.current = sheetIndexByPage;
	const pageSizesRef = React.useRef<ReadonlyMap<number, PageSize>>(sheetSizeByPage);
	pageSizesRef.current = sheetSizeByPage;

	// A drawing always opens on its first page (the opening view below), so there's no reading
	// position to keep the way a document has.
	const readSavedPosition = React.useCallback(() => null, []);
	const {
		scrollerRef,
		pagesRef,
		bodyRef,
		scrollRoomRef,
		layoutRef,
		zoom,
		fitPageWidth,
		pageCssWidth,
		padding,
		gap,
		layout,
		pageCount,
		renderFrom,
		renderTo,
		currentPage,
		handleScroll,
		goToPage,
		captureBookmarkView,
		goToView,
		zoomAroundCenter,
	} = useSheetViewport({
		sheets,
		sheetIndexByPageRef,
		ready: markup.ready,
		pageRenderer,
		markupToolRef,
		spaceHeldRef,
		readSavedPosition,
		onSavePosition: noop,
	});

	const currentPageRef = React.useRef(currentPage);
	currentPageRef.current = currentPage;
	const {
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
		moveSelectionToLayer,
		setErasingMarkupIds,
		setMarqueeEnabled,
		setMarqueeRect,
		setPreviewMarkupId,
		setTextEdit,
		startTextEdit,
		textEdit,
		textEditRef,
		textEditorHandlers,
	} = useMarkupEditing({
		markup,
		layers: markupLayers,
		tool: activeTool,
		canEdit,
		clipboardSourceId: noteId,
		pageSizesRef,
		layoutRef,
		scrollerRef,
		currentPageRef,
		activeLayerRef,
		t,
	});

	// Open on what's drawn (drawingOpeningView): a phone zooms to it, a desktop scrolls to it at fit
	// width. A phone opens a drawing that has something on it with the Hand, so the first drag looks
	// around instead of drawing; an empty one keeps the pen. Once, when the page first has a size.
	const openedRef = React.useRef(false);
	React.useLayoutEffect(() => {
		if (openedRef.current || !markup.ready || fitPageWidth <= 0 || sheets.length === 0) return;
		openedRef.current = true;
		const view = drawingOpeningView(sheets, markup.items, isCoarsePointer);
		if (view) goToView(view);
		if (isCoarsePointer && canEdit && markup.items.length > 0 && !toolPickedRef.current) setHandActive(true);
	}, [canEdit, fitPageWidth, goToView, isCoarsePointer, markup.items, markup.ready, sheets]);

	const markupAuthor = React.useMemo<MarkupAuthor | null>(() => {
		const userId = props.userId;
		if (!userId) return null;
		return { id: userId, name: resolveKnownUserById(userId)?.name?.trim() ?? '' };
	}, [props.userId]);
	markupEditorRef.current = markupAuthor;

	// Stamps aren't in drawings, but the drawing hook takes one; this is the remembered default.
	const stampChoice = React.useMemo<MarkupStampChoice>(() => {
		const definition = stampDefinition(markupPrefs.stampPreset);
		return { preset: definition.preset, label: t(definition.labelKey), color: definition.color };
	}, [markupPrefs.stampPreset, t]);

	const { add: putMarkup, addMany: putMarkups, undo: markupUndo, redo: markupRedo, addBlankPage, removeBlankPage, resizeBlankPage } = markup;
	const selectMarkupTool = React.useCallback((tool: MarkupTool): void => {
		toolPickedRef.current = true;
		setHandActive(false);
		setMarkupTool(tool);
	}, []);
	const selectHand = React.useCallback((): void => {
		toolPickedRef.current = true;
		setHandActive(true);
	}, []);
	const drawingTool = canEdit && markup.ready ? activeTool : null;
	const { isHiddenMarkup } = markupLayers;
	const pickableMarkupItems = React.useMemo(() => markup.items.filter((item) => !isHiddenMarkup(item)), [isHiddenMarkup, markup.items]);

	// Symbols (Advanced): their placing preview and the Space turn. A Space tap with the select tool
	// turns what's selected (or being dragged) a quarter turn, in either mode, as in PDF markup.
	const symbolPlacement = useSymbolPlacement({
		scrollerRef,
		tool: drawingTool,
		symbolId: markupPrefs.symbolId,
		color: markupPrefs.penColor,
		items: markup.items,
		pageScales: markup.pageScales,
		pageSizesRef,
		spaceHeldRef,
		rotateDragRef,
		onRotateSelection: rotateSelectedMarkup,
	});

	// The Wire tool's Add rails: a pair in the clear part of the page in view (markup/useAddRails.ts).
	const addRails = useAddRails({
		scrollerRef,
		sizeOf: (page) => sheetSizeByPage.get(page),
		items: pickableMarkupItems,
		color: markupPrefs.penColor,
		penWidth: markupPrefs.penWidth,
		add: markup.add,
		onPlaced: (id) => {
			selectMarkupTool('select');
			selectOnlyMarkup(id);
		},
	});

	useMarkupDrawing({
		scrollerRef,
		tool: drawingTool,
		symbolRotation: symbolPlacement.rotation,
		rotateDragRef,
		style: styleForTool(markupPrefs, markupTool),
		textStyle: { color: markupPrefs.textColor, fontSize: markupPrefs.textSize },
		cloudShape: markupPrefs.cloudShape,
		shapeKind: markupPrefs.shapeKind,
		wireStraight: markupPrefs.wireStraight,
		stamp: stampChoice,
		symbolId: markupPrefs.symbolId,
		pageScales: markup.pageScales,
		bucketFill: markupPrefs.bucketFill,
		// The bucket on empty page colours the page; "no fill" there is plain white again.
		onFillPage: (color) => markup.setPageColor(color ?? DEFAULT_DRAWING_BACKGROUND),
		// No comments and no measuring in a drawing: their tools aren't offered.
		onPlaceComment: noop,
		onOpenComment: noop,
		author: markupAuthor,
		pageSizes: sheetSizeByPage,
		items: markupLayers.editableItems,
		selectedId: selectedMarkupId,
		selectedIds: selectedMarkupIds,
		marqueeEnabled,
		pickableItems: pickableMarkupItems,
		onPickLayerOf: markupLayers.focusLayerOf,
		editingText: textEdit !== null,
		draftStore: markupDraftStore,
		spaceHeldRef,
		onCommit: putMarkup,
		onEraseProgress: setErasingMarkupIds,
		onEraseCommit: handleEraseCommit,
		onSelect: selectOnlyMarkup,
		onSelectMany: selectManyMarkups,
		onMarquee: setMarqueeRect,
		onPreview: setPreviewMarkupId,
		onPreviewMany: handleGroupPreview,
		onUpdate: putMarkup,
		onUpdateMany: putMarkups,
		onStartText: startTextEdit,
		onCommitText: commitTextEdit,
		onCalibrate: measuring.handleCalibrate,
		calibrationStore: measuring.calibrationStore,
		onPolyChange: measuring.setPolyPoints,
		polyControlsRef,
	});

	const closeNavigator = React.useCallback((): void => setNavigatorOpen(false), []);

	// ── Pages ───────────────────────────────────────────────────────────────

	// A new page goes in after the one it was asked for from, the same size, and the view follows
	// it there once it's laid out. The first page is stored alongside the second (drawingPages.ts).
	const pendingPageRef = React.useRef<number | null>(null);
	const blankPagesRef = React.useRef(markup.blankPages);
	blankPagesRef.current = markup.blankPages;
	const addPageAfter = React.useCallback((sheetPage: number, paper: BlankPaper): void => {
		const sheet = sheetsRef.current.find((entry) => entry.page === sheetPage);
		if (!sheet) return;
		const insert = drawingPageInsert(blankPagesRef.current, sheetPage);
		pendingPageRef.current = addBlankPage({
			after: 0,
			width: sheet.width,
			height: sheet.height,
			paper,
			createdAt: insert.createdAt,
			alsoStore: insert.alsoStore,
		});
	}, [addBlankPage]);
	React.useLayoutEffect(() => {
		const page = pendingPageRef.current;
		if (page === null || !sheetIndexByPage.has(page)) return;
		pendingPageRef.current = null;
		goToPage(page);
	}, [goToPage, sheetIndexByPage]);

	const handleSelectPage = React.useCallback((pageNumber: number): void => {
		goToPage(pageNumber);
		// On a phone the panel covers half the page you just jumped to.
		if (isCoarsePointer) closeNavigator();
	}, [closeNavigator, goToPage, isCoarsePointer]);

	const { addBookmark, renameBookmark, deleteBookmark, closeBookmarks, openBookmark, openOutlinePage } = useSheetBookmarks({
		markup,
		captureBookmarkView,
		goToView,
		goToPage,
		pageNames: markup.pageNames,
		author: markupAuthor,
		t,
		setBookmarksOpen,
	});

	// ── Keys ────────────────────────────────────────────────────────────────

	// The markup keys, always: the tool bar never goes away here. Escape closes a page or bookmark
	// panel; with nothing to close it does nothing (the editor's Done button closes the drawing).
	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			const tool = markupToolRef.current;
			if (!tool) return;
			handleMarkupKeyDown(event, {
				tool,
				poly: polyControlsRef.current,
				cancelCalibration: () => measuring.closeScalePanelRef.current(),
				typingNote: Boolean(textEditRef.current),
				commitText: () => commitTextEditRef.current(),
				selectionSize: selectedMarkupIdsRef.current.size,
				singleSelection: Boolean(selectedMarkupIdRef.current),
				clearSelection: () => selectOnlyMarkup(null),
				closePanel: () => {
					if (layersOpenRef.current) {
						setLayersOpen(false);
						return true;
					}
					if (bookmarksOpenRef.current) {
						setBookmarksOpen(false);
						return true;
					}
					if (navigatorOpenRef.current) {
						setNavigatorOpen(false);
						return true;
					}
					return false;
				},
				leaveMarkup: noop,
				undo: markupUndo,
				redo: markupRedo,
				selectAll: selectAllOnCurrentPage,
				copy: copySelectedMarkup,
				cut: cutSelectedMarkup,
				paste: pasteMarkup,
				deleteSelection: deleteSelectedMarkup,
				nudge: nudgeSelectedMarkup,
				restack: restackSelection,
				selectTool: selectMarkupTool,
				toolKeys: advanced ? ADVANCED_TOOL_KEYS : SIMPLE_TOOL_KEYS,
			});
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [advanced, measuring.closeScalePanelRef, commitTextEditRef, copySelectedMarkup, cutSelectedMarkup, deleteSelectedMarkup, markupRedo, markupUndo, nudgeSelectedMarkup, pasteMarkup, restackSelection, selectAllOnCurrentPage, selectMarkupTool, selectOnlyMarkup, selectedMarkupIdRef, selectedMarkupIdsRef, textEditRef]);

	// ── Render ──────────────────────────────────────────────────────────────

	const styleControls = markupStyleControls({ tool: activeTool, selectedMarkup, textEdit, prefs: markupPrefs, pendingCommentColor: null });
	const handleMarkupStyleChange = (patch: MarkupStylePatch): void => changeMarkupStyle(patch, {
		tool: activeTool,
		selectedMarkup,
		putMarkup,
		updatePrefs: updateMarkupPrefs,
		textEditRef,
		setTextEdit,
	});

	const measureBits = measuring.toolbarProps({
		currentPage,
		pageScales: markup.pageScales,
		setPageScale: markup.setPageScale,
		placement: isCoarsePointer ? 'bottom' : 'top',
		t,
	});
	const openLayers = (): void => {
		// On a phone the page panel and the Layers sheet would cover each other.
		if (isCoarsePointer) setNavigatorOpen(false);
		setLayersOpen(true);
	};

	// Phone Back closes whichever sheet is up (Layers, pages, bookmarks) instead of the drawing.
	const sheetUp = navigatorOpen || bookmarksOpen || (advanced && layersOpen) || phoneTray !== null;
	const sheetBack = useSheetBackEntry(isCoarsePointer, sheetUp, () => {
		setLayersOpen(false);
		setBookmarksOpen(false);
		setNavigatorOpen(false);
		setPhoneTray(null);
	});
	// One thing up at a time: a sheet opening over a tray puts the tray away.
	const otherSheetUp = navigatorOpen || bookmarksOpen || (advanced && layersOpen);
	React.useEffect(() => {
		if (otherSheetUp) setPhoneTray(null);
	}, [otherSheetUp]);
	const { onLayersOpenChange } = props;
	React.useEffect(() => {
		onLayersOpenChange?.(advanced && layersOpen);
	}, [advanced, layersOpen, onLayersOpenChange]);
	if (props.controlsRef) {
		props.controlsRef.current = {
			toggleLayers: () => {
				if (layersOpenRef.current) setLayersOpen(false);
				else openLayers();
			},
			beforeLeave: sheetBack.beforeLeave,
		};
	}
	const toolbarProps: MarkupToolbarProps | null = canEdit && markupTool ? {
		measure: measureBits.measure,
		panel: measureBits.panel,
		placement: isCoarsePointer ? 'bottom' : 'top',
		tool: markupTool,
		hand: isCoarsePointer ? { active: handActive, onSelect: selectHand } : undefined,
		tools: offeredTools,
		hideUndoRedo: true,
		styleControls,
		cloudShape: markupPrefs.cloudShape,
		stampPreset: markupPrefs.stampPreset,
		onCloudShapeChange: (cloudShape) => updateMarkupPrefs({ cloudShape }),
		// Selected rails' Renumber: every wire on that page numbered afresh, as one Undo step.
		onRenumberWires: () => {
			if (!selectedMarkup) return;
			const renumbered = renumberWires(markup.items, selectedMarkup.page, Date.now());
			if (renumbered.length > 0) markup.addMany(renumbered);
		},
		wires: { straight: markupPrefs.wireStraight, onStraightChange: (wireStraight) => updateMarkupPrefs({ wireStraight }), onAddRails: addRails },
		shapes: {
			kind: markupPrefs.shapeKind,
			onKindChange: (shapeKind) => updateMarkupPrefs({ shapeKind }),
			polyPoints: measuring.polyPoints,
			onFinishPoly: () => polyControlsRef.current?.finish(),
			onUndoPolyPoint: () => polyControlsRef.current?.undoPoint(),
		},
		onStampPresetChange: (stampPreset) => updateMarkupPrefs({ stampPreset }),
		symbolId: markupPrefs.symbolId,
		recentSymbols: markupPrefs.recentSymbols,
		symbolRotation: symbolPlacement.rotation,
		onRotateSymbol: symbolPlacement.canRotate ? symbolPlacement.rotate : null,
		onSymbolChange: (symbolId) => updateMarkupPrefs({
			symbolId,
			recentSymbols: [symbolId, ...markupPrefs.recentSymbols.filter((id) => id !== symbolId)].slice(0, MAX_RECENT_SYMBOLS),
		}),
		canRotate: canRotateSelection,
		onRotateSelection: rotateSelectedMarkup,
		onRestack: restackSelection,
		hasSelection: markupTool === 'select' && selectedMarkupIds.size > 0,
		canCopy: activeTool === 'select' && selectionHasCopyable,
		canUndo: markup.canUndo,
		canRedo: markup.canRedo,
		isCoarsePointer,
		t,
		onToolChange: selectMarkupTool,
		onStyleChange: handleMarkupStyleChange,
		onDeleteSelection: deleteSelectedMarkup,
		marqueeEnabled,
		onMarqueeEnabledChange: setMarqueeEnabled,
		canPaste: clipboardReady,
		onCut: cutSelectedMarkup,
		onCopy: copySelectedMarkup,
		onPaste: pasteMarkup,
		onUndo: markupUndo,
		onRedo: markupRedo,
		// Layers are Advanced-only: the chip is the way into them, as in PDF markup.
		layers: advanced ? {
			entries: markupLayers.entries,
			activeId: markupLayers.view.active,
			onOpen: openLayers,
			onMoveSelection: moveSelectionToLayer,
			hiddenCount: markupLayers.hiddenLayerIds.size,
			pulse: hiddenLayerNotices.pulse,
		} : null,
	} : null;
	// A phone gets one row that fits, with trays; a desktop gets the whole bar laid out.
	const toolbar = toolbarProps ? (
		isCoarsePointer
			? <MarkupPhoneBar {...toolbarProps} tray={phoneTray} onTrayChange={setPhoneTray} onClearSelection={() => selectOnlyMarkup(null)} />
			: <MarkupToolbar {...toolbarProps} />
	) : null;

	const layersPanel = advanced && layersOpen ? (
		<MarkupLayersPanel variant={isCoarsePointer ? 'sheet' : 'side'} t={t} onClose={() => setLayersOpen(false)}>
			<MarkupLayersTab t={t} canEdit={canEdit} layers={markupLayers} tradeSets={false} />
		</MarkupLayersPanel>
	) : null;

	// Advanced: the page you're on can change size. Resizing the implied first page stores it.
	const currentSheet = sheets[Math.min(sheets.length, Math.max(1, currentPage)) - 1] ?? null;
	const currentSheetPage = currentSheet?.page ?? null;
	const currentSheetMarkups = React.useMemo(
		() => (currentSheetPage === null ? [] : markup.items.filter((item) => item.page === currentSheetPage)),
		[currentSheetPage, markup.items],
	);
	const resizeCurrentPage = React.useCallback((width: number, height: number): void => {
		if (currentSheetPage === null) return;
		resizeBlankPage({ page: currentSheetPage, width, height, alsoStore: impliedPagesToStore(blankPagesRef.current) });
	}, [currentSheetPage, resizeBlankPage]);
	const pageSizeControls = advanced && canEdit && currentSheet ? (
		<DrawingPageSize t={t} sheet={currentSheet} position={currentPage} markups={currentSheetMarkups} onResize={resizeCurrentPage} />
	) : null;

	const pageNavigator = navigatorOpen ? (
		<PdfPageNavigator
			pdf={null}
			sheets={sheets}
			onAddBlankPage={canEdit ? addPageAfter : undefined}
			addPapers={advanced ? ADVANCED_PAPERS : SIMPLE_PAPERS}
			// A drawing keeps at least one page.
			onRemoveBlankPage={canEdit && sheets.length > 1 ? removeBlankPage : undefined}
			currentPageControls={pageSizeControls}
			currentPage={currentPage}
			variant={isCoarsePointer ? 'sheet' : 'side'}
			cache={thumbnailCacheRef.current}
			t={t}
			pageNames={markup.pageNames}
			outlineTitles={NO_TITLES}
			canRename={canEdit}
			onRenamePage={markup.setPageName}
			onSelectPage={handleSelectPage}
			onClose={closeNavigator}
		/>
	) : null;

	const bookmarksPanel = bookmarksOpen
		? (variant: 'popover' | 'sheet'): React.JSX.Element => (
			<PdfBookmarksPanel
				variant={variant}
				t={t}
				bookmarks={markup.bookmarks}
				pageNames={markup.pageNames}
				pageLabels={pageLabelByPage}
				currentPage={currentPage}
				canEdit={canEdit}
				outline={null}
				onAdd={addBookmark}
				onOpen={openBookmark}
				onRename={renameBookmark}
				onRemove={deleteBookmark}
				onOpenPage={openOutlinePage}
				onClose={closeBookmarks}
			/>
		)
		: null;

	const sheetOpen = isCoarsePointer && (navigatorOpen || bookmarksOpen || Boolean(layersPanel));

	return (
		<div className={styles.root} data-drawing-canvas="">
			{!isCoarsePointer ? toolbar : null}
			{markupNotice ? <p className={viewerStyles.markupNotice} role="status">{markupNotice}</p> : null}
			<div
				ref={bodyRef}
				className={viewerStyles.body}
				data-pages-panel={!isCoarsePointer && pageNavigator ? '' : undefined}
				data-markup-panel={!isCoarsePointer && layersPanel ? '' : undefined}
			>
				{!isCoarsePointer ? pageNavigator : null}
				{hiddenLayerNotices.notice ? (
					<HiddenLayerBanner
						notice={hiddenLayerNotices.notice}
						t={t}
						onShow={hiddenLayerNotices.show}
						onDismiss={hiddenLayerNotices.dismiss}
						// Below the floating undo and redo (12px down, 44px tall, then a gap), which a phone's
						// full-width banner would otherwise cover.
						top={canEdit ? HISTORY_CLEARANCE_PX : undefined}
					/>
				) : null}
				<div className={styles.stage}>
					<div ref={scrollerRef} className={viewerStyles.scroller} data-drawing-scroller="" onScroll={handleScroll}>
						{markup.ready && fitPageWidth > 0 ? (
							<div
								ref={pagesRef}
								className={viewerStyles.pages}
								style={{
									width: pageCssWidth + padding * 2,
									padding: `${padding}px ${padding}px ${padding + (isCoarsePointer ? PAGE_PILL_CLEARANCE_PX : 0)}px`,
									gap,
									'--pdf-pages-width': `${pageCssWidth + padding * 2}px`,
								} as React.CSSProperties}
							>
								{sheets.map((sheet, index) => (
									<SheetPage
										key={sheet.page}
										pdf={null}
										pageNumber={sheet.page}
										pdfPage={null}
										paper={sheet.blank ? sheet.blank.paper : null}
										pageColor={pageColor}
										cssWidth={pageCssWidth}
										cssHeight={layout.heights[index]}
										shouldRender={index >= renderFrom && index <= renderTo}
										redrawToken={0}
										pageWidth={sheet.width}
										pageHeight={sheet.height}
										markups={markupsByPage.get(sheet.page) ?? NO_MARKUPS}
										layerPaint={markupLayers.paint}
										activeLayerOpacity={markupLayers.activeOpacity}
										draftStore={markupDraftStore}
										showWireTerminals={drawingTool === 'wire'}
										selectedMarkup={selectedMarkup && selectedMarkup.page === sheet.page && previewMarkupId !== selectedMarkup.id ? selectedMarkup : null}
										groupSelection={groupSelectionByPage.get(sheet.page) ?? NO_MARKUPS}
										groupDraftStore={groupDraftStore}
										marquee={marqueeRect && marqueeRect.page === sheet.page ? marqueeRect : null}
										textEdit={textEdit && textEdit.markup.page === sheet.page ? textEdit.markup : null}
										textEditor={textEditorHandlers}
										ghostStore={symbolPlacement.ghostStore}
										calibrationStore={measuring.calibrationStore}
										scrollerRef={scrollerRef}
										renderer={pageRenderer}
									/>
								))}
							</div>
						) : null}
						{/* Scroll room for holding the pages still (useSheetViewport's chrome effect sizes it). */}
						<div ref={scrollRoomRef} aria-hidden="true" />
					</div>
					{canEdit ? (
						<div className={styles.history}>
							<button
								type="button"
								className={styles.floatingButton}
								onClick={markupUndo}
								disabled={!markup.canUndo}
								aria-label={t('documents.markupUndo')}
								title={isCoarsePointer ? undefined : `${t('documents.markupUndo')} (Ctrl+Z)`}
							>
								<FontAwesomeIcon icon={faRotateLeft} />
							</button>
							<button
								type="button"
								className={styles.floatingButton}
								onClick={markupRedo}
								disabled={!markup.canRedo}
								aria-label={t('documents.markupRedo')}
								title={isCoarsePointer ? undefined : `${t('documents.markupRedo')} (Ctrl+Y)`}
							>
								<FontAwesomeIcon icon={faRotateRight} />
							</button>
						</div>
					) : null}
					{!isCoarsePointer && bookmarksPanel ? <div className={styles.bookmarksAnchor}>{bookmarksPanel('popover')}</div> : null}
					{markup.ready && !sheetOpen ? (
						<div className={styles.pagePill}>
							<button
								type="button"
								className={viewerStyles.pagePillButton}
								onClick={() => setNavigatorOpen((open) => !open)}
								aria-label={`${t('documents.pagesPanel')}: ${t('documents.pageLabel')} ${currentPage} / ${pageCount}`}
								aria-expanded={navigatorOpen}
							>
								<FontAwesomeIcon icon={faTableColumns} />
								<span>{currentPage} / {pageCount}</span>
							</button>
							<span className={viewerStyles.pagePillDivider} aria-hidden="true" />
							<button
								type="button"
								className={viewerStyles.pagePillButton}
								onClick={() => setBookmarksOpen((open) => !open)}
								aria-label={t('documents.bookmarks')}
								aria-expanded={bookmarksOpen}
								{...{ [BOOKMARKS_TOGGLE_ATTRIBUTE]: '' }}
							>
								<FontAwesomeIcon icon={faBookmark} />
							</button>
							{zoom > MIN_ZOOM + 0.001 ? (
								<>
									<span className={viewerStyles.pagePillDivider} aria-hidden="true" />
									<button
										type="button"
										className={viewerStyles.pagePillButton}
										onClick={() => zoomAroundCenter(MIN_ZOOM)}
										aria-label={t('documents.zoomReset')}
									>
										{Math.round(zoom * 100)}%
									</button>
								</>
							) : null}
						</div>
					) : null}
				</div>
				{/* Desktop: Layers on the right, where the PDF viewer keeps its markup panel. */}
				{!isCoarsePointer ? layersPanel : null}
				{isCoarsePointer && layersPanel ? (
					<div
						className={viewerStyles.sheetBackdrop}
						onClick={(event) => {
							if (event.target === event.currentTarget) setLayersOpen(false);
						}}
					>
						{layersPanel}
					</div>
				) : null}
				{isCoarsePointer && pageNavigator ? (
					<div
						className={viewerStyles.sheetBackdrop}
						onClick={(event) => {
							if (event.target === event.currentTarget) closeNavigator();
						}}
					>
						{pageNavigator}
					</div>
				) : null}
				{isCoarsePointer && bookmarksPanel ? (
					<div
						className={viewerStyles.sheetBackdrop}
						onClick={(event) => {
							if (event.target === event.currentTarget) closeBookmarks();
						}}
					>
						{bookmarksPanel('sheet')}
					</div>
				) : null}
			</div>
			{isCoarsePointer ? toolbar : null}
		</div>
	);
}
