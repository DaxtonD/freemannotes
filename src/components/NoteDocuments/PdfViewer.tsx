import React from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faArrowsRotate, faBookmark, faChevronDown, faChevronUp, faCloud, faCloudArrowUp, faCommentDots, faLayerGroup, faTriangleExclamation, faMagnifyingGlass, faMagnifyingGlassMinus, faMagnifyingGlassPlus, faPen, faTableColumns, faXmark } from '@fortawesome/free-solid-svg-icons';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { NoteDocumentRecord } from '../../core/noteDocumentApi';
import { resolveNoteDocumentViewBlob } from '../../core/noteDocumentStore';
import { DocumentShareMenu } from './DocumentShareMenu';
import { useLiveDocumentName } from './useLiveDocumentName';
import { readPdfViewerPosition, writePdfViewerPosition } from '../../core/pdfViewerPositions';
import { useI18n } from '../../core/i18n';
import { useBodyScrollLock } from '../../core/useBodyScrollLock';
import { PdfPageNavigator, type PdfThumbnailCache } from './PdfPageNavigator';
import { createPdfPageRenderer, pdfRenderBudget, type PdfPageRenderer, type PdfRenderTask } from './pdfPageRenderer';
import { PdfBookmarksPanel } from './PdfBookmarksPanel';
import { outlineTitlesByPage, readPdfOutline, withOutlineTitles, type PdfOutlineEntry } from './pdfOutline';
import { defaultBookmarkName, viewFromRects, zoomForView, type BookmarkView, type PdfBookmark } from './markup/markupBookmarks';
import {
	EMPTY_PDF_PAGE_TEXT,
	buildOcrPageText,
	findMatchesOnPage,
	foldSearchQuery,
	readPdfPageText,
	type PdfPageHighlight,
	type PdfPageText,
	type PdfSearchMatch,
} from './pdfTextSearch';
import { fetchNoteDocumentOcrLayout, type NoteDocumentOcrLayout } from '../../core/noteDocumentApi';
import {
	MarkupCalibrationLayer,
	MarkupDraftLayer,
	MarkupGroupPreviewLayer,
	MarkupGroupSelectionLayer,
	MarkupLayer,
	MarkupMarqueeLayer,
	MarkupPinLayer,
	MarkupSelectionLayer,
	MarkupTextEditor,
	MarkupTextLayer,
	type LayerPaint,
	type MarkupTextEditorHandlers,
} from './markup/MarkupLayer';
import { BASE_LAYER_ID, layerOf, sortByLayer, withLayer } from './markup/markupLayers';
import { useMarkupLayers } from './markup/useMarkupLayers';
import { MarkupLayersTab } from './markup/MarkupLayersTab';
import { scaleLabel, type MeasureContext } from './markup/markupMeasure';
import { MarkupScalePanel } from './markup/MarkupScalePanel';
import { MarkupToolbar, type MarkupStyleControls } from './markup/MarkupToolbar';
import { calloutStrokeWidth, clampMoveToPage, fitStampWidth, markupBounds, markupsBounds, rotateSymbol, roundUnit, translateMarkup } from './markup/markupGeometry';
import { copyableMarkups, prepareMarkupPaste, readMarkupClipboard, writeMarkupClipboard } from './markup/markupClipboard';
import { MarkupPanel, type MarkupPanelTab } from './markup/MarkupPanel';
import { MAX_RECENT_SYMBOLS, styleForTool, useMarkupPrefs } from './markup/markupPrefs';
import { createMarkupDraftStore, createMarkupGroupDraftStore, usePdfMarkup, type MarkupDraftStore, type MarkupGroupDraftStore } from './markup/markupStore';
import {
	buildSheets,
	GRAPH_MAJOR_COLOR,
	GRAPH_MAJOR_EVERY,
	GRAPH_MAJOR_WIDTH,
	GRAPH_MINOR_COLOR,
	GRAPH_MINOR_WIDTH,
	GRAPH_SQUARE_UNITS,
	type BlankPaper,
	type Sheet,
} from './markup/markupSheets';
import { applyMatrix, fitMatrix, OVERLAY_TINTS, overlayOpacity } from './markup/markupOverlays';
import { useOverlayAlign, type OverlayAlignMarks as OverlayAlignMarksData } from './markup/useOverlayAlign';
import { OverlayAlignGuide } from './markup/OverlayAlignGuide';
import { CircuitCountCard, type CountTablesInput } from './markup/CircuitCountCard';
import { countTableSize, currentCircuitColors, hasCircuitLines } from './markup/circuitColors';
import { useCircuitCount, type CountPageLabels } from './markup/useCircuitCount';
import { findCircuitLabels } from './markup/circuitCount';
import { OverlayAlignMarks } from './markup/OverlayAlignMarks';
import { useSymbolPlacement } from './markup/useSymbolPlacement';
import { overlaySourceLabel, SheetOverlayRows } from './markup/SheetOverlayRows';
import { OverlaySetupPanel } from './markup/OverlaySetupPanel';
import { useOverlaySetup } from './markup/useOverlaySetup';
import { SheetOverlayLayer, type VisibleOverlay } from './markup/SheetOverlayLayer';
import { useOverlayView } from './markup/useOverlayView';
import { createMarkupId, stampDefinition, type CommentMarkup, type Markup, type MarkupAuthor, type MarkupTool, type TypedMarkup } from './markup/markupTypes';
import { useMarkupDrawing, type MarkupStampChoice, type MarqueeRect, type PolyControls } from './markup/useMarkupDrawing';
import { resolveKnownUserById } from '../../core/userIdentityCache';
import { useDocumentManager } from '../../core/DocumentManagerContext';
import styles from './PdfViewer.module.css';

// This whole module is lazy-loaded from DocumentsPanel, so pdf.js (and its ~1 MB worker)
// only downloads the first time someone actually opens a PDF.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfViewerProps = {
	document: NoteDocumentRecord;
	/** Scopes the remembered reading position to this login. */
	authUserId?: string | null;
	/** Editors can mark up; everyone else sees the markup read-only (D4). */
	canEdit?: boolean;
	onClose: () => void;
	onDownload: (document: NoteDocumentRecord) => void;
	/**
	 * Opened from a search result: the viewer starts with its own search on this text, which jumps to
	 * the first hit from the page you'd be on — the same behaviour as typing it into the search box.
	 */
	initialSearch?: string;
};

type PageSize = { width: number; height: number };

type LoadState =
	| { status: 'loading' }
	| { status: 'ready'; pdf: PDFDocumentProxy; pageSizes: PageSize[] }
	| { status: 'error'; reason: 'offline' | 'password' | 'failed' };

// Gap and padding scale with the zoom, so the whole page stack scales as one piece. That's
// what lets a pinch be an exact transform: every point on the stack moves by the same factor.
const PAGE_GAP_PX = 12;
const PAGES_PADDING_PX = 12;
// Fit-to-width fills the viewer, but never past this many screen pixels per PDF point (about 150%
// of printed size). A 36" plan fills a big monitor; a letter page stops at a comfortable reading
// size instead of stretching to 2500px of giant text. Zooming in still goes as far as it ever did.
const MAX_FIT_PX_PER_POINT = 2;
// Phones: room under the last page so the floating page pill never sits on top of its bottom edge.
const PAGE_PILL_CLEARANCE_PX = 56;
const MIN_ZOOM = 1;
// How far you can zoom in: at least 5×, and on a big sheet far enough that one PDF point (1/72")
// is MAX_ZOOM_PX_PER_POINT screen pixels, so a 1" scale bar on a 36" plan can be picked out exactly.
const MIN_MAX_ZOOM = 5;
const MAX_ZOOM_LIMIT = 64;
const MAX_ZOOM_PX_PER_POINT = 10;
const ZOOM_BUTTON_STEP = 1.25;
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_WINDOW_MS = 300;
const TAP_SLOP_PX = 24;
const ZOOM_ANIMATION_MS = 180;
const WHEEL_ZOOM_COMMIT_DELAY_MS = 160;
/** The most one wheel event can zoom: a mouse notch is one 15% step. */
const WHEEL_ZOOM_MAX_STEP = 1.15;
const ARROW_KEY_SCROLL_PX = 60;
const POSITION_SAVE_DELAY_MS = 500;
// Each page's backing canvas is capped (renderer.maxCanvasPixels, pdfPageRenderer.ts): canvas
// memory is 4 bytes a pixel, and mobile browsers kill the tab well before desktop ones would.
// Zoomed in past that cap, the on-screen part of a page is redrawn sharp once scrolling has been
// still this long, with this share of the view added on each side so small pans stay sharp.
const DETAIL_SETTLE_MS = 150;
const DETAIL_MARGIN = 0.25;
// Shared with the photo viewer: the editor's attachment sheet ignores its own swipe gestures
// while a full-screen viewer is open.
const VIEWER_BODY_FLAG = 'freemannotesNoteImageViewerOpen';
// App pauses background refreshes while a document viewer is open (see App.tsx).
const DOCUMENT_VIEWER_STATE_EVENT = 'freemannotes:document-viewer-state';
const SEARCH_DEBOUNCE_MS = 220;
// Searching for "e" in a 400-page manual is not a thing anyone needs every hit of.
const MAX_SEARCH_MATCHES = 2000;
// Redraw the "n / N" count at most this often while pages are still being read.
const TEXT_READ_FLUSH_MS = 150;

type SearchState = {
	needle: string;
	matches: PdfSearchMatch[];
	/** Pages already searched for this needle; later pages get searched as their text arrives. */
	searchedPages: number;
	hasText: boolean;
};

const EMPTY_SEARCH: SearchState = { needle: '', matches: [], searchedPages: 0, hasText: false };

const NO_MARKUP_IDS: ReadonlySet<string> = new Set();
const NO_MARKUPS: readonly Markup[] = [];
const NO_SHEETS: readonly Sheet[] = [];
const NO_OVERLAYS: readonly VisibleOverlay[] = [];

/**
 * Graph paper for a blank page, as CSS: quarter-inch squares (in page units, so they zoom with the
 * page), every fourth line heavier. The PDF export draws the same grid (markupSheets.graphLines).
 */
function graphPaperStyle(cssWidth: number, pageWidth: number): React.CSSProperties {
	const pxPerUnit = pageWidth > 0 ? cssWidth / pageWidth : 1;
	const square = GRAPH_SQUARE_UNITS * pxPerUnit;
	const major = square * GRAPH_MAJOR_EVERY;
	const thin = Math.max(0.5, GRAPH_MINOR_WIDTH * pxPerUnit);
	const thick = Math.max(1, GRAPH_MAJOR_WIDTH * pxPerUnit);
	const line = (direction: string, color: string, width: number): string => `linear-gradient(to ${direction}, ${color} ${width}px, transparent ${width}px)`;
	return {
		backgroundColor: '#ffffff',
		backgroundImage: [line('right', GRAPH_MAJOR_COLOR, thick), line('bottom', GRAPH_MAJOR_COLOR, thick), line('right', GRAPH_MINOR_COLOR, thin), line('bottom', GRAPH_MINOR_COLOR, thin)].join(', '),
		backgroundSize: `${major}px ${major}px, ${major}px ${major}px, ${square}px ${square}px, ${square}px ${square}px`,
	};
}
// Desktop tool shortcuts while marking up (shown in the tool tooltips).
const MARKUP_TOOL_KEYS: Record<string, MarkupTool | undefined> = {
	v: 'select',
	u: 'count',
	p: 'pen',
	h: 'highlighter',
	e: 'eraser',
	l: 'line',
	a: 'arrow',
	r: 'rect',
	o: 'ellipse',
	t: 'text',
	c: 'cloud',
	k: 'callout',
	m: 'move',
	s: 'stamp',
	y: 'symbol',
	n: 'comment',
	d: 'length',
	w: 'path',
	q: 'area',
};
// The tools that show the page's scale in the options row.
const MEASURE_TOOLS: ReadonlySet<MarkupTool> = new Set<MarkupTool>(['length', 'path', 'area', 'calibrate']);
const MARKUP_NUDGE: Record<string, [number, number] | undefined> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

function clampZoom(value: number, maxZoom: number): number {
	return Math.min(maxZoom, Math.max(MIN_ZOOM, value));
}

/** A piece of a page, in fractions of its width and height, so it means the same at any zoom. */
type PageRegion = { left: number; top: number; right: number; bottom: number };

/** The part of a page inside the scroller's view, grown by `margin` (a share of the view) each side. Null when none of it is. */
function regionOnScreen(host: HTMLElement, scroller: HTMLElement, margin: number): PageRegion | null {
	const pageRect = host.getBoundingClientRect();
	const viewRect = scroller.getBoundingClientRect();
	if (pageRect.width <= 0 || pageRect.height <= 0) return null;
	const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
	const marginX = viewRect.width * margin;
	const marginY = viewRect.height * margin;
	const region = {
		left: clamp01((viewRect.left - marginX - pageRect.left) / pageRect.width),
		right: clamp01((viewRect.right + marginX - pageRect.left) / pageRect.width),
		top: clamp01((viewRect.top - marginY - pageRect.top) / pageRect.height),
		bottom: clamp01((viewRect.bottom + marginY - pageRect.top) / pageRect.height),
	};
	return region.right > region.left && region.bottom > region.top ? region : null;
}

function regionCovers(outer: PageRegion, inner: PageRegion): boolean {
	return outer.left <= inner.left && outer.right >= inner.right && outer.top <= inner.top && outer.bottom >= inner.bottom;
}

type VisiblePages = { first: number; last: number; current: number };

/** Which pages a scroll position shows (0-based first and last), and the page counter's page (1-based). */
function visiblePagesAt(layout: PageLayout, top: number, height: number): VisiblePages {
	if (layout.offsets.length === 0) return { first: 0, last: 0, current: 0 };
	return {
		first: findLastAtOrBefore(layout.offsets, top),
		last: findLastAtOrBefore(layout.offsets, top + height),
		// The page counter follows whichever page covers the upper part of the screen.
		current: findLastAtOrBefore(layout.offsets, top + height * 0.35) + 1,
	};
}

type PdfPageProps = {
	pdf: PDFDocumentProxy;
	/** Its page number in the markup (the PDF's page number, or a blank page's own). */
	pageNumber: number;
	/** The PDF page to draw on it; null for a blank page added in the markup. */
	pdfPage: number | null;
	/** A blank page's paper. */
	paper: BlankPaper | null;
	/** Other pages of this PDF laid over this one, that this device shows (markupOverlays.ts). */
	overlays: readonly VisibleOverlay[];
	/** Set on the one page an overlay is being lined up on: its picks so far (useOverlayAlign.ts). */
	alignMarks: OverlayAlignMarksData | null;
	cssWidth: number;
	cssHeight: number;
	shouldRender: boolean;
	/**
	 * Bumped when the app comes back to the foreground. A backgrounded tab can have its canvas
	 * backing stores reclaimed by the OS — the element stays in the DOM at the right size and the
	 * pixels are simply gone, which is how you come back to a blank page with your markup still
	 * drawn on top of it (markup is SVG, so it survives). Nothing in this effect's other
	 * dependencies changes on resume, so without this the page would never redraw itself.
	 */
	redrawToken: number;
	/** Search hits on this page, in page fractions, so they stay put at any zoom. */
	highlights?: readonly PdfPageHighlight[];
	/** Index of the current hit if it's on this page, otherwise -1. */
	activeHighlight: number;
	/** The page's size in page units (pdf.js viewport at scale 1): the markup coordinate system. */
	pageWidth: number;
	pageHeight: number;
	markups: readonly Markup[];
	/** Which layer each markup is on, the layers' order and how faded each one is (markupLayers.ts). */
	layerPaint: LayerPaint;
	/** The layer being drawn on: the shape under the pointer is drawn at its opacity. */
	activeLayerOpacity: number;
	draftStore: MarkupDraftStore;
	/** The symbol riding under the mouse before it's placed, drawn faint (useSymbolPlacement). */
	ghostStore: MarkupDraftStore;
	/** The selected markup, when it's on this page and it's the only one selected. */
	selectedMarkup: Markup | null;
	/** Several selected on this page: outlined as a group, with no resize handles. */
	groupSelection: readonly Markup[];
	/** Holds a group mid-move; the layer reads it directly so a drag doesn't re-render the page. */
	groupDraftStore: MarkupGroupDraftStore;
	/** The marquee rubber band, when it's being dragged on this page. */
	marquee: { x: number; y: number; w: number; h: number } | null;
	/** The text note, callout or stamp being typed, when it's on this page. */
	textEdit: TypedMarkup | null;
	textEditor: MarkupTextEditorHandlers;
	/** A comment being written on this page, not saved yet. */
	pendingComment: CommentMarkup | null;
	/** The comment open in the markup panel, highlighted on its pin. */
	activeCommentId: string | null;
	/** This page's scale for measurement labels (null: not set). */
	pageScale: MeasureContext['scale'];
	noScaleLabel: string;
	/** The calibration line while a scale is being calibrated (drawn on its own page). */
	calibrationStore: MarkupDraftStore;
	/** The viewer's scroll box, for working out which part of a zoomed-in page is on screen. */
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	/** The viewer's render queue and memory budget (pdfPageRenderer.ts). The same object for the viewer's life. */
	renderer: PdfPageRenderer;
};

/** What the canvas on a page was drawn for. Any of these changing means it needs drawing again. */
type DrawnFor = { pdf: PDFDocumentProxy; cssWidth: number; redrawToken: number; contextLostToken: number };

const PdfPage = React.memo(function PdfPage(props: PdfPageProps): React.JSX.Element {
	const { pdf, pageNumber, cssWidth, shouldRender, redrawToken, renderer } = props;
	// A blank page has nothing for pdf.js to draw: the page box is the sheet.
	const pdfPage = props.pdfPage;
	const hostRef = React.useRef<HTMLDivElement | null>(null);
	const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const drawnForRef = React.useRef<DrawnFor | null>(null);
	const [drawn, setDrawn] = React.useState(false);
	const measure = React.useMemo<MeasureContext>(() => ({ scale: props.pageScale, noScale: props.noScaleLabel }), [props.noScaleLabel, props.pageScale]);
	// A page just out of the drawing window can still have its picture (the renderer keeps a few),
	// and then it keeps its markup too, so a fast fling or a pinch out never shows a bare page.
	const showContent = shouldRender || drawn || (pdfPage === null && shouldRender);

	// Chrome fires contextlost on a 2D canvas when it reclaims the backing store, which is the
	// precise signal where it exists. The resume token above is the portable fallback.
	const [contextLostToken, setContextLostToken] = React.useState(0);
	// The page's own canvas came out softer than the screen (over the device's page budget, see
	// pageCanvasPixels in pdfPageRenderer.ts), so the part on screen gets drawn sharp on top.
	const [drawnSoft, setDrawnSoft] = React.useState(false);
	const releaseCanvas = React.useCallback((): void => {
		drawnForRef.current = null;
		const canvas = canvasRef.current;
		if (!canvas) return;
		canvas.remove();
		// Release the bitmap now instead of whenever the garbage collector gets round to it.
		canvas.width = 0;
		canvas.height = 0;
		canvasRef.current = null;
	}, []);

	React.useEffect(() => {
		if (pdfPage === null) return;
		if (!shouldRender) {
			// Out of the drawing window. This used to throw the picture away on the spot, so scrolling
			// from page 3 to page 23 and back drew page 3 again from nothing. Now the renderer keeps
			// it until its memory budget says otherwise, and coming back is instant.
			const forget = (): void => {
				releaseCanvas();
				setDrawn(false);
			};
			const canvas = canvasRef.current;
			if (canvas) renderer.keep(pageNumber, canvas.width * canvas.height, forget);
			else forget();
			// pdf.js's parsed drawing instructions for the page go now either way: on a busy plan
			// they're far bigger than the picture, and the kept picture doesn't need them.
			void pdf.getPage(pdfPage).then((page) => page.cleanup()).catch(() => undefined);
			return;
		}
		renderer.unkeep(pageNumber);
		const host = hostRef.current;
		if (!host || cssWidth <= 0) return;
		const drawnFor = drawnForRef.current;
		if (
			canvasRef.current
			&& drawnFor
			&& drawnFor.pdf === pdf
			&& drawnFor.cssWidth === cssWidth
			&& drawnFor.redrawToken === redrawToken
			&& drawnFor.contextLostToken === contextLostToken
		) {
			// Kept from last time and still right for this size: nothing to draw.
			return;
		}
		let cancelled = false;
		let task: PdfRenderTask | null = null;
		let nextCanvas: HTMLCanvasElement | null = null;
		const unschedule = renderer.schedule({
			host,
			kind: 'page',
			run: async (attach) => {
				try {
					const page = await pdf.getPage(pdfPage);
					if (cancelled) return;
					const base = page.getViewport({ scale: 1 });
					const pixelRatio = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
					let scale = (cssWidth / base.width) * pixelRatio;
					const pixels = base.width * scale * base.height * scale;
					// What this device draws in about a second, measured; at most the hard cap.
					const budget = renderer.pageCanvasPixels();
					if (pixels > budget) scale *= Math.sqrt(budget / pixels);
					const soft = pixels > budget * 1.1;
					const viewport = page.getViewport({ scale });
					// Draw the new size into a fresh canvas and only swap it in once it's finished.
					// Until then the old canvas stays up, stretched to the new size by CSS: briefly
					// soft after a zoom instead of a blank white page while it redraws.
					nextCanvas = document.createElement('canvas');
					nextCanvas.className = styles.canvas;
					nextCanvas.setAttribute('aria-hidden', 'true');
					nextCanvas.addEventListener('contextlost', () => setContextLostToken((value) => value + 1));
					nextCanvas.width = Math.floor(viewport.width);
					nextCanvas.height = Math.floor(viewport.height);
					task = page.render({ canvas: nextCanvas, viewport });
					attach(task, nextCanvas.width * nextCanvas.height);
					await task.promise;
					if (cancelled) return;
					releaseCanvas();
					host.appendChild(nextCanvas);
					canvasRef.current = nextCanvas;
					nextCanvas = null;
					drawnForRef.current = { pdf, cssWidth, redrawToken, contextLostToken };
					setDrawn(true);
					setDrawnSoft(soft);
				} catch (error) {
					// Scrolling a page out of range (or zooming again) cancels its render; that's not a failure.
					if ((error as { name?: string } | null)?.name === 'RenderingCancelledException') return;
					console.error(`[pdf-viewer] failed to draw page ${pageNumber}`, error);
				}
			},
		});
		return () => {
			cancelled = true;
			unschedule();
			task?.cancel();
			// No page.cleanup() here. This runs on every zoom change too, and cleaning up threw away
			// the parsed page, so each redraw after a pinch re-read every line of a busy plan first.
			// The page is cleaned up when it scrolls out of range instead (above).
			if (nextCanvas) {
				nextCanvas.width = 0;
				nextCanvas.height = 0;
			}
		};
	}, [contextLostToken, cssWidth, pageNumber, pdf, pdfPage, redrawToken, releaseCanvas, renderer, shouldRender]);

	React.useEffect(() => () => {
		renderer.unkeep(pageNumber);
		releaseCanvas();
	}, [pageNumber, releaseCanvas, renderer]);

	// Past the canvas cap the page's own canvas is softer than the screen: fine for reading,
	// useless for picking out a 1" scale bar at 3000%. So when the cap is in play, the part of the
	// page on screen is drawn again at full sharpness on top, whenever scrolling or zooming settles.
	const detailRef = React.useRef<HTMLCanvasElement | null>(null);
	const releaseDetail = React.useCallback((): void => {
		const canvas = detailRef.current;
		if (!canvas) return;
		canvas.remove();
		canvas.width = 0;
		canvas.height = 0;
		detailRef.current = null;
	}, []);
	const { scrollerRef, pageWidth, pageHeight } = props;
	React.useEffect(() => {
		const host = hostRef.current;
		const scroller = scrollerRef.current;
		const pixelRatio = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
		const fullWidthPx = cssWidth * pixelRatio;
		const capped = drawnSoft || (pageWidth > 0 && fullWidthPx * fullWidthPx * (pageHeight / pageWidth) > renderer.maxCanvasPixels * 1.1);
		if (pdfPage === null || !shouldRender || !capped || !host || !scroller) {
			releaseDetail();
			return;
		}
		let cancelled = false;
		let timer = 0;
		let generation = 0;
		let unschedule: (() => void) | null = null;
		let task: PdfRenderTask | null = null;
		// The piece of the page (in page fractions) the sharp canvas on screen covers, and the piece
		// being drawn right now. Both start empty on every run of this effect: a new size, document or
		// redraw means whatever is up is the wrong resolution, even if it's in the right place.
		let drawnRegion: PageRegion | null = null;
		let drawingRegion: PageRegion | null = null;

		const stopDrawing = (): void => {
			// A draw still fetching its page sees the new generation and gives up before it starts
			// rendering outside the queue's turn.
			generation += 1;
			unschedule?.();
			unschedule = null;
			task?.cancel();
			task = null;
			drawingRegion = null;
		};

		const drawRegion = async (attach: (task: PdfRenderTask, pixels: number) => void, mine: number): Promise<void> => {
			// A pinch in progress moves the whole page stack with a transform; wait until it lands.
			if (host.parentElement?.style.transform) {
				settle();
				return;
			}
			const region = regionOnScreen(host, scroller, DETAIL_MARGIN);
			if (!region) {
				releaseDetail();
				drawnRegion = null;
				return;
			}
			drawingRegion = region;
			let pending: HTMLCanvasElement | null = null;
			try {
				const page = await pdf.getPage(pdfPage);
				if (cancelled || mine !== generation) return;
				const base = page.getViewport({ scale: 1 });
				let scale = (cssWidth / base.width) * pixelRatio;
				const regionPixels = (region.right - region.left) * base.width * scale * (region.bottom - region.top) * base.height * scale;
				if (regionPixels > renderer.maxCanvasPixels) scale *= Math.sqrt(renderer.maxCanvasPixels / regionPixels);
				const viewport = page.getViewport({ scale });
				const x = Math.floor(region.left * viewport.width);
				const y = Math.floor(region.top * viewport.height);
				const canvas = document.createElement('canvas');
				pending = canvas;
				canvas.className = `${styles.canvas} ${styles.canvasDetail}`;
				canvas.setAttribute('aria-hidden', 'true');
				canvas.width = Math.max(1, Math.ceil(region.right * viewport.width) - x);
				canvas.height = Math.max(1, Math.ceil(region.bottom * viewport.height) - y);
				// Shift the drawing so the canvas holds just this piece of the page.
				const renderTask = page.render({ canvas, viewport, transform: [1, 0, 0, 1, -x, -y] });
				task = renderTask;
				attach(renderTask, canvas.width * canvas.height);
				await renderTask.promise;
				if (task === renderTask) task = null;
				if (cancelled || mine !== generation) return;
				canvas.style.left = `${(x / viewport.width) * 100}%`;
				canvas.style.top = `${(y / viewport.height) * 100}%`;
				canvas.style.width = `${(canvas.width / viewport.width) * 100}%`;
				canvas.style.height = `${(canvas.height / viewport.height) * 100}%`;
				releaseDetail();
				host.appendChild(canvas);
				detailRef.current = canvas;
				drawnRegion = region;
				pending = null;
			} catch (error) {
				if ((error as { name?: string } | null)?.name === 'RenderingCancelledException') return;
				console.error(`[pdf-viewer] failed to sharpen page ${pageNumber}`, error);
			} finally {
				if (mine === generation) drawingRegion = null;
				if (pending && pending !== detailRef.current) {
					pending.width = 0;
					pending.height = 0;
				}
			}
		};

		const queueDraw = (): void => {
			timer = 0;
			// The sharp canvas is drawn with a margin all round, so a small pan stays inside it. This
			// used to redraw anyway every time scrolling stopped, and on a heavy plan that's a whole
			// page's worth of drawing work (pdf.js runs every instruction, then clips) for a picture
			// that was already sharp. Only draw when the screen has actually moved off it.
			const visible = regionOnScreen(host, scroller, 0);
			if (!visible) {
				// Still in the drawing window but off screen: not worth up to a whole canvas of memory.
				stopDrawing();
				releaseDetail();
				drawnRegion = null;
				return;
			}
			if (drawnRegion && regionCovers(drawnRegion, visible)) {
				stopDrawing();
				return;
			}
			if (drawingRegion && regionCovers(drawingRegion, visible)) return;
			stopDrawing();
			const mine = generation;
			unschedule = renderer.schedule({ host, kind: 'detail', run: (attach) => drawRegion(attach, mine) });
		};
		const settle = (): void => {
			if (timer) window.clearTimeout(timer);
			timer = window.setTimeout(queueDraw, DETAIL_SETTLE_MS);
		};
		settle();
		scroller.addEventListener('scroll', settle, { passive: true });
		return () => {
			cancelled = true;
			if (timer) window.clearTimeout(timer);
			stopDrawing();
			scroller.removeEventListener('scroll', settle);
		};
	}, [contextLostToken, cssWidth, drawnSoft, pageHeight, pageNumber, pageWidth, pdf, pdfPage, redrawToken, releaseDetail, renderer, scrollerRef, shouldRender]);

	React.useEffect(() => releaseDetail, [releaseDetail]);

	return (
		<div
			ref={hostRef}
			className={styles.page}
			// --markup-scale: screen pixels per page unit, which text markup sizes itself with.
			style={{
				width: props.cssWidth,
				height: props.cssHeight,
				'--markup-scale': props.pageWidth > 0 ? props.cssWidth / props.pageWidth : 1,
				...(props.paper === 'graph' ? graphPaperStyle(props.cssWidth, props.pageWidth) : {}),
			} as React.CSSProperties}
			data-pdf-page={pageNumber}
			data-blank-page={pdfPage === null ? (props.paper ?? 'plain') : undefined}
			data-align-target={props.alignMarks ? '' : undefined}
		>
			{!drawn && pdfPage !== null ? <span className={styles.pagePlaceholder}>{pdfPage}</span> : null}
			<SheetOverlayLayer
				pdf={pdf}
				overlays={props.overlays}
				cssWidth={cssWidth}
				pageWidth={props.pageWidth}
				shouldRender={shouldRender}
				renderer={renderer}
			/>
			{showContent && props.highlights ? props.highlights.map((highlight) => highlight.rects.map((rect, rectIndex) => (
				<span
					key={`${highlight.index}:${rectIndex}`}
					className={highlight.index === props.activeHighlight ? `${styles.highlight} ${styles.highlightActive}` : styles.highlight}
					style={{ left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }}
					aria-hidden="true"
				/>
			))) : null}
			{showContent ? <MarkupLayer items={props.markups} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} paint={props.layerPaint} /> : null}
			{showContent ? <MarkupTextLayer items={props.markups} pageWidth={props.pageWidth} pageHeight={props.pageHeight} paint={props.layerPaint} /> : null}
			{showContent ? (
				<MarkupPinLayer items={props.markups} pending={props.pendingComment} activeId={props.activeCommentId} pageWidth={props.pageWidth} pageHeight={props.pageHeight} />
			) : null}
			{shouldRender ? (
				<>
					<MarkupDraftLayer store={props.draftStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} opacity={props.activeLayerOpacity} />
					<MarkupDraftLayer store={props.ghostStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={props.activeLayerOpacity * 0.5} />
				</>
			) : null}
			{shouldRender ? (
				<MarkupCalibrationLayer store={props.calibrationStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} cssWidth={props.cssWidth} />
			) : null}
			{shouldRender ? (
				<MarkupGroupPreviewLayer store={props.groupDraftStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} opacity={props.activeLayerOpacity} />
			) : null}
			{shouldRender && props.selectedMarkup ? (
				<MarkupSelectionLayer markup={props.selectedMarkup} pageWidth={props.pageWidth} pageHeight={props.pageHeight} cssWidth={props.cssWidth} />
			) : null}
			{shouldRender && props.groupSelection.length > 0 ? (
				<MarkupGroupSelectionLayer items={props.groupSelection} pageWidth={props.pageWidth} pageHeight={props.pageHeight} cssWidth={props.cssWidth} />
			) : null}
			{shouldRender && props.marquee ? (
				<MarkupMarqueeLayer rect={props.marquee} pageWidth={props.pageWidth} pageHeight={props.pageHeight} />
			) : null}
			{props.textEdit ? (
				<MarkupTextEditor key={props.textEdit.id} markup={props.textEdit} pageWidth={props.pageWidth} pageHeight={props.pageHeight} handlers={props.textEditor} />
			) : null}
			{props.alignMarks ? <OverlayAlignMarks marks={props.alignMarks} pageWidth={props.pageWidth} cssWidth={props.cssWidth} cssHeight={props.cssHeight} /> : null}
		</div>
	);
});

/** Index of the last offset that is <= value (offsets ascending). */
function findLastAtOrBefore(offsets: readonly number[], value: number): number {
	let low = 0;
	let high = offsets.length - 1;
	let result = 0;
	while (low <= high) {
		const middle = (low + high) >> 1;
		if (offsets[middle] <= value) {
			result = middle;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}
	return result;
}

// A zoom in progress (pinch, double-tap animation, ctrl+wheel, zoom buttons).
//
// The two things that went wrong with pinch zoom before: it zoomed around a fixed point
// instead of the spot between your fingers, and you couldn't move the page while pinching.
// Both come from the same idea here. At the start we note which spot on the page stack is
// under the focus point (`localX/localY`, in stack coordinates). Every frame after that we
// position the stack so that same spot sits exactly under wherever the focus point is *now*.
// Fingers spread: the spot stays put while the page grows around it. Fingers travel
// together: the spot travels with them, which is panning. No separate pan mode needed.
//
// While the gesture runs, only a CSS transform changes (cheap, no re-layout, no redraw).
// When it ends, the zoom is committed for real and the scroll position is set so the same
// spot lands under the final focus point, then pages redraw sharp at the new size.
type ZoomGesture = {
	baseZoom: number;
	originLeft: number;
	originTop: number;
	localX: number;
	localY: number;
	scale: number;
	focusX: number;
	focusY: number;
};

type PendingZoomCommit = {
	localX: number;
	localY: number;
	scale: number;
	focusX: number;
	focusY: number;
};

type PageLayout = { heights: number[]; offsets: number[]; gap: number; pageWidth: number; padding: number };

/** Reading position as "which page, and how far down it", so it survives zoom and width changes. */
type PageAnchor = { index: number; fraction: number };

function anchorForScrollTop(layout: PageLayout, scrollTop: number): PageAnchor | null {
	if (layout.offsets.length === 0) return null;
	const index = findLastAtOrBefore(layout.offsets, scrollTop);
	const height = layout.heights[index] || 0;
	const fraction = height > 0 ? Math.min(1, Math.max(0, (scrollTop - layout.offsets[index]) / height)) : 0;
	return { index, fraction };
}

function scrollTopForAnchor(layout: PageLayout, anchor: PageAnchor): number {
	const index = Math.min(layout.offsets.length - 1, Math.max(0, anchor.index));
	return layout.offsets[index] + anchor.fraction * (layout.heights[index] || 0);
}

export function PdfViewer(props: PdfViewerProps): React.JSX.Element {
	const { t } = useI18n();
	const { document: noteDocument, authUserId } = props;
	// The same document with its name kept current, for the title and for downloads. Loading,
	// versions and markup go on reading noteDocument, so a rename never reloads the PDF under
	// someone part-way through marking it up.
	const namedDocument = useLiveDocumentName(noteDocument);
	// Read by the mount-only viewer-state effect below, which must not take noteDocument as a dep.
	const documentIdRef = React.useRef(noteDocument.id);
	documentIdRef.current = noteDocument.id;
	const [load, setLoad] = React.useState<LoadState>({ status: 'loading' });
	// The scroller's width as if neither desktop side panel were open: the fit width comes from this,
	// so opening Comments or the page panel doesn't shrink every page (see the measuring effect).
	const [stageWidth, setStageWidth] = React.useState(0);
	const [scroll, setScroll] = React.useState({ top: 0, height: 0 });
	const [zoom, setZoom] = React.useState(MIN_ZOOM);
	const [zoomCommitTick, setZoomCommitTick] = React.useState(0);
	const [navigatorOpen, setNavigatorOpen] = React.useState(false);
	const navigatorOpenRef = React.useRef(navigatorOpen);
	navigatorOpenRef.current = navigatorOpen;
	// Bookmarks (markup/markupBookmarks.ts): a dropdown under the header button on desktop, a sheet
	// from the page pill on phones.
	const [bookmarksOpen, setBookmarksOpen] = React.useState(false);
	const [searchOpen, setSearchOpen] = React.useState(Boolean(props.initialSearch));
	const searchOpenRef = React.useRef(searchOpen);
	searchOpenRef.current = searchOpen;
	const [searchQuery, setSearchQuery] = React.useState(props.initialSearch ?? '');
	const [searchNeedle, setSearchNeedle] = React.useState('');
	const searchNeedleRef = React.useRef('');
	const [search, setSearch] = React.useState<SearchState>(EMPTY_SEARCH);
	const [activeMatch, setActiveMatch] = React.useState(-1);
	const [matchJumpTick, setMatchJumpTick] = React.useState(0);
	// Text is only read once someone actually searches, then kept for the life of the viewer.
	const [textWanted, setTextWanted] = React.useState(false);
	const [pageTextsRead, setPageTextsRead] = React.useState(0);
	const pageTextsRef = React.useRef<PdfPageText[]>([]);
	const searchStartPageRef = React.useRef(0);
	const searchInputRef = React.useRef<HTMLInputElement | null>(null);
	// Markup belongs to a server version (D7). A file still waiting to upload has no version yet.
	const markupVersionId = !noteDocument.isLocal && noteDocument.latestVersionId ? noteDocument.latestVersionId : null;
	const canMarkup = props.canEdit === true && Boolean(markupVersionId);
	// Markup syncs through the same server address as notes (the server checks access per room).
	const documentManager = useDocumentManager();
	// The layer new markup lands on. Set by useMarkupLayers below, once the layers have been read.
	const activeLayerRef = React.useRef<string>(BASE_LAYER_ID);
	const markup = usePdfMarkup(markupVersionId, { websocketUrl: documentManager.getWebsocketUrl(), canEdit: canMarkup, activeLayerRef });
	const [markupPrefs, updateMarkupPrefs] = useMarkupPrefs();
	const [markupTool, setMarkupTool] = React.useState<MarkupTool | null>(null);
	const markupToolRef = React.useRef(markupTool);
	markupToolRef.current = markupTool;
	const spaceHeldRef = React.useRef(false);
	const [markupDraftStore] = React.useState(createMarkupDraftStore);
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
	/**
	 * Bumped whenever the viewer comes back to the foreground, to force visible pages to redraw.
	 *
	 * Android reclaims canvas memory from a backgrounded app — confirmed from the field, with the
	 * debug log showing the process very much alive across 40+ minute backgrounds while the page
	 * came back blank with its markup still drawn on top of it (markup is SVG, so it survives
	 * where the canvas doesn't). A large plan sheet at high zoom is exactly the sort of allocation
	 * that gets reclaimed first. Only visible pages redraw — shouldRender already gates that — so
	 * this is a handful of pages, not the whole document.
	 *
	 * Deliberately unconditional rather than threshold-based: "was it hidden long enough to lose
	 * the pixels" is a guess, and guessing wrong leaves a blank page with no way back to it.
	 */
	const [pageRedrawToken, setPageRedrawToken] = React.useState(0);
	React.useEffect(() => {
		if (typeof document === 'undefined') return undefined;
		const onVisible = (): void => {
			if (document.visibilityState === 'visible') setPageRedrawToken((value) => value + 1);
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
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
	// Layers (markup/useMarkupLayers.ts): which are shown and how faded, which one new markup goes on,
	// and which markup the pointer tools may touch. With no layers made, all of it is a no-op.
	const markupLayers = useMarkupLayers({
		versionId: markupVersionId,
		userId: props.authUserId ?? null,
		canEdit: canMarkup,
		markup,
		activeLayerRef,
		t,
		onPenColor: (color) => updateMarkupPrefs({ penColor: color, textColor: color }),
	});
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
	// Markup list and comments panel (beside the pages on desktop, a sheet on phones). Everyone can
	// open it; only editors can change anything in it.
	const [markupPanelOpen, setMarkupPanelOpen] = React.useState(false);
	const markupPanelOpenRef = React.useRef(markupPanelOpen);
	markupPanelOpenRef.current = markupPanelOpen;
	const [openCommentId, setOpenCommentId] = React.useState<string | null>(null);
	const openCommentIdRef = React.useRef(openCommentId);
	const [pendingComment, setPendingComment] = React.useState<CommentMarkup | null>(null);
	const pendingCommentRef = React.useRef(pendingComment);
	pendingCommentRef.current = pendingComment;
	const [commentText, setCommentText] = React.useState('');
	const commentTextRef = React.useRef(commentText);
	// The panel was opened just to write a new comment: cancelling closes it again.
	const panelOpenedForCommentRef = React.useRef(false);
	// Assigned once closeMarkupPanel exists further down; Back and Escape call it.
	const closeMarkupPanelRef = React.useRef<() => void>(() => undefined);
	// Comments first: it's what people open the panel for.
	const [markupPanelTab, setMarkupPanelTab] = React.useState<MarkupPanelTab>('comments');
	// Measuring: the scale panel, a calibration line waiting for its real length, and a path or area in progress.
	const [scalePanelOpen, setScalePanelOpen] = React.useState(false);
	const [calibrationPage, setCalibrationPage] = React.useState<number | null>(null);
	// The calibration line itself moves with every pointer event while its ends are dragged, so it
	// lives in a small store the line and the scale panel subscribe to, not in the viewer's state.
	const [calibrationStore] = React.useState(createMarkupDraftStore);
	const [polyPoints, setPolyPoints] = React.useState(0);
	const polyControlsRef = React.useRef<PolyControls | null>(null);
	// The measuring tool to go back to once a calibration is set or cancelled.
	const toolBeforeCalibrateRef = React.useRef<MarkupTool>('length');
	const zoomRef = React.useRef(zoom);
	zoomRef.current = zoom;
	// Set during layout below (it depends on the page sizes); the zoom gesture callbacks read it.
	const maxZoomRef = React.useRef(MIN_MAX_ZOOM);
	const scrollerRef = React.useRef<HTMLDivElement | null>(null);
	const pagesRef = React.useRef<HTMLDivElement | null>(null);
	// The row holding the side panels and the scroller, and an empty block after the pages that the
	// chrome effect grows when it needs more scroll room than the document has (see there).
	const bodyRef = React.useRef<HTMLDivElement | null>(null);
	const scrollRoomRef = React.useRef<HTMLDivElement | null>(null);
	// Where the scroller was at its last scroll event, before any clamping by a resize.
	const lastScrollRef = React.useRef({ top: 0, left: 0 });
	const scrollFrameRef = React.useRef(0);
	const gestureRef = React.useRef<ZoomGesture | null>(null);
	const pendingCommitRef = React.useRef<PendingZoomCommit | null>(null);
	const thumbnailCacheRef = React.useRef<PdfThumbnailCache>(new Map());
	const layoutRef = React.useRef<PageLayout>({ heights: [], offsets: [], gap: 0, pageWidth: 0, padding: 0 });
	const anchorRef = React.useRef<PageAnchor | null>(null);
	const positionRestoredRef = React.useRef(false);
	const previousFitWidthRef = React.useRef<number | null>(null);
	const positionSaveTimerRef = React.useRef(0);
	const onCloseRef = React.useRef(props.onClose);
	onCloseRef.current = props.onClose;
	const historyTokenRef = React.useRef(`note-pdf-viewer:${Math.random().toString(36).slice(2, 10)}`);
	const pendingHistoryCleanupRef = React.useRef<number | null>(null);
	// Phones: every open layer (markup mode, search, the page panel sheet, the comments sheet) has its
	// own history entry above the viewer's, added when the layer opens (see the layer effect below).
	// How many of those entries are on the stack right now:
	const layerEntryCountRef = React.useRef(0);
	// The open layers, oldest first, so Back closes the most recent one.
	const layerOrderRef = React.useRef<string[]>([]);
	// Layers Back just closed: their entry is already gone, so the layer effect mustn't step back for them.
	const closedByBackRef = React.useRef(new Set<string>());
	// Our own history.go() after a layer closed on screen lands on one of our entries; that pop isn't Back.
	const ignoredPopsRef = React.useRef(0);
	// Closing the whole viewer: the layer effect leaves history alone while it happens.
	const viewerClosingRef = React.useRef(false);
	const [isCoarsePointer] = React.useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches);
	// One render queue and one memory budget for every page in this viewer (pdfPageRenderer.ts).
	const [pageRenderer] = React.useState(() => createPdfPageRenderer({
		getView: () => scrollerRef.current?.getBoundingClientRect() ?? null,
		budget: pdfRenderBudget(isCoarsePointer),
	}));
	// One remembered position per version: a new version starts back at page 1.
	const positionKey = `${noteDocument.id}:${noteDocument.latestVersionId ?? noteDocument.originalUrl}`;

	useBodyScrollLock(true);

	// Load the file (device copy first, so it opens offline) and read every page's size up
	// front. Knowing the sizes lets the page stack have its real height immediately, so the
	// scroll bar and page counter are right before a single page is drawn.
	React.useEffect(() => {
		let cancelled = false;
		let loadingTask: PDFDocumentLoadingTask | null = null;
		// Every failure path logs what actually went wrong. The first version of this just showed
		// "couldn't be opened" with nothing in the console, which is the same silent-failure trap
		// that hid the server's broken PDF text extraction for so long.
		let step = 'reading the file';
		setLoad({ status: 'loading' });
		pageTextsRef.current = [];
		setPageTextsRead(0);
		setSearch(EMPTY_SEARCH);
		setActiveMatch(-1);
		void (async () => {
			try {
				// A PDF opens itself; an office file opens the PDF copy Gotenberg made of it.
				const blob = await resolveNoteDocumentViewBlob(noteDocument);
				if (cancelled) return;
				if (!blob) {
					console.warn('[pdf-viewer] no file available', {
						documentId: noteDocument.id,
						originalUrl: noteDocument.originalUrl,
						online: typeof navigator === 'undefined' ? null : navigator.onLine,
					});
					setLoad({ status: 'error', reason: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed' });
					return;
				}
				const data = new Uint8Array(await blob.arrayBuffer());
				if (cancelled) return;
				step = 'opening the PDF';
				// isEvalSupported: false keeps pdf.js from compiling font code with new Function().
				loadingTask = pdfjsLib.getDocument({ data, isEvalSupported: false });
				const pdf = await loadingTask.promise;
				step = 'reading page sizes';
				const pageSizes: PageSize[] = [];
				for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
					const page = await pdf.getPage(pageNumber);
					if (cancelled) return;
					const viewport = page.getViewport({ scale: 1 });
					pageSizes.push({ width: viewport.width, height: viewport.height });
					page.cleanup();
				}
				if (cancelled) return;
				setLoad({ status: 'ready', pdf, pageSizes });
			} catch (error) {
				if (cancelled) return;
				console.error(`[pdf-viewer] failed while ${step}`, { documentId: noteDocument.id, originalUrl: noteDocument.originalUrl }, error);
				const name = (error as { name?: string } | null)?.name;
				setLoad({ status: 'error', reason: name === 'PasswordException' ? 'password' : 'failed' });
			}
		})();
		return () => {
			cancelled = true;
			// Destroys the document and terminates its worker.
			void loadingTask?.destroy();
		};
	}, [noteDocument.id, noteDocument.originalUrl, noteDocument.viewPdfUrl]); // eslint-disable-line react-hooks/exhaustive-deps

	// Pages kept from the file that was open before are pictures of the wrong document.
	const loadedPdf = load.status === 'ready' ? load.pdf : null;
	React.useEffect(() => () => pageRenderer.releaseKept(), [loadedPdf, pageRenderer]);

	// The PDF's own bookmarks, read the first time a panel that shows page names opens (bookmarks,
	// pages, or the markup panel with its overlay picker; most documents are never asked), and kept
	// for as long as the same file is open.
	const [outlineState, setOutlineState] = React.useState<{ pdf: PDFDocumentProxy; entries: PdfOutlineEntry[] } | null>(null);
	const wantsPageNames = bookmarksOpen || navigatorOpen || markupPanelOpen;
	React.useEffect(() => {
		if (!wantsPageNames || !loadedPdf || outlineState?.pdf === loadedPdf) return undefined;
		let cancelled = false;
		void readPdfOutline(loadedPdf).then((entries) => {
			if (!cancelled) setOutlineState({ pdf: loadedPdf, entries });
		});
		return () => {
			cancelled = true;
		};
	}, [wantsPageNames, loadedPdf, outlineState]);
	const pdfOutline = outlineState && outlineState.pdf === loadedPdf ? outlineState.entries : null;
	// Real pages keep their PDF page number as their markup page number, so these line up with
	// markup.pageNames as they are. Blank pages aren't in the PDF and never get one.
	const outlineTitles = React.useMemo(() => outlineTitlesByPage(pdfOutline ?? []), [pdfOutline]);
	/** What each page is called: the name someone gave it in the markup, else the PDF's own title. */
	const shownPageNames = React.useMemo(() => withOutlineTitles(markup.pageNames, outlineTitles), [markup.pageNames, outlineTitles]);

	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller) return;
		const measure = (): void => {
			// Add back whatever the desktop side panels take from the scroller (their boxes sit either
			// side of it in .body; phones show them as sheets over it, so nothing to add there). Opening
			// one then measures the same as before, so nothing refits and nothing re-renders.
			const body = scroller.parentElement;
			const leftRoom = scroller.offsetLeft;
			const rightRoom = body ? Math.max(0, body.clientWidth - scroller.offsetLeft - scroller.offsetWidth) : 0;
			setStageWidth(scroller.clientWidth + leftRoom + rightRoom);
			setScroll({ top: scroller.scrollTop, height: scroller.clientHeight });
		};
		measure();
		const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
		observer?.observe(scroller);
		return () => observer?.disconnect();
	}, []);

	React.useEffect(() => {
		if (typeof document === 'undefined') return;
		const thumbnailCache = thumbnailCacheRef.current;
		document.body.dataset[VIEWER_BODY_FLAG] = 'true';
		// documentId rides along so the app can put you back in this exact file after the OS
		// kills the PWA out from under you. Deliberately not in the deps: this effect is the
		// viewer's open/close lifecycle, and re-firing it on a document swap would report a
		// close the viewer never did.
		window.dispatchEvent(new CustomEvent(DOCUMENT_VIEWER_STATE_EVENT, { detail: { open: true, documentId: documentIdRef.current } }));
		return () => {
			delete document.body.dataset[VIEWER_BODY_FLAG];
			window.dispatchEvent(new CustomEvent(DOCUMENT_VIEWER_STATE_EVENT, { detail: { open: false } }));
			window.cancelAnimationFrame(scrollFrameRef.current);
			for (const url of thumbnailCache.values()) URL.revokeObjectURL(url);
			thumbnailCache.clear();
		};
	}, []);

	// Back closes the viewer first, leaving the sheet or browser underneath open. On phones that's the
	// system Back button; on desktop it's the browser's Back, which used to fall through to the app's
	// own history and shut the attachments sheet, dropping the reader back into the editor.
	// (The per-layer entries below stay a phone thing: on desktop the panels sit beside the page.)
	React.useEffect(() => {
		if (typeof window === 'undefined') return;
		if (pendingHistoryCleanupRef.current != null) {
			window.clearTimeout(pendingHistoryCleanupRef.current);
			pendingHistoryCleanupRef.current = null;
		}
		let active = true;
		let didPush = false;
		const token = historyTokenRef.current;
		const closeLayer = (name: string): void => {
			if (name === 'panel') {
				closeMarkupPanelRef.current();
			} else if (name === 'markup') {
				markupToolRef.current = null;
				setMarkupTool(null);
			} else if (name === 'search') {
				searchOpenRef.current = false;
				setSearchOpen(false);
			} else if (name === 'navigator') {
				navigatorOpenRef.current = false;
				setNavigatorOpen(false);
			} else if (name === 'bookmarks') {
				setBookmarksOpen(false);
			}
		};
		const onPopState = (event: PopStateEvent): void => {
			if (!active) return;
			if ((event.state as { __notePdfViewer?: string } | null)?.__notePdfViewer === token) {
				// Landed on one of this viewer's own entries.
				if (ignoredPopsRef.current > 0) {
					// Our own history.go() after a layer was closed on screen, not the Back button.
					ignoredPopsRef.current -= 1;
					return;
				}
				// Back popped a layer's entry: close the most recently opened layer. Nothing is pushed
				// back. Layers used to share the viewer's single entry and re-push it here, but an
				// entry pushed while handling Back (no tap involved) is one Chrome on Android marks as
				// skippable, so a later Back jumped straight past it, sometimes right out of the app.
				layerEntryCountRef.current = Math.max(0, layerEntryCountRef.current - 1);
				const top = layerOrderRef.current[layerOrderRef.current.length - 1];
				if (top) {
					closedByBackRef.current.add(top);
					closeLayer(top);
				}
				return;
			}
			// Back went below the viewer's own entry: close the viewer.
			layerEntryCountRef.current = 0;
			onCloseRef.current();
		};
		window.addEventListener('popstate', onPopState);
		const currentState = window.history.state as { __notePdfViewer?: string } | null;
		if (currentState?.__notePdfViewer !== token) {
			// Swapping straight in from the text view (the PDF copy just finished): take over its
			// entry rather than stacking a second one that Back would have to get through.
			if (typeof currentState?.__notePdfViewer === 'string') window.history.replaceState({ __notePdfViewer: token }, '');
			else window.history.pushState({ __notePdfViewer: token }, '');
			didPush = true;
		}
		return () => {
			active = false;
			window.removeEventListener('popstate', onPopState);
			if (!didPush) return;
			pendingHistoryCleanupRef.current = window.setTimeout(() => {
				pendingHistoryCleanupRef.current = null;
				const state = window.history.state as { __notePdfViewer?: string } | null;
				// Closed some other way while our entries are still current: remove them all, layers included.
				if (state?.__notePdfViewer === token) window.history.go(-(layerEntryCountRef.current + 1));
				layerEntryCountRef.current = 0;
				layerOrderRef.current = [];
			}, 0);
		};
	}, [isCoarsePointer]);

	// Phones: one history entry per open layer, added when the layer opens. Opening is a tap, so the
	// entry counts as user-made and Back stops at it. A layer closed on screen (its X, Done, a tap on
	// the dimmed page) steps back over its entry; a layer closed by Back already lost its entry.
	// Entries are interchangeable, so when one tap closes a layer and opens another (Add comment
	// closes the sheet and turns on the comment tool) the entry is reused instead of racing a
	// history.go() against a pushState().
	const openLayerKey = isCoarsePointer
		? [markupTool ? 'markup' : '', searchOpen ? 'search' : '', navigatorOpen ? 'navigator' : '', markupPanelOpen ? 'panel' : '', bookmarksOpen ? 'bookmarks' : '']
			.filter(Boolean)
			.join(',')
		: '';
	React.useEffect(() => {
		if (!isCoarsePointer || typeof window === 'undefined') return;
		const open = openLayerKey ? openLayerKey.split(',') : [];
		const previous = layerOrderRef.current;
		const closed = previous.filter((name) => !open.includes(name));
		const opened = open.filter((name) => !previous.includes(name));
		if (closed.length === 0 && opened.length === 0) return;
		layerOrderRef.current = [...previous.filter((name) => open.includes(name)), ...opened];
		let closedOnScreen = 0;
		for (const name of closed) {
			if (closedByBackRef.current.has(name)) closedByBackRef.current.delete(name);
			else closedOnScreen += 1;
		}
		if (viewerClosingRef.current) return;
		const state = window.history.state as { __notePdfViewer?: string } | null;
		if (state?.__notePdfViewer !== historyTokenRef.current) return;
		const net = opened.length - closedOnScreen;
		if (net > 0) {
			for (let index = 0; index < net; index += 1) {
				window.history.pushState({ __notePdfViewer: historyTokenRef.current, __pdfLayer: true }, '');
			}
			layerEntryCountRef.current += net;
		} else if (net < 0) {
			const steps = Math.min(-net, layerEntryCountRef.current);
			if (steps > 0) {
				layerEntryCountRef.current -= steps;
				ignoredPopsRef.current += 1;
				window.history.go(-steps);
			}
		}
	}, [isCoarsePointer, openLayerKey]);

	const closeNavigator = React.useCallback((): void => {
		setNavigatorOpen(false);
	}, []);

	const requestClose = React.useCallback((): void => {
		// Before anything closes its layers, so the layer effect doesn't step back through history too.
		viewerClosingRef.current = true;
		// A text note still being typed gets saved, not thrown away with the viewer (same for a comment edit).
		commitTextEditRef.current();
		closeMarkupPanelRef.current();
		const state = typeof window !== 'undefined'
			? (window.history.state as { __notePdfViewer?: string } | null)
			: null;
		if (state?.__notePdfViewer === historyTokenRef.current) {
			navigatorOpenRef.current = false;
			setNavigatorOpen(false);
			setBookmarksOpen(false);
			searchOpenRef.current = false;
			setSearchOpen(false);
			markupToolRef.current = null;
			setMarkupTool(null);
			// One jump over the viewer's entry and any layer entries above it; the pop lands below the
			// viewer and the popstate handler closes it.
			const steps = layerEntryCountRef.current + 1;
			layerEntryCountRef.current = 0;
			layerOrderRef.current = [];
			window.history.go(-steps);
			return;
		}
		onCloseRef.current();
	}, [isCoarsePointer]);

	const openMarkup = React.useCallback((): void => {
		setMarkupTool(markupPrefs.tool);
		// On a phone the page panel covers the page you're about to draw on.
		if (isCoarsePointer) closeNavigator();
	}, [closeNavigator, isCoarsePointer, markupPrefs.tool]);

	const selectMarkupTool = React.useCallback((tool: MarkupTool): void => {
		setMarkupTool(tool);
		updateMarkupPrefs({ tool });
	}, [updateMarkupPrefs]);

	// Leaving the measuring tools puts the scale panel and any half-done calibration away.
	React.useEffect(() => {
		if (markupTool && MEASURE_TOOLS.has(markupTool)) return;
		setScalePanelOpen(false);
		calibrationStore.set(null);
		setCalibrationPage(null);
		setPolyPoints(0);
	}, [calibrationStore, markupTool]);

	const startCalibrating = React.useCallback((): void => {
		const current = markupToolRef.current;
		if (current && current !== 'calibrate' && MEASURE_TOOLS.has(current)) toolBeforeCalibrateRef.current = current;
		calibrationStore.set(null);
		setCalibrationPage(null);
		setScalePanelOpen(false);
		// Not saved as the remembered tool: calibrating is a one-off.
		setMarkupTool('calibrate');
	}, [calibrationStore]);

	// A calibration line was drawn: it stays up for fine-tuning while the panel asks for its real length.
	const handleCalibrate = React.useCallback((page: number): void => {
		setCalibrationPage(page);
		setScalePanelOpen(true);
	}, []);

	const closeScalePanel = React.useCallback((): void => {
		setScalePanelOpen(false);
		calibrationStore.set(null);
		setCalibrationPage(null);
		if (markupToolRef.current === 'calibrate') setMarkupTool(toolBeforeCalibrateRef.current);
	}, [calibrationStore]);
	const closeScalePanelRef = React.useRef(closeScalePanel);
	closeScalePanelRef.current = closeScalePanel;

	const { removeMany: removeMarkups, add: putMarkup, addMany: putMarkups, setPageScale } = markup;
	const handleEraseCommit = React.useCallback((ids: readonly string[]): void => {
		removeMarkups(ids);
		setErasingMarkupIds(NO_MARKUP_IDS);
	}, [removeMarkups]);

	// The sheets on screen in reading order: the PDF's pages with any blank pages added in the markup
	// slotted in (markupSheets.ts). Layout and scroll position work in this list's index; everything
	// stored (markup, scales, names, bookmarks) works in sheet.page, which never moves.
	const sheets = React.useMemo<readonly Sheet[]>(
		() => (load.status === 'ready' ? buildSheets(load.pageSizes, markup.blankPages) : NO_SHEETS),
		[load, markup.blankPages],
	);
	const sheetSizeByPage = React.useMemo(
		() => new Map(sheets.map((sheet) => [sheet.page, { width: sheet.width, height: sheet.height }] as const)),
		[sheets],
	);
	/** Markup page number -> where that sheet is in reading order (0-based). */
	const sheetIndexByPage = React.useMemo(() => new Map(sheets.map((sheet, index) => [sheet.page, index] as const)), [sheets]);
	/** Markup page number -> the page number to show people (its place in reading order). */
	const pageLabelByPage = React.useMemo(() => new Map(sheets.map((sheet, index) => [sheet.page, index + 1] as const)), [sheets]);
	const sheetsRef = React.useRef(sheets);
	sheetsRef.current = sheets;
	const sheetIndexByPageRef = React.useRef(sheetIndexByPage);
	sheetIndexByPageRef.current = sheetIndexByPage;
	const pageSizesRef = React.useRef<ReadonlyMap<number, PageSize>>(sheetSizeByPage);
	pageSizesRef.current = sheetSizeByPage;
	const markupItemsRef = React.useRef(markup.items);
	markupItemsRef.current = markup.items;
	// Read by the clipboard actions, which need a page's scale without depending on a render.
	const markupPageScalesRef = React.useRef(markup.pageScales);
	markupPageScalesRef.current = markup.pageScales;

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
		const next = { ...target, text, h: roundUnit(Math.max(measured, target.fontSize)), updatedAt: Date.now() };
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

	// Callouts and stamps are signed with your name (remembered from sign-in, so it works offline).
	const markupAuthor = React.useMemo<MarkupAuthor | null>(() => {
		const userId = props.authUserId;
		if (!userId) return null;
		return { id: userId, name: resolveKnownUserById(userId)?.name?.trim() ?? '' };
	}, [props.authUserId]);

	const stampChoice = React.useMemo<MarkupStampChoice>(() => {
		const definition = stampDefinition(markupPrefs.stampPreset);
		return { preset: definition.preset, label: t(definition.labelKey), color: definition.color };
	}, [markupPrefs.stampPreset, t]);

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
			sourceVersionId: props.document.id,
			copiedAt: Date.now(),
		});
		setClipboardReady(true);
		return picked.length;
	}, [collectSelectedForClipboard, props.document.id]);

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

	const rotateSelectedMarkup = React.useCallback((): void => {
		const id = selectedMarkupIdRef.current;
		const target = id ? markupItemsRef.current.find((item) => item.id === id) : undefined;
		if (target?.kind !== 'symbol') return;
		putMarkup({ ...rotateSymbol(target), updatedAt: Date.now() });
	}, [putMarkup]);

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
	// The exported PDF draws in list order: bottom layer first keeps a top layer on top there too.
	const exportMarkupItems = React.useMemo(() => sortByLayer(markup.items, markup.layers), [markup.items, markup.layers]);
	React.useEffect(() => {
		if (!hasLayers || selectedMarkupIds.size === 0) return;
		const editable = new Set(editableMarkupItems.map((item) => item.id));
		const kept = Array.from(selectedMarkupIds).filter((id) => editable.has(id));
		if (kept.length !== selectedMarkupIds.size) selectManyMarkups(kept);
	}, [editableMarkupItems, hasLayers, selectManyMarkups, selectedMarkupIds]);

	// ── Comments and the markup panel ───────────────────────────────────────

	const { addComment, peekCommentNumber, addReply, removeReply } = markup;

	/**
	 * Scrolls a markup into view. On phones it lands in the top part, above the panel sheet.
	 * onlyIfHidden: leave the page alone when it's already in that visible part.
	 */
	const revealMarkup = React.useCallback((target: Markup, onlyIfHidden = false): void => {
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		const layout = layoutRef.current;
		const size = pageSizesRef.current.get(target.page);
		const sheetIndex = sheetIndexByPageRef.current.get(target.page) ?? -1;
		const pageTop = layout.offsets[sheetIndex];
		const pageHeight = layout.heights[sheetIndex];
		if (!scroller || !pages || !size || pageTop === undefined || !pageHeight || size.width <= 0 || size.height <= 0) return;
		const bounds = markupBounds(target);
		const centreX = (bounds.x + bounds.w / 2) / size.width;
		const centreY = (bounds.y + bounds.h / 2) / size.height;
		const top = pages.offsetTop + pageTop + centreY * pageHeight;
		const left = pages.offsetLeft + layout.padding + centreX * layout.pageWidth;
		if (onlyIfHidden) {
			// The phone sheet covers the lower ~62% of the page area.
			const visibleTop = scroller.scrollTop + scroller.clientHeight * 0.06;
			const visibleBottom = scroller.scrollTop + scroller.clientHeight * (isCoarsePointer ? 0.36 : 0.9);
			const inViewX = left >= scroller.scrollLeft + 16 && left <= scroller.scrollLeft + scroller.clientWidth - 16;
			if (top >= visibleTop && top <= visibleBottom && inViewX) return;
		}
		scroller.scrollTop = Math.max(0, top - scroller.clientHeight * (isCoarsePointer ? 0.2 : 0.4));
		scroller.scrollLeft = Math.max(0, left - scroller.clientWidth / 2);
	}, [isCoarsePointer]);

	const setCommentBuffer = React.useCallback((text: string): void => {
		commentTextRef.current = text;
		setCommentText(text);
	}, []);

	const setOpenComment = React.useCallback((id: string | null): void => {
		openCommentIdRef.current = id;
		setOpenCommentId(id);
	}, []);

	/** Saves what's typed into an open (already posted) comment. An emptied comment keeps its text; deleting is explicit. */
	const saveOpenComment = React.useCallback((): void => {
		const id = openCommentIdRef.current;
		const target = id ? markupItemsRef.current.find((item) => item.id === id) : undefined;
		if (!canMarkup || !target || target.kind !== 'comment') return;
		const text = commentTextRef.current.trim();
		if (!text || text === target.text) return;
		putMarkup({ ...target, text, updatedAt: Date.now() });
	}, [canMarkup, putMarkup]);

	const openComment = React.useCallback((target: CommentMarkup): void => {
		if (openCommentIdRef.current !== target.id) saveOpenComment();
		setPendingComment(null);
		setOpenComment(target.id);
		setCommentBuffer(target.text);
		if (isCoarsePointer) closeNavigator();
		setMarkupPanelOpen(true);
	}, [closeNavigator, isCoarsePointer, saveOpenComment, setCommentBuffer, setOpenComment]);

	const showMarkupList = React.useCallback((): void => {
		saveOpenComment();
		setPendingComment(null);
		setOpenComment(null);
	}, [saveOpenComment, setOpenComment]);

	const closeMarkupPanel = React.useCallback((): void => {
		saveOpenComment();
		setPendingComment(null);
		setOpenComment(null);
		panelOpenedForCommentRef.current = false;
		markupPanelOpenRef.current = false;
		setMarkupPanelOpen(false);
	}, [saveOpenComment, setOpenComment]);
	closeMarkupPanelRef.current = closeMarkupPanel;

	const toggleMarkupPanel = React.useCallback((): void => {
		if (markupPanelOpenRef.current) {
			closeMarkupPanel();
			return;
		}
		if (isCoarsePointer) closeNavigator();
		setMarkupPanelOpen(true);
	}, [closeMarkupPanel, closeNavigator, isCoarsePointer]);

	/** The tool bar's layer chip: straight to the Layers tab. */
	const openLayersPanel = React.useCallback((): void => {
		showMarkupList();
		setMarkupPanelTab('layers');
		if (isCoarsePointer) closeNavigator();
		setMarkupPanelOpen(true);
	}, [closeNavigator, isCoarsePointer, showMarkupList]);

	const placeComment = React.useCallback((point: { page: number; x: number; y: number }): void => {
		commitTextEditRef.current();
		saveOpenComment();
		const now = Date.now();
		setOpenComment(null);
		setCommentBuffer('');
		selectOnlyMarkup(null);
		setPendingComment({
			id: createMarkupId(),
			kind: 'comment',
			page: point.page,
			x: point.x,
			y: point.y,
			color: markupPrefs.commentColor,
			width: 0,
			// A preview; the real number is taken when it's posted, so a cancelled comment doesn't use one up.
			number: peekCommentNumber(),
			text: '',
			status: 'open',
			createdAt: now,
			updatedAt: now,
			...(markupAuthor ? { author: markupAuthor } : {}),
		});
		if (!markupPanelOpenRef.current) panelOpenedForCommentRef.current = true;
		// Back from the new comment lands on the comments list.
		setMarkupPanelTab('comments');
		if (isCoarsePointer) closeNavigator();
		setMarkupPanelOpen(true);
	}, [closeNavigator, isCoarsePointer, markupAuthor, markupPrefs.commentColor, peekCommentNumber, saveOpenComment, setCommentBuffer, setOpenComment]);

	const postComment = React.useCallback((): void => {
		const draft = pendingCommentRef.current;
		const text = commentTextRef.current.trim();
		if (!draft || !text) return;
		const now = Date.now();
		const saved = addComment({ ...draft, text, createdAt: now, updatedAt: now });
		setPendingComment(null);
		panelOpenedForCommentRef.current = false;
		if (saved) setOpenComment(saved.id);
	}, [addComment, setOpenComment]);

	const cancelComment = React.useCallback((): void => {
		setPendingComment(null);
		setCommentBuffer('');
		if (panelOpenedForCommentRef.current) {
			panelOpenedForCommentRef.current = false;
			markupPanelOpenRef.current = false;
			setMarkupPanelOpen(false);
		}
	}, [setCommentBuffer]);

	/** Flips a comment between Open and Resolved, recording who resolved it and when. */
	const setCommentResolved = React.useCallback((target: CommentMarkup, text: string): void => {
		if (!canMarkup) return;
		const now = Date.now();
		if (target.status === 'resolved') {
			const reopened: CommentMarkup = { ...target, text, status: 'open', updatedAt: now };
			delete reopened.resolvedAt;
			delete reopened.resolvedBy;
			putMarkup(reopened);
			return;
		}
		putMarkup({ ...target, text, status: 'resolved', resolvedAt: now, ...(markupAuthor ? { resolvedBy: markupAuthor } : {}), updatedAt: now });
	}, [canMarkup, markupAuthor, putMarkup]);

	const toggleCommentResolved = React.useCallback((): void => {
		const id = openCommentIdRef.current;
		const target = id ? markupItemsRef.current.find((item) => item.id === id) : undefined;
		if (!target || target.kind !== 'comment') return;
		// Keep any unsaved typing along with the status change.
		setCommentResolved(target, commentTextRef.current.trim() || target.text);
	}, [setCommentResolved]);

	/** The quick ✓ on a row in the Comments list. */
	const toggleResolvedFromList = React.useCallback((target: CommentMarkup): void => {
		setCommentResolved(target, target.text);
	}, [setCommentResolved]);

	const deleteOpenComment = React.useCallback((): void => {
		const id = openCommentIdRef.current;
		if (!id || !canMarkup) return;
		removeMarkups([id]);
		setOpenComment(null);
		setSelectedMarkupIds((current) => {
			if (!current.has(id)) return current;
			const next = new Set(current);
			next.delete(id);
			return next.size === 0 ? NO_MARKUP_IDS : next;
		});
	}, [canMarkup, removeMarkups, setOpenComment]);

	const addReplyToOpenComment = React.useCallback((text: string): void => {
		const commentId = openCommentIdRef.current;
		const trimmed = text.trim();
		if (!canMarkup || !commentId || !trimmed) return;
		const now = Date.now();
		addReply({ id: createMarkupId(), commentId, text: trimmed, createdAt: now, updatedAt: now, ...(markupAuthor ? { author: markupAuthor } : {}) });
	}, [addReply, canMarkup, markupAuthor]);

	const deleteReply = React.useCallback((replyId: string): void => {
		if (canMarkup) removeReply(replyId);
	}, [canMarkup, removeReply]);

	/** "Add comment" in the panel: turn on the comment tool; the next tap on the page places it. */
	const startAddingComment = React.useCallback((): void => {
		if (!canMarkup) return;
		setMarkupTool('comment');
		// On a phone the sheet covers the page you're about to tap.
		if (isCoarsePointer) closeMarkupPanel();
	}, [canMarkup, closeMarkupPanel, isCoarsePointer]);

	/** Tapping a pin on the page opens its comment, in the Comments tab. */
	const openCommentFromPin = React.useCallback((target: CommentMarkup): void => {
		setMarkupPanelTab('comments');
		openComment(target);
	}, [openComment]);

	/** Tapping a row in the list: go to it, and select it if marking up. */
	const { focusLayerOf } = markupLayers;
	const handleRevealFromList = React.useCallback((target: Markup): void => {
		revealMarkup(target);
		if (target.kind === 'comment') {
			openComment(target);
			return;
		}
		// Something on a hidden or faded layer: switch to its layer, or there'd be nothing to see and
		// the selection below would land on markup the pointer can't touch.
		focusLayerOf(target);
		if (markupToolRef.current) {
			setMarkupTool('select');
			selectOnlyMarkup(target.id);
		}
		// On a phone the sheet would cover it.
		if (isCoarsePointer) closeMarkupPanel();
	}, [closeMarkupPanel, focusLayerOf, isCoarsePointer, openComment, revealMarkup]);

	// Phones have room for one sheet at a time.
	React.useEffect(() => {
		if (isCoarsePointer && navigatorOpen) closeMarkupPanelRef.current();
	}, [isCoarsePointer, navigatorOpen]);

	// Phones: the keyboard slides over the lower part of the screen without resizing the page (and the
	// browser pans to show the text box), which buried the comment's pin under the keyboard. While the
	// keyboard is up, the viewer is fitted to the part of the screen that's still visible instead.
	const [visibleViewport, setVisibleViewport] = React.useState<{ top: number; height: number } | null>(null);
	React.useEffect(() => {
		if (!isCoarsePointer || typeof window === 'undefined' || !window.visualViewport) return;
		const viewport = window.visualViewport;
		const measure = (): void => {
			const keyboardUp = window.innerHeight - viewport.height > 80;
			const next = keyboardUp ? { top: Math.round(viewport.offsetTop), height: Math.round(viewport.height) } : null;
			setVisibleViewport((current) => (
				current?.top === next?.top && current?.height === next?.height ? current : next
			));
		};
		measure();
		viewport.addEventListener('resize', measure);
		viewport.addEventListener('scroll', measure);
		return () => {
			viewport.removeEventListener('resize', measure);
			viewport.removeEventListener('scroll', measure);
		};
	}, [isCoarsePointer]);

	// Phones: keep the comment being written or read in sight above the panel sheet (and the keyboard),
	// without moving the page when its pin is already visible.
	const pendingCommentId = pendingComment?.id ?? null;
	React.useEffect(() => {
		if (!isCoarsePointer || !markupPanelOpen) return;
		const openId = openCommentIdRef.current;
		const target = pendingCommentRef.current ?? (openId ? markupItemsRef.current.find((item) => item.id === openId) : undefined);
		if (!target) return;
		// Two frames: the sheet and a resized viewer have to be laid out before measuring.
		let second = 0;
		const first = window.requestAnimationFrame(() => {
			second = window.requestAnimationFrame(() => revealMarkup(target, true));
		});
		return () => {
			window.cancelAnimationFrame(first);
			window.cancelAnimationFrame(second);
		};
	}, [isCoarsePointer, markupPanelOpen, openCommentId, pendingCommentId, revealMarkup, visibleViewport?.height]);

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

	// ── Reading position ────────────────────────────────────────────────────

	const saveReadingPosition = React.useCallback((): void => {
		const anchor = anchorRef.current;
		if (!positionRestoredRef.current || !anchor) return;
		writePdfViewerPosition(authUserId, positionKey, { page: anchor.index + 1, fraction: anchor.fraction });
	}, [authUserId, positionKey]);

	React.useEffect(() => () => {
		window.clearTimeout(positionSaveTimerRef.current);
		saveReadingPosition();
	}, [saveReadingPosition]);

	const handleScroll = React.useCallback((): void => {
		const scrolled = scrollerRef.current;
		if (scrolled) lastScrollRef.current = { top: scrolled.scrollTop, left: scrolled.scrollLeft };
		window.cancelAnimationFrame(scrollFrameRef.current);
		scrollFrameRef.current = window.requestAnimationFrame(() => {
			const scroller = scrollerRef.current;
			if (!scroller) return;
			const next = { top: scroller.scrollTop, height: scroller.clientHeight };
			// Every frame of a pan used to re-render the whole viewer (and compare every page's props)
			// just to work out that the same pages were still on screen. Only the pages on screen and
			// the page counter come out of this, so leave the state alone until one of those changes:
			// handing React back the same object skips the render entirely.
			setScroll((current) => {
				const was = visiblePagesAt(layoutRef.current, current.top, current.height);
				const now = visiblePagesAt(layoutRef.current, next.top, next.height);
				return was.first === now.first && was.last === now.last && was.current === now.current ? current : next;
			});
			anchorRef.current = anchorForScrollTop(layoutRef.current, scroller.scrollTop);
			window.clearTimeout(positionSaveTimerRef.current);
			positionSaveTimerRef.current = window.setTimeout(saveReadingPosition, POSITION_SAVE_DELAY_MS);
		});
	}, [saveReadingPosition]);

	const goToPage = React.useCallback((pageNumber: number): void => {
		const scroller = scrollerRef.current;
		const layout = layoutRef.current;
		if (!scroller || layout.offsets.length === 0 || gestureRef.current) return;
		// A markup page number: the PDF's own for a real page (the outline uses those), a blank page's own otherwise.
		const index = sheetIndexByPageRef.current.get(pageNumber) ?? Math.min(layout.offsets.length - 1, Math.max(0, pageNumber - 1));
		scroller.scrollTop = Math.max(0, layout.offsets[index] - layout.gap / 2);
	}, []);

	// A blank page goes in after the sheet it was asked for from, the same size as that sheet, and
	// the view follows it there once it's laid out.
	const { addBlankPage } = markup;
	const pendingBlankPageRef = React.useRef<number | null>(null);
	const addBlankPageAfter = React.useCallback((sheetPage: number, paper: BlankPaper): void => {
		const sheet = sheetsRef.current.find((entry) => entry.page === sheetPage);
		if (!sheet) return;
		// After a blank page means after the real page it follows; it was added before this one, so
		// this one lands after it.
		const after = sheet.blank ? sheet.blank.after : (sheet.pdfPage ?? 0);
		pendingBlankPageRef.current = addBlankPage({ after, width: sheet.width, height: sheet.height, paper });
	}, [addBlankPage]);
	React.useLayoutEffect(() => {
		const page = pendingBlankPageRef.current;
		if (page === null || !sheetIndexByPage.has(page)) return;
		pendingBlankPageRef.current = null;
		goToPage(page);
	}, [goToPage, sheetIndexByPage]);

	const handleSelectPage = React.useCallback((pageNumber: number): void => {
		goToPage(pageNumber);
		// On a phone the panel covers half the page you just jumped to.
		if (isCoarsePointer) closeNavigator();
	}, [closeNavigator, goToPage, isCoarsePointer]);

	// ── Bookmarks ───────────────────────────────────────────────────────────

	/** What's on screen now, as a bookmark would remember it: the page under the middle of the view. */
	const captureBookmarkView = React.useCallback((): BookmarkView | null => {
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		const layout = layoutRef.current;
		if (!scroller || !pages || layout.offsets.length === 0 || gestureRef.current) return null;
		const index = findLastAtOrBefore(layout.offsets, scroller.scrollTop + scroller.clientHeight / 2 - pages.offsetTop);
		const page = sheetsRef.current[index]?.page;
		const host = page === undefined ? null : pages.querySelector<HTMLElement>(`[data-pdf-page="${page}"]`);
		if (!host || page === undefined) return null;
		const scrollerRect = scroller.getBoundingClientRect();
		// clientWidth/Height, not the box: a desktop scrollbar isn't part of what you can see.
		// The sheet's markup page number, not its place: a page added earlier mustn't move the bookmark.
		return viewFromRects(page, host.getBoundingClientRect(), {
			left: scrollerRect.left,
			top: scrollerRect.top,
			width: scroller.clientWidth,
			height: scroller.clientHeight,
		});
	}, []);

	/**
	 * Lands on a bookmarked view: the zoom that shows its area on this screen, with its middle in the
	 * middle of the view. Done as a zoom commit with no gesture in front of it, so it goes through the
	 * same layout effect as a pinch (pendingCommitRef) instead of a second copy of that maths.
	 */
	const goToView = React.useCallback((view: BookmarkView): void => {
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		const layout = layoutRef.current;
		if (!scroller || !pages || layout.offsets.length === 0 || layout.pageWidth <= 0 || gestureRef.current) return;
		const index = sheetIndexByPageRef.current.get(view.page) ?? Math.min(layout.offsets.length - 1, Math.max(0, view.page - 1));
		const height = layout.heights[index] || 0;
		if (height <= 0) return;
		const currentZoom = zoomRef.current;
		const targetZoom = zoomForView(view, {
			viewWidth: scroller.clientWidth,
			viewHeight: scroller.clientHeight,
			fitPageWidth: layout.pageWidth / currentZoom,
			pageAspect: height / layout.pageWidth,
			minZoom: MIN_ZOOM,
			maxZoom: maxZoomRef.current,
		});
		// The bookmarked spot in page-stack pixels at today's zoom. Padding and gaps scale with the zoom
		// too (PAGE_GAP_PX), so at the new zoom it's exactly these times the ratio.
		const localX = layout.padding + view.x * layout.pageWidth;
		const localY = layout.offsets[index] + view.y * height;
		const scale = targetZoom / currentZoom;
		const focusX = scroller.clientWidth / 2;
		const focusY = scroller.clientHeight / 2;
		pendingCommitRef.current = { localX, localY, scale, focusX, focusY };
		setZoom(targetZoom);
		// Same render as the zoom, or that render works out which pages to draw from the old scroll
		// position (see commitZoomGesture).
		setScroll({ top: Math.max(0, pages.offsetTop + localY * scale - focusY), height: scroller.clientHeight });
		// Commits even when the zoom doesn't change, so the scroll still lands.
		setZoomCommitTick((tick) => tick + 1);
	}, []);

	const { putBookmark, removeBookmark } = markup;
	const addBookmark = React.useCallback((): PdfBookmark | null => {
		const view = captureBookmarkView();
		if (!view) return null;
		const now = Date.now();
		const bookmark: PdfBookmark = {
			id: createMarkupId(),
			name: defaultBookmarkName(view.page, shownPageNames.get(view.page), t('documents.pageLabel')),
			...view,
			createdAt: now,
			updatedAt: now,
			...(markupAuthor ? { author: markupAuthor } : {}),
		};
		putBookmark(bookmark);
		return bookmark;
	}, [captureBookmarkView, markupAuthor, shownPageNames, putBookmark, t]);

	const renameBookmark = React.useCallback((bookmark: PdfBookmark, name: string): void => {
		putBookmark({ ...bookmark, name, updatedAt: Date.now() });
	}, [putBookmark]);

	const deleteBookmark = React.useCallback((bookmark: PdfBookmark): void => {
		removeBookmark(bookmark.id);
	}, [removeBookmark]);

	const closeBookmarks = React.useCallback((): void => setBookmarksOpen(false), []);

	const openBookmark = React.useCallback((bookmark: PdfBookmark): void => {
		goToView(bookmark);
		setBookmarksOpen(false);
	}, [goToView]);

	const openOutlinePage = React.useCallback((pageNumber: number): void => {
		goToPage(pageNumber);
		setBookmarksOpen(false);
	}, [goToPage]);

	// ── Zoom ────────────────────────────────────────────────────────────────

	/** Start a zoom around a focus point given in the scroller's viewport coordinates. */
	const beginZoomGesture = React.useCallback((focusX: number, focusY: number): ZoomGesture | null => {
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		if (!scroller || !pages) return null;
		const gesture: ZoomGesture = {
			baseZoom: zoomRef.current,
			originLeft: pages.offsetLeft,
			originTop: pages.offsetTop,
			localX: focusX + scroller.scrollLeft - pages.offsetLeft,
			localY: focusY + scroller.scrollTop - pages.offsetTop,
			scale: 1,
			focusX,
			focusY,
		};
		pages.style.transformOrigin = '0 0';
		pages.style.willChange = 'transform';
		gestureRef.current = gesture;
		// Nothing draws while the stack is moving: the pinch gets the whole main thread, and nothing
		// is drawn at a size about to be thrown away. Picked back up when the zoom lands (below).
		pageRenderer.hold(true);
		return gesture;
	}, [pageRenderer]);

	/** Move the live gesture: `scale` is relative to where the gesture started. */
	const updateZoomGesture = React.useCallback((scale: number, focusX: number, focusY: number): void => {
		const gesture = gestureRef.current;
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		if (!gesture || !scroller || !pages) return;
		const clampedScale = clampZoom(gesture.baseZoom * scale, maxZoomRef.current) / gesture.baseZoom;
		gesture.scale = clampedScale;
		gesture.focusX = focusX;
		gesture.focusY = focusY;
		// Place the stack so the remembered spot sits under the focus point right now. Uses the
		// live scroll position, so if the browser is still scrolling from the first finger when
		// the second one lands, the spot still stays under the fingers.
		const translateX = focusX + scroller.scrollLeft - gesture.originLeft - gesture.localX * clampedScale;
		const translateY = focusY + scroller.scrollTop - gesture.originTop - gesture.localY * clampedScale;
		pages.style.transform = `translate3d(${translateX}px, ${translateY}px, 0) scale(${clampedScale})`;
	}, []);

	/** Finish the gesture: commit the zoom; the layout effect below lands the scroll. */
	const commitZoomGesture = React.useCallback((): void => {
		const gesture = gestureRef.current;
		if (!gesture) return;
		gestureRef.current = null;
		pendingCommitRef.current = {
			localX: gesture.localX,
			localY: gesture.localY,
			scale: gesture.scale,
			focusX: gesture.focusX,
			focusY: gesture.focusY,
		};
		setZoom(clampZoom(gesture.baseZoom * gesture.scale, maxZoomRef.current));
		// Land the scroll state in the same render as the zoom. Without this, that render worked out
		// which pages to draw from the old scroll position against the new, bigger layout: the page
		// under your fingers counted as off screen, lost its canvas, and went blank until the layout
		// effect below fixed the scroll and it was drawn again from scratch. Same sum as that effect.
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		if (scroller && pages) {
			setScroll({ top: Math.max(0, pages.offsetTop + gesture.localY * gesture.scale - gesture.focusY), height: scroller.clientHeight });
		}
		// Even a pinch that ends back at the same zoom (a pure two-finger pan) has to commit,
		// so the pan becomes a real scroll and the transform comes off.
		setZoomCommitTick((tick) => tick + 1);
	}, []);

	// Runs after the new zoom is laid out and before the browser paints it: take the transform
	// off and scroll so the focus spot is exactly where the transform was showing it. The stack
	// scales uniformly (see PAGE_GAP_PX), so the spot's new position is simply localX * scale.
	React.useLayoutEffect(() => {
		// Drawing was held for the gesture (beginZoomGesture). Let it go first thing, before any early
		// return, so no path through here can leave every page waiting forever. A second pinch that
		// started before this one landed holds it again itself.
		if (!gestureRef.current) pageRenderer.hold(false);
		const pending = pendingCommitRef.current;
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		if (!pending || !scroller || !pages) return;
		pendingCommitRef.current = null;
		pages.style.transition = '';
		pages.style.transform = '';
		pages.style.willChange = '';
		scroller.scrollLeft = pages.offsetLeft + pending.localX * pending.scale - pending.focusX;
		scroller.scrollTop = pages.offsetTop + pending.localY * pending.scale - pending.focusY;
		setScroll({ top: scroller.scrollTop, height: scroller.clientHeight });
	}, [pageRenderer, zoom, zoomCommitTick]);

	/** Animated zoom to an absolute level around a focus point (double-tap, buttons). */
	const animateZoomTo = React.useCallback((targetZoom: number, focusX: number, focusY: number): void => {
		if (gestureRef.current) return;
		const gesture = beginZoomGesture(focusX, focusY);
		const pages = pagesRef.current;
		if (!gesture || !pages) return;
		const reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!reduceMotion) pages.style.transition = `transform ${ZOOM_ANIMATION_MS}ms ease-out`;
		updateZoomGesture(clampZoom(targetZoom, maxZoomRef.current) / gesture.baseZoom, focusX, focusY);
		window.setTimeout(() => {
			if (gestureRef.current !== gesture) return;
			commitZoomGesture();
		}, reduceMotion ? 0 : ZOOM_ANIMATION_MS);
	}, [beginZoomGesture, commitZoomGesture, updateZoomGesture]);

	const zoomAroundCenter = React.useCallback((targetZoom: number): void => {
		const scroller = scrollerRef.current;
		if (!scroller) return;
		animateZoomTo(targetZoom, scroller.clientWidth / 2, scroller.clientHeight / 2);
	}, [animateZoomTo]);

	// Touch (pinch, double-tap) and ctrl+wheel. Native listeners, not React props, because
	// they need passive: false to stop the browser's own scrolling and page zoom mid-gesture.
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || load.status !== 'ready') return;
		let pinchStartDistance = 0;
		let singleTouchStart: { x: number; y: number } | null = null;
		let lastTap: { x: number; y: number; time: number } | null = null;
		let wheelScale = 1;
		let wheelCommitTimer = 0;

		const toViewportPoint = (clientX: number, clientY: number): { x: number; y: number } => {
			const rect = scroller.getBoundingClientRect();
			return { x: clientX - rect.left, y: clientY - rect.top };
		};
		const pinchMetrics = (touches: TouchList): { distance: number; x: number; y: number } => {
			const first = touches[0];
			const second = touches[1];
			const midpoint = toViewportPoint((first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2);
			return {
				distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
				x: midpoint.x,
				y: midpoint.y,
			};
		};

		const onTouchStart = (event: TouchEvent): void => {
			if (event.touches.length === 2) {
				if (event.cancelable) event.preventDefault();
				if (gestureRef.current) commitZoomGesture();
				const metrics = pinchMetrics(event.touches);
				pinchStartDistance = Math.max(1, metrics.distance);
				beginZoomGesture(metrics.x, metrics.y);
				singleTouchStart = null;
				lastTap = null;
				return;
			}
			if (event.touches.length === 1) {
				singleTouchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
			}
		};

		const onTouchMove = (event: TouchEvent): void => {
			if (event.touches.length === 1 && singleTouchStart) {
				const touch = event.touches[0];
				if (Math.hypot(touch.clientX - singleTouchStart.x, touch.clientY - singleTouchStart.y) > TAP_SLOP_PX) {
					singleTouchStart = null;
					lastTap = null;
				}
			}
			if (!gestureRef.current || pinchStartDistance <= 0 || event.touches.length < 2) return;
			if (event.cancelable) event.preventDefault();
			const metrics = pinchMetrics(event.touches);
			updateZoomGesture(metrics.distance / pinchStartDistance, metrics.x, metrics.y);
		};

		const onTouchEnd = (event: TouchEvent): void => {
			if (pinchStartDistance > 0 && event.touches.length < 2) {
				pinchStartDistance = 0;
				commitZoomGesture();
				// Lifting the second finger isn't the first tap of a double-tap.
				singleTouchStart = null;
				lastTap = null;
				return;
			}
			if (event.touches.length !== 0 || event.changedTouches.length !== 1 || !singleTouchStart) return;
			const touch = event.changedTouches[0];
			singleTouchStart = null;
			// While marking up, a quick second tap is the next dot or stroke, not a zoom.
			if (markupToolRef.current) {
				lastTap = null;
				return;
			}
			const now = performance.now();
			if (lastTap && now - lastTap.time < DOUBLE_TAP_WINDOW_MS && Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) < TAP_SLOP_PX) {
				if (event.cancelable) event.preventDefault();
				lastTap = null;
				const point = toViewportPoint(touch.clientX, touch.clientY);
				animateZoomTo(zoomRef.current < 1.5 ? DOUBLE_TAP_ZOOM : MIN_ZOOM, point.x, point.y);
				return;
			}
			lastTap = { x: touch.clientX, y: touch.clientY, time: now };
		};

		const onTouchCancel = (): void => {
			if (pinchStartDistance > 0) {
				pinchStartDistance = 0;
				commitZoomGesture();
			}
			singleTouchStart = null;
		};

		// Ctrl+wheel is a mouse-wheel zoom; trackpad pinch on desktop arrives as ctrl+wheel too.
		const onWheel = (event: WheelEvent): void => {
			if (!event.ctrlKey && !event.metaKey) return;
			event.preventDefault();
			const point = toViewportPoint(event.clientX, event.clientY);
			if (!gestureRef.current) {
				wheelScale = 1;
				beginZoomGesture(point.x, point.y);
			}
			// A trackpad pinch sends lots of small deltas and keeps its smooth feel. A mouse wheel
			// sends about 100 per notch, which was e^1: one notch went 100% to 272% (his report). Each
			// event is capped at 15%, so a notch is a step: 100, 115, 132, 152%. Firefox counts lines
			// (deltaMode 1) where the others count pixels.
			const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
			wheelScale *= Math.min(WHEEL_ZOOM_MAX_STEP, Math.max(1 / WHEEL_ZOOM_MAX_STEP, Math.exp(-delta * 0.01)));
			updateZoomGesture(wheelScale, point.x, point.y);
			window.clearTimeout(wheelCommitTimer);
			wheelCommitTimer = window.setTimeout(() => {
				wheelScale = 1;
				commitZoomGesture();
			}, WHEEL_ZOOM_COMMIT_DELAY_MS);
		};

		// iOS Safari fires its own gesture events for pinches; left alone they zoom the whole page.
		const blockNativeGesture = (event: Event): void => event.preventDefault();

		scroller.addEventListener('touchstart', onTouchStart, { passive: false });
		scroller.addEventListener('touchmove', onTouchMove, { passive: false });
		scroller.addEventListener('touchend', onTouchEnd, { passive: false });
		scroller.addEventListener('touchcancel', onTouchCancel);
		scroller.addEventListener('wheel', onWheel, { passive: false });
		scroller.addEventListener('gesturestart', blockNativeGesture);
		scroller.addEventListener('gesturechange', blockNativeGesture);
		return () => {
			window.clearTimeout(wheelCommitTimer);
			scroller.removeEventListener('touchstart', onTouchStart);
			scroller.removeEventListener('touchmove', onTouchMove);
			scroller.removeEventListener('touchend', onTouchEnd);
			scroller.removeEventListener('touchcancel', onTouchCancel);
			scroller.removeEventListener('wheel', onWheel);
			scroller.removeEventListener('gesturestart', blockNativeGesture);
			scroller.removeEventListener('gesturechange', blockNativeGesture);
		};
	}, [animateZoomTo, beginZoomGesture, commitZoomGesture, load.status, updateZoomGesture]);

	// Desktop: grab the page and drag it around like any PDF reader, instead of hunting for the
	// scrollbars once you've zoomed in. Mouse only: touch already pans natively, and pinch lives
	// in the touch handlers above.
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || load.status !== 'ready') return;
		let drag: { pointerId: number; x: number; y: number; left: number; top: number } | null = null;

		const onPointerDown = (event: PointerEvent): void => {
			if (event.pointerType !== 'mouse' || gestureRef.current) return;
			// While marking up, the left button draws; Space + drag or the middle button still pans.
			// Lining up an overlay puts the drawing tool away, so the hand is back (useOverlayAlign).
			const pans = event.button === 1 || (event.button === 0 && (!markupToolRef.current || spaceHeldRef.current || scroller.dataset.overlayAligning === 'true'));
			if (!pans) return;
			// A press on the scrollbars themselves still works the normal way.
			const rect = scroller.getBoundingClientRect();
			if (event.clientX - rect.left >= scroller.clientWidth || event.clientY - rect.top >= scroller.clientHeight) return;
			drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: scroller.scrollLeft, top: scroller.scrollTop };
			scroller.setPointerCapture(event.pointerId);
			scroller.dataset.dragging = 'true';
			// Otherwise the browser starts dragging a ghost image of the canvas, or a text selection.
			event.preventDefault();
		};
		const onPointerMove = (event: PointerEvent): void => {
			if (!drag || event.pointerId !== drag.pointerId) return;
			scroller.scrollLeft = drag.left - (event.clientX - drag.x);
			scroller.scrollTop = drag.top - (event.clientY - drag.y);
		};
		const endDrag = (event: PointerEvent): void => {
			if (!drag || event.pointerId !== drag.pointerId) return;
			drag = null;
			delete scroller.dataset.dragging;
			if (scroller.hasPointerCapture(event.pointerId)) scroller.releasePointerCapture(event.pointerId);
		};

		scroller.addEventListener('pointerdown', onPointerDown);
		scroller.addEventListener('pointermove', onPointerMove);
		scroller.addEventListener('pointerup', endDrag);
		scroller.addEventListener('pointercancel', endDrag);
		return () => {
			scroller.removeEventListener('pointerdown', onPointerDown);
			scroller.removeEventListener('pointermove', onPointerMove);
			scroller.removeEventListener('pointerup', endDrag);
			scroller.removeEventListener('pointercancel', endDrag);
			delete scroller.dataset.dragging;
		};
	}, [load.status]);

	// Lining an overlay up by two points (markup/useOverlayAlign.ts): the picking, the marks on the
	// page and the walk-through card's state.
	const { putOverlay, removeOverlay } = markup;
	// An overlay being set up is a draft on this device until Add to layers (markup/useOverlaySetup.ts),
	// and lining up only ever works on that draft.
	const overlaySetup = useOverlaySetup(markup.overlays, putOverlay);
	const setupDraft = overlaySetup.setup?.overlay ?? null;
	const alignableOverlays = React.useMemo(() => (setupDraft ? [setupDraft] : []), [setupDraft]);
	const overlayAlign = useOverlayAlign({
		scrollerRef,
		overlays: alignableOverlays,
		pageSizesRef,
		putOverlay: overlaySetup.change,
		untintedColor: OVERLAY_TINTS[0],
	});
	const overlayAligning = overlayAlign.alignment !== null;
	// Put away while lining up an overlay: a tap there is a pick, and with a pen out one finger
	// draws instead of scrolling, which is no way to get to the spot you want to pick.
	const drawingTool = load.status === 'ready' && canMarkup && !overlayAligning && markupTool !== 'count' ? markupTool : null;
	// The Count tool reads one page's text: Find's copy if it already read it, else straight from the
	// file, with the OCR as the fallback on a scanned page, the same order Find uses. An added blank
	// page isn't in the file, so it has nothing to read.
	const readCountPageText = React.useCallback(async (pageNumber: number): Promise<PdfPageText> => {
		if (load.status !== 'ready' || pageNumber < 1 || pageNumber > load.pageSizes.length) return EMPTY_PDF_PAGE_TEXT;
		const cached = pageTextsRef.current[pageNumber - 1];
		if (cached) return cached;
		let pageText = await readPdfPageText(load.pdf, pageNumber);
		if (!pageText.hasText) {
			const ocrLines = ocrLayoutRef.current?.pages?.[String(pageNumber)];
			if (ocrLines && ocrLines.length > 0) pageText = buildOcrPageText(ocrLines);
		}
		return pageText;
	}, [load]);
	// The Count tool's labels: the page's own, plus (unless turned off on the card) those of every
	// sheet overlaid on it and showing, put through the overlay's placement so they land where they
	// appear. Lighting overlaid on the power plan counts with it (his ask).
	const visibleOverlaysRef = React.useRef<ReadonlyMap<number, readonly VisibleOverlay[]>>(new Map());
	const readCountLabels = React.useCallback(async (pageNumber: number, withOverlays: boolean): Promise<CountPageLabels> => {
		const own = await readCountPageText(pageNumber);
		const labels = findCircuitLabels(own);
		const overlays = visibleOverlaysRef.current.get(pageNumber) ?? [];
		const size = sheetSizeByPage.get(pageNumber);
		let hasText = own.hasText;
		if (withOverlays && size) {
			for (const { overlay, sourceSize } of overlays) {
				const text = await readCountPageText(overlay.sourcePage);
				hasText = hasText || text.hasText;
				const onSheet = (x: number, y: number): { x: number; y: number } => {
					const point = applyMatrix(overlay.matrix, { x: x * sourceSize.width, y: y * sourceSize.height });
					return { x: point.x / size.width, y: point.y / size.height };
				};
				for (const label of findCircuitLabels(text)) {
					const middle = onSheet(label.x, label.y);
					// Hanging off the sheet: nothing anyone could pick.
					if (middle.x < 0 || middle.x > 1 || middle.y < 0 || middle.y > 1) continue;
					const { left, top, width, height } = label.rect;
					const corners = [onSheet(left, top), onSheet(left + width, top), onSheet(left + width, top + height), onSheet(left, top + height)];
					const xs = corners.map((corner) => corner.x);
					const ys = corners.map((corner) => corner.y);
					labels.push({
						...label,
						rect: { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) },
						x: middle.x,
						y: middle.y,
					});
				}
			}
		}
		return { hasText, labels, overlays: overlays.length };
	}, [readCountPageText, sheetSizeByPage]);
	const circuitCount = useCircuitCount({ scrollerRef, active: load.status === 'ready' && markupTool === 'count', readPageLabels: readCountLabels });
	// The Count card's tables: one text markup per power source, flagged as a table, beside the
	// area it counted. They follow the card while it's open (same ids, so one table changes rather
	// than piling up) and stay put once moved. A new area gets new tables; the old ones stay.
	const countTablesRef = React.useRef<{ resultId: number; ids: Map<string, string> } | null>(null);
	const removeCountTables = React.useCallback((resultId: number): void => {
		const current = countTablesRef.current;
		if (!current || current.resultId !== resultId || current.ids.size === 0) return;
		removeMarkups(Array.from(current.ids.values()));
		current.ids.clear();
	}, [removeMarkups]);
	const placeCountTables = React.useCallback((input: CountTablesInput): void => {
		const size = sheetSizeByPage.get(input.page);
		if (!size) return;
		if (!countTablesRef.current || countTablesRef.current.resultId !== input.resultId) countTablesRef.current = { resultId: input.resultId, ids: new Map() };
		const { ids } = countTablesRef.current;
		const wanted = new Set(input.tables.map((table) => table.panel));
		const gone = Array.from(ids).filter(([panel]) => !wanted.has(panel));
		if (gone.length > 0) {
			removeMarkups(gone.map(([, id]) => id));
			for (const [panel] of gone) ids.delete(panel);
		}
		const existing = new Map(markupItemsRef.current.map((item) => [item.id, item]));
		const fontSize = markupPrefs.textSize;
		const gap = fontSize;
		const measured = input.tables.map((table) => {
			const rows = [table.panel, ...table.rows];
			return { table, text: rows.join('\n'), ...countTableSize(rows, fontSize) };
		});
		// Beside the area, to the right, or to the left when the right runs off the sheet.
		const total = measured.reduce((sum, entry) => sum + entry.w + gap, 0);
		let x = input.bounds.right * size.width + gap;
		if (x + total > size.width) x = Math.max(0, input.bounds.left * size.width - gap - total);
		const y = Math.max(0, Math.min(input.bounds.top * size.height, size.height - Math.max(...measured.map((entry) => entry.h))));
		const now = Date.now();
		const changes: Markup[] = [];
		for (const entry of measured) {
			const id = ids.get(entry.table.panel) ?? createMarkupId();
			ids.set(entry.table.panel, id);
			const before = existing.get(id);
			const previous = before && before.kind === 'text' ? before : null;
			const colors = input.colors ?? undefined;
			const unchanged = previous && previous.text === entry.text && previous.circuitColors?.scheme === colors?.scheme && previous.circuitColors?.phases === colors?.phases;
			if (!unchanged) {
				changes.push({
					id,
					kind: 'text',
					page: input.page,
					color: previous?.color ?? markupPrefs.textColor,
					width: 0,
					fontSize: previous?.fontSize ?? fontSize,
					x: previous?.x ?? roundUnit(x),
					y: previous?.y ?? roundUnit(y),
					w: roundUnit(entry.w),
					h: roundUnit(entry.h),
					text: entry.text,
					background: true,
					table: true,
					...(colors ? { circuitColors: colors } : {}),
					createdAt: previous?.createdAt ?? now,
					updatedAt: now,
					...(previous?.layerId ? { layerId: previous.layerId } : {}),
				});
			}
			x += entry.w + gap;
		}
		if (changes.length > 0) putMarkups(changes);
	}, [markupPrefs.textColor, markupPrefs.textSize, putMarkups, removeMarkups, sheetSizeByPage]);

	// Symbols: the preview under the mouse and which way round the next one goes (markup/useSymbolPlacement.ts).
	const rotateDragRef = React.useRef<(() => boolean) | null>(null);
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

	// What Ctrl+click can land on to switch layers: every layer you can see, not just the active one.
	const { isHiddenMarkup } = markupLayers;
	const pickableMarkupItems = React.useMemo(
		() => markup.items.filter((item) => !isHiddenMarkup(item)),
		[isHiddenMarkup, markup.items],
	);
	useMarkupDrawing({
		scrollerRef,
		tool: drawingTool,
		symbolRotation: symbolPlacement.rotation,
		rotateDragRef,
		style: styleForTool(markupPrefs, markupTool),
		textStyle: { color: markupPrefs.textColor, fontSize: markupPrefs.textSize },
		cloudShape: markupPrefs.cloudShape,
		stamp: stampChoice,
		symbolId: markupPrefs.symbolId,
		pageScales: markup.pageScales,
		onPlaceComment: placeComment,
		onOpenComment: openCommentFromPin,
		author: markupAuthor,
		pageSizes: sheetSizeByPage,
		// Only the layer being drawn on (plus comment pins): a faded layer is there to look at, so a
		// tap near a faint lighting run while drawing power must not pick it up.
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
		onCalibrate: handleCalibrate,
		calibrationStore,
		onPolyChange: setPolyPoints,
		polyControlsRef,
	});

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
	// Sheet overlays: shared placement, this device's fade and hide.
	const overlayView = useOverlayView(authUserId, markupVersionId);
	const visibleOverlaysByPage = React.useMemo(() => {
		const grouped = new Map<number, VisibleOverlay[]>();
		if (load.status !== 'ready') return grouped;
		// The draft being set up stands in for its original, and is always shown: it's being worked on.
		for (const overlay of overlaySetup.displayed) {
			if (overlay.id !== setupDraft?.id && overlayView.view.hidden.has(overlay.id)) continue;
			const sourceSize = load.pageSizes[overlay.sourcePage - 1];
			if (!sourceSize) continue;
			const list = grouped.get(overlay.page) ?? [];
			list.push({ overlay, opacity: overlayOpacity(overlayView.view, overlay.id), sourceSize });
			grouped.set(overlay.page, list);
		}
		return grouped;
	}, [load, overlaySetup.displayed, overlayView.view, setupDraft?.id]);
	visibleOverlaysRef.current = visibleOverlaysByPage;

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



	// ── Layout ──────────────────────────────────────────────────────────────

	const pageSizes = sheets;
	/** The PDF's own pages: what search reads (blank pages have no text). */
	const pdfPageCount = load.status === 'ready' ? load.pageSizes.length : 0;
	// Every page is laid out at the same width, so the widest sheet (in points) sets both the fit
	// width's ceiling and how much zoom it takes to reach MAX_ZOOM_PX_PER_POINT.
	const widestPagePoints = pageSizes.reduce((widest, size) => Math.max(widest, size.width), 0);
	const availablePageWidth = Math.max(0, stageWidth - PAGES_PADDING_PX * 2);
	const fitPageWidth = widestPagePoints > 0 ? Math.min(availablePageWidth, widestPagePoints * MAX_FIT_PX_PER_POINT) : availablePageWidth;
	const maxZoom = widestPagePoints > 0 && fitPageWidth > 0
		? Math.min(MAX_ZOOM_LIMIT, Math.max(MIN_MAX_ZOOM, (MAX_ZOOM_PX_PER_POINT * widestPagePoints) / fitPageWidth))
		: MIN_MAX_ZOOM;
	maxZoomRef.current = maxZoom;
	const pageCssWidth = fitPageWidth * zoom;
	const padding = PAGES_PADDING_PX * zoom;
	const gap = PAGE_GAP_PX * zoom;
	const layout = React.useMemo<PageLayout>(() => {
		// Fractional heights on purpose: rounding each page would add up to a few pixels of drift
		// across a long document and break the "everything scales by the same factor" guarantee.
		const heights = pageSizes.map((size) => (size.width > 0 ? pageCssWidth * (size.height / size.width) : 0));
		const offsets: number[] = [];
		let cursor = padding;
		for (const height of heights) {
			offsets.push(cursor);
			cursor += height + gap;
		}
		return { heights, offsets, gap, pageWidth: pageCssWidth, padding };
	}, [gap, padding, pageCssWidth, pageSizes]);
	layoutRef.current = layout;

	// Open where you left off, once the pages have their real sizes.
	React.useLayoutEffect(() => {
		if (positionRestoredRef.current || load.status !== 'ready' || fitPageWidth <= 0) return;
		const scroller = scrollerRef.current;
		if (!scroller) return;
		positionRestoredRef.current = true;
		const saved = readPdfViewerPosition(authUserId, positionKey);
		if (!saved || saved.page > layout.offsets.length) return;
		const anchor = { index: saved.page - 1, fraction: saved.fraction };
		scroller.scrollTop = scrollTopForAnchor(layout, anchor);
		anchorRef.current = anchor;
		setScroll({ top: scroller.scrollTop, height: scroller.clientHeight });
	}, [authUserId, fitPageWidth, layout, load.status, positionKey]);

	// The fit width changes when the window is resized or a phone rotates (not when a side panel
	// opens any more: stageWidth leaves them out). Every page resizes, so a fixed scrollTop would
	// land on a different page; put the reader back on the same page, the same distance down it.
	React.useLayoutEffect(() => {
		if (!positionRestoredRef.current) return;
		const previous = previousFitWidthRef.current;
		previousFitWidthRef.current = fitPageWidth;
		if (previous === null || previous === fitPageWidth || gestureRef.current) return;
		const scroller = scrollerRef.current;
		const anchor = anchorRef.current;
		if (!scroller || !anchor) return;
		scroller.scrollTop = scrollTopForAnchor(layoutRef.current, anchor);
		setScroll({ top: scroller.scrollTop, height: scroller.clientHeight });
	}, [fitPageWidth]);

	// Keep the document still while the viewer's own furniture comes and goes around it.
	//
	// Above the pages: the markup toolbar (plus its options row, which comes and goes with the tool),
	// the find bar and the paste notice. Beside them on desktop: the page panel and the
	// Comments/Layers panel. Each one used to shove the PDF: down a toolbar's height when you picked
	// up the pencil, half a panel to the left when you opened Comments. So after every render, see
	// how far the scroller (and the pages inside it) moved on screen and pay it back in scroll
	// position, before the browser paints. What you were looking at stays where it was, and what a
	// toolbar or panel now covers is one scroll away.
	//
	// Not for zooms or window resizes: those move the pages on purpose and their own effects (the
	// zoom commit, the fit-width one above) put the reader back. Not mid-pinch either.
	const chromeRef = React.useRef<{ top: number; left: number; zoom: number; fit: number } | null>(null);
	React.useLayoutEffect(() => {
		const body = bodyRef.current;
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		if (!body || !scroller || !pages) {
			chromeRef.current = null;
			return;
		}
		// offsetTop is against the viewer's backdrop, so a phone keyboard moving the whole viewer
		// (visibleViewport) doesn't count: only what's stacked above the pages inside it.
		const next = { top: body.offsetTop, left: scroller.offsetLeft + pages.offsetLeft, zoom, fit: fitPageWidth };
		const previous = chromeRef.current;
		chromeRef.current = next;
		if (!previous || gestureRef.current) return;
		// A document that fits on screen has nowhere to scroll to, so the toolbar would still push it
		// down. The empty block under the pages gives the scroller just enough room to hold the
		// position: never more scroll than holding it needs, and nothing once it isn't needed.
		const holdRoomFor = (top: number): void => {
			const room = scrollRoomRef.current;
			if (!room) return;
			const pagesBottom = pages.offsetTop + pages.offsetHeight;
			room.style.height = `${Math.max(0, Math.ceil(top + scroller.clientHeight - pagesBottom))}px`;
		};
		if (previous.zoom !== zoom || previous.fit !== fitPageWidth) {
			// Already scrolled where it belongs by then; just drop room the new size no longer needs.
			holdRoomFor(scroller.scrollTop);
			return;
		}
		const dy = next.top - previous.top;
		const dx = next.left - previous.left;
		if (dy === 0 && dx === 0) return;
		// A scroller that just grew can already have had its position pulled in by the browser (near
		// the bottom, or the right edge). Start from where it was at the last scroll event in that case.
		const known = lastScrollRef.current;
		const maxTop = scroller.scrollHeight - scroller.clientHeight;
		const maxLeft = scroller.scrollWidth - scroller.clientWidth;
		const fromTop = scroller.scrollTop >= maxTop - 1 ? Math.max(scroller.scrollTop, known.top) : scroller.scrollTop;
		const fromLeft = scroller.scrollLeft >= maxLeft - 1 ? Math.max(scroller.scrollLeft, known.left) : scroller.scrollLeft;
		const top = Math.max(0, fromTop + dy);
		const left = Math.max(0, fromLeft + dx);
		holdRoomFor(top);
		if (dy !== 0) scroller.scrollTop = top;
		if (dx !== 0) scroller.scrollLeft = left;
		lastScrollRef.current = { top: scroller.scrollTop, left: scroller.scrollLeft };
	});

	const pageCount = pageSizes.length;
	// Zoomed in, a page fills the screen on its own; drawing fewer neighbours keeps memory in check.
	const extraRenderedPages = zoom > 1.5 ? 1 : 2;
	// The render where the fit width has just changed (a window resize or a phone rotating; the side
	// panels used to do it too, before stageWidth) still has `scroll` in the OLD layout's pixels:
	// the effect above only puts the reader back on their page after it. Read against the new,
	// narrower layout those pixels point several pages further on, so for that one render the pages
	// actually on screen counted as off screen, threw their canvases away and drew again from
	// nothing. That was the blank PDF every time the side panel opened. Same fix the zoom commit
	// already has: work that render out from the reading position, which doesn't depend on width.
	const fitWidthJustChanged = previousFitWidthRef.current !== null
		&& previousFitWidthRef.current !== fitPageWidth
		&& anchorRef.current !== null
		&& !gestureRef.current;
	const visibleTop = fitWidthJustChanged && anchorRef.current ? scrollTopForAnchor(layout, anchorRef.current) : scroll.top;
	const visiblePages = visiblePagesAt(layout, visibleTop, scroll.height);
	const renderFrom = Math.max(0, visiblePages.first - extraRenderedPages);
	const renderTo = Math.min(pageCount - 1, visiblePages.last + extraRenderedPages);
	const currentPage = visiblePages.current;

	// ── Search ──────────────────────────────────────────────────────────────

	const currentPageRef = React.useRef(currentPage);
	currentPageRef.current = currentPage;
	const searchRef = React.useRef(search);
	searchRef.current = search;

	// A scanned page has no text layer at all, so pdf.js finds nothing to search and nothing to
	// draw a box on. The server OCR'd those pages and kept where each line sits; fetch that the
	// first time someone searches, alongside the text read below. Only for a real server-side
	// version (a local upload hasn't been OCR'd yet), and failure is silent — the viewer then
	// behaves exactly as it did before, saying the document has no searchable text.
	const [ocrLayout, setOcrLayout] = React.useState<NoteDocumentOcrLayout | null>(null);
	React.useEffect(() => {
		if (!textWanted || !markupVersionId) return undefined;
		let cancelled = false;
		void fetchNoteDocumentOcrLayout(markupVersionId)
			.then((layout) => {
				if (!cancelled) setOcrLayout(layout);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [markupVersionId, textWanted]);
	const ocrLayoutRef = React.useRef<NoteDocumentOcrLayout | null>(null);
	/** Which layout the page texts currently in pageTextsRef were built from. */
	const textsOcrLayoutRef = React.useRef<NoteDocumentOcrLayout | null>(null);
	ocrLayoutRef.current = ocrLayout;

	// Read page text one page at a time, in order, the first time anyone searches. Matches
	// show up as pages come in, so a long document is useful before it's fully read.
	React.useEffect(() => {
		if (!textWanted || load.status !== 'ready') return;
		const { pdf } = load;
		const total = load.pageSizes.length;
		let cancelled = false;
		void (async () => {
			// The OCR boxes come over the network; reading the text layer is local. On a scan
			// every page's text layer is EMPTY, so the read finishes in milliseconds and always
			// won that race — and this loop never revisits a page it has already read. The
			// result was a scanned document that searched correctly, highlighted nothing, and
			// told you it had no searchable text, because every page had been recorded as empty
			// before the thing that fills them arrived.
			//
			// So the pages are re-read when the layout lands. Only a scan has a layout at all (a
			// digital PDF stores none), and a scan's text layer is empty, so re-reading one
			// costs essentially nothing. The search is reset too, or it would keep the matches
			// it found before — which is to say none.
			if (textsOcrLayoutRef.current !== ocrLayout) {
				textsOcrLayoutRef.current = ocrLayout;
				if (pageTextsRef.current.length > 0) {
					pageTextsRef.current = [];
					setPageTextsRead(0);
					setSearch(EMPTY_SEARCH);
				}
			}
			const texts = pageTextsRef.current;
			let lastFlush = performance.now();
			for (let index = texts.length; index < total; index += 1) {
				let pageText: PdfPageText;
				try {
					pageText = await readPdfPageText(pdf, index + 1);
				} catch (error) {
					// Closing the viewer destroys the document mid-read; that's not worth a log line.
					if (cancelled) return;
					console.error(`[pdf-viewer] failed while reading text on page ${index + 1}`, error);
					pageText = EMPTY_PDF_PAGE_TEXT;
				}
				// Only where the page itself has nothing: a text layer is exact and OCR is a
				// guess, so a digital page is never second-guessed, and a mixed PDF uses each
				// source on the pages it actually applies to.
				if (!pageText.hasText) {
					const ocrLines = ocrLayoutRef.current?.pages?.[String(index + 1)];
					if (ocrLines && ocrLines.length > 0) pageText = buildOcrPageText(ocrLines);
				}
				if (cancelled || pageTextsRef.current !== texts) return;
				texts.push(pageText);
				const now = performance.now();
				if (index === total - 1 || now - lastFlush > TEXT_READ_FLUSH_MS) {
					lastFlush = now;
					setPageTextsRead(texts.length);
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [load, ocrLayout, textWanted]);

	// Wait for typing to settle; re-scanning a long PDF on every keystroke is just heat.
	React.useEffect(() => {
		const timer = window.setTimeout(() => {
			const needle = foldSearchQuery(searchQuery);
			if (needle === searchNeedleRef.current) return;
			searchNeedleRef.current = needle;
			// Like a browser's find: the first hit shown is the next one from where you're reading.
			// Search works in PDF pages; start from the last real page at or before the one on screen.
			const onScreen = sheetsRef.current.slice(0, Math.max(1, currentPageRef.current)).reverse().find((sheet) => sheet.pdfPage !== null);
			searchStartPageRef.current = Math.max(0, (onScreen?.pdfPage ?? 1) - 1);
			setActiveMatch(-1);
			setSearchNeedle(needle);
			if (needle) setTextWanted(true);
		}, SEARCH_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [searchQuery]);

	// Search whatever pages have been read since last time; earlier results are kept as-is.
	React.useEffect(() => {
		setSearch((previous) => {
			if (!searchNeedle) return previous.needle ? EMPTY_SEARCH : previous;
			const pages = pageTextsRef.current;
			const fresh = previous.needle !== searchNeedle || previous.searchedPages > pages.length;
			if (!fresh && previous.searchedPages === pages.length) return previous;
			const base = fresh ? { ...EMPTY_SEARCH, needle: searchNeedle } : previous;
			const matches = base.matches.slice();
			let hasText = base.hasText;
			for (let index = base.searchedPages; index < pages.length; index += 1) {
				if (pages[index].hasText) hasText = true;
				findMatchesOnPage(pages[index], index, searchNeedle, MAX_SEARCH_MATCHES - matches.length, matches);
			}
			return { needle: searchNeedle, matches, searchedPages: pages.length, hasText };
		});
	}, [pageTextsRead, searchNeedle]);

	// Pick the first hit at or after the page you were on; wrap to the top once every page is read.
	React.useEffect(() => {
		if (activeMatch >= 0 || search.matches.length === 0) return;
		const startPage = searchStartPageRef.current;
		let index = search.matches.findIndex((match) => match.pageIndex >= startPage);
		if (index < 0 && search.searchedPages >= pdfPageCount) index = 0;
		if (index < 0) return;
		setActiveMatch(index);
		setMatchJumpTick((tick) => tick + 1);
	}, [activeMatch, pdfPageCount, search]);

	const scrollToMatch = React.useCallback((match: PdfSearchMatch): void => {
		const scroller = scrollerRef.current;
		const pages = pagesRef.current;
		const layout = layoutRef.current;
		const rect = match.rects[0];
		if (!scroller || !pages || !rect || gestureRef.current) return;
		const sheetIndex = sheetIndexByPageRef.current.get(match.pageIndex + 1) ?? -1;
		const pageTop = layout.offsets[sheetIndex];
		const pageHeight = layout.heights[sheetIndex];
		if (pageTop === undefined || !pageHeight) return;
		// Only move when the hit isn't comfortably on screen already, so stepping through hits
		// on the same screen doesn't make the page jump about.
		const top = pages.offsetTop + pageTop + rect.top * pageHeight;
		const height = rect.height * pageHeight;
		const margin = Math.min(80, scroller.clientHeight * 0.15);
		if (top < scroller.scrollTop + margin || top + height > scroller.scrollTop + scroller.clientHeight - margin) {
			scroller.scrollTop = Math.max(0, top - scroller.clientHeight * 0.35);
		}
		const left = pages.offsetLeft + layout.padding + rect.left * layout.pageWidth;
		const width = rect.width * layout.pageWidth;
		if (left < scroller.scrollLeft || left + width > scroller.scrollLeft + scroller.clientWidth) {
			scroller.scrollLeft = Math.max(0, left + width / 2 - scroller.clientWidth / 2);
		}
	}, []);

	React.useEffect(() => {
		const match = searchRef.current.matches[activeMatch];
		if (match) scrollToMatch(match);
	}, [activeMatch, matchJumpTick, scrollToMatch]);

	const stepMatch = React.useCallback((direction: 1 | -1): void => {
		const total = searchRef.current.matches.length;
		if (total === 0) return;
		setActiveMatch((current) => (current < 0 ? (direction > 0 ? 0 : total - 1) : (current + direction + total) % total));
		// Bumped even when the index doesn't change (one hit, pressing next) so it scrolls back to it.
		setMatchJumpTick((tick) => tick + 1);
	}, []);

	const openSearch = React.useCallback((): void => {
		setSearchOpen(true);
		// Already open (Ctrl+F again): put the cursor back in the box.
		searchInputRef.current?.focus();
		searchInputRef.current?.select();
	}, []);

	const closeSearch = React.useCallback((): void => {
		searchOpenRef.current = false;
		setSearchOpen(false);
	}, []);

	React.useEffect(() => {
		if (!searchOpen) return;
		searchInputRef.current?.focus();
		searchInputRef.current?.select();
	}, [searchOpen]);

	const handleSearchKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>): void => {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		stepMatch(event.shiftKey ? -1 : 1);
		// On a phone the keyboard covers half the hit you just asked to see.
		if (isCoarsePointer) event.currentTarget.blur();
	}, [isCoarsePointer, stepMatch]);

	const highlightsByPage = React.useMemo(() => {
		const byPage = new Map<number, PdfPageHighlight[]>();
		if (!searchOpen) return byPage;
		search.matches.forEach((match, index) => {
			const list = byPage.get(match.pageIndex);
			if (list) list.push({ index, rects: match.rects });
			else byPage.set(match.pageIndex, [{ index, rects: match.rects }]);
		});
		return byPage;
	}, [search.matches, searchOpen]);
	const activeMatchPageIndex = searchOpen ? (search.matches[activeMatch]?.pageIndex ?? -1) : -1;
	const { undo: markupUndo, redo: markupRedo } = markup;

	// Keyboard: Ctrl+F searches (instead of the browser's find, which can't see inside a canvas),
	// Enter/F3 step through hits, Escape closes (search, then the page panel, then the viewer),
	// Page Up/Down and Left/Right move a page, Home/End jump to the ends, Up/Down scroll a little.
	// The page keys are ignored while typing in a text box.
	React.useEffect(() => {
		const onKeyDown = (event: KeyboardEvent): void => {
			const key = event.key.toLowerCase();
			if (markupToolRef.current) {
				const typing = event.target instanceof HTMLElement && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable);
				// A path or area in progress: Enter finishes it, Backspace takes back a point, Escape drops it.
				const poly = polyControlsRef.current;
				if (poly && poly.count() > 0 && !typing) {
					if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'Backspace' || event.key === 'Delete') {
						event.preventDefault();
						if (event.key === 'Escape') poly.cancel();
						else if (event.key === 'Enter') poly.finish();
						else poly.undoPoint();
						return;
					}
				}
				if (event.key === 'Escape' && markupToolRef.current === 'calibrate') {
					event.preventDefault();
					closeScalePanelRef.current();
					return;
				}
				// Escape peels one layer at a time: finish the text being typed, then drop the
				// selection, then leave markup mode, all before it does anything else.
				if (event.key === 'Escape') {
					event.preventDefault();
					if (textEditRef.current) commitTextEditRef.current();
					else if (selectedMarkupIdsRef.current.size > 0) selectOnlyMarkup(null);
					else if (markupPanelOpenRef.current) closeMarkupPanelRef.current();
					else setMarkupTool(null);
					return;
				}
				if (!typing && (event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
					event.preventDefault();
					if (key === 'y' || event.shiftKey) markupRedo();
					else markupUndo();
					return;
				}
				if (!typing && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
					// Cut/copy/paste only mean the markup clipboard while the select tool is active and
					// nothing is being typed — otherwise they stay the browser's, so copying text out of
					// a comment still works.
					if (key === 'a' && markupToolRef.current === 'select') {
						event.preventDefault();
						selectAllOnCurrentPage();
						return;
					}
					if (key === 'c' && selectedMarkupIdsRef.current.size > 0) {
						event.preventDefault();
						copySelectedMarkup();
						return;
					}
					if (key === 'x' && selectedMarkupIdsRef.current.size > 0) {
						event.preventDefault();
						cutSelectedMarkup();
						return;
					}
					if (key === 'v' && markupToolRef.current === 'select') {
						event.preventDefault();
						pasteMarkup();
						return;
					}
				}
				if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
					if ((event.key === 'Delete' || event.key === 'Backspace') && selectedMarkupIdRef.current) {
						event.preventDefault();
						deleteSelectedMarkup();
						return;
					}
					const nudge = MARKUP_NUDGE[event.key];
					if (nudge && selectedMarkupIdRef.current) {
						event.preventDefault();
						const step = event.shiftKey ? 10 : 1;
						nudgeSelectedMarkup(nudge[0] * step, nudge[1] * step);
						return;
					}
					const shortcutTool = MARKUP_TOOL_KEYS[key];
					if (shortcutTool) {
						event.preventDefault();
						selectMarkupTool(shortcutTool);
						return;
					}
				}
			}
			if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'f') {
				event.preventDefault();
				openSearch();
				return;
			}
			if (event.key === 'F3' || ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'g')) {
				if (!searchOpenRef.current) return;
				event.preventDefault();
				stepMatch(event.shiftKey ? -1 : 1);
				return;
			}
			if (event.key === 'Escape') {
				if (searchOpenRef.current) closeSearch();
				else if (markupPanelOpenRef.current) closeMarkupPanelRef.current();
				else if (navigatorOpenRef.current) closeNavigator();
				else requestClose();
				return;
			}
			const target = event.target as HTMLElement | null;
			if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			const scroller = scrollerRef.current;
			const pageTotal = layoutRef.current.offsets.length;
			if (!scroller || pageTotal === 0) return;
			const current = findLastAtOrBefore(layoutRef.current.offsets, scroller.scrollTop + scroller.clientHeight * 0.35) + 1;
			let handled = true;
			switch (event.key) {
				case 'PageDown':
				case 'ArrowRight':
					goToPage(current + 1);
					break;
				case 'PageUp':
				case 'ArrowLeft':
					goToPage(current - 1);
					break;
				case 'Home':
					goToPage(1);
					break;
				case 'End':
					goToPage(pageTotal);
					break;
				case 'ArrowDown':
					scroller.scrollBy({ top: ARROW_KEY_SCROLL_PX });
					break;
				case 'ArrowUp':
					scroller.scrollBy({ top: -ARROW_KEY_SCROLL_PX });
					break;
				default:
					handled = false;
			}
			if (handled) event.preventDefault();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [closeNavigator, closeSearch, copySelectedMarkup, cutSelectedMarkup, deleteSelectedMarkup, goToPage, markupRedo, markupUndo, nudgeSelectedMarkup, openSearch, pasteMarkup, requestClose, selectAllOnCurrentPage, selectMarkupTool, selectOnlyMarkup, stepMatch]);

	const searchTotal = search.matches.length;
	const readingText = textWanted && pageTextsRead < pdfPageCount;
	const searchPending = foldSearchQuery(searchQuery) !== searchNeedle || search.needle !== searchNeedle || readingText;
	const searchStatus = !searchNeedle
		? ''
		: searchTotal > 0
			? `${activeMatch >= 0 ? activeMatch + 1 : '–'} / ${searchTotal}${searchTotal >= MAX_SEARCH_MATCHES ? '+' : ''}${readingText ? '…' : ''}`
			: searchPending
				? t('documents.searchSearching')
				// No text at all means a scan (a picture of pages), not a PDF that happens to lack the word.
				: search.hasText
					? t('documents.searchNoMatches')
					: t('documents.searchNoText');

	const subtitle = load.status === 'ready'
		? `${t('documents.pageLabel')} ${currentPage} / ${pageCount}`
		: load.status === 'loading'
			? t('documents.viewerLoading')
			: null;
	const errorMessage = load.status === 'error'
		? load.reason === 'offline'
			? t('documents.downloadOffline')
			: load.reason === 'password'
				? t('documents.viewerPassword')
				: t('documents.viewerFailed')
		: null;

	// Touches, pointers and clicks inside the viewer must not bubble (through the portal, in
	// React's tree) into the attachment sheet or browser it was opened from, or scrolling a PDF
	// would drag the sheet or switch its tabs.
	const stopPropagation = (event: React.SyntheticEvent): void => event.stopPropagation();

	// Named pageNavigator, not navigator: that would shadow window.navigator, which the load
	// effect above reads for navigator.onLine.
	const pageNavigator = load.status === 'ready' && navigatorOpen ? (
		<PdfPageNavigator
			pdf={load.pdf}
			sheets={sheets}
			onAddBlankPage={canMarkup ? addBlankPageAfter : undefined}
			onRemoveBlankPage={canMarkup ? markup.removeBlankPage : undefined}
			currentPage={currentPage}
			variant={isCoarsePointer ? 'sheet' : 'side'}
			cache={thumbnailCacheRef.current}
			t={t}
			pageNames={markup.pageNames}
			outlineTitles={outlineTitles}
			canRename={canMarkup}
			onRenamePage={markup.setPageName}
			onSelectPage={handleSelectPage}
			onClose={closeNavigator}
		/>
	) : null;

	// A function of the variant because the desktop dropdown is rendered inside its header button's
	// anchor and the phone sheet at the bottom of the viewer: same panel, two places.
	const bookmarksPanel = load.status === 'ready' && bookmarksOpen
		? (variant: 'popover' | 'sheet'): React.JSX.Element => (
			<PdfBookmarksPanel
				variant={variant}
				t={t}
				bookmarks={markup.bookmarks}
				pageNames={shownPageNames}
				pageLabels={pageLabelByPage}
				currentPage={currentPage}
				canEdit={canMarkup}
				outline={pdfOutline}
				onAdd={addBookmark}
				onOpen={openBookmark}
				onRename={renameBookmark}
				onRemove={deleteBookmark}
				onOpenPage={openOutlinePage}
				onClose={closeBookmarks}
			/>
		)
		: null;

	const selectedMarkup = selectedMarkupId ? markup.items.find((item) => item.id === selectedMarkupId) ?? null : null;
	// What the colour and size controls act on: the selected markup when using Select, the note or
	// callout being typed when using Text or Callout, otherwise the current tool's defaults.
	let styleControls: MarkupStyleControls | null = null;
	if (markupTool === 'select') {
		if (selectedMarkup) {
			if (selectedMarkup.kind === 'text' || selectedMarkup.kind === 'callout') {
				styleControls = { family: 'text', color: selectedMarkup.color, size: selectedMarkup.fontSize };
			} else if (selectedMarkup.kind === 'stamp' || selectedMarkup.kind === 'symbol' || selectedMarkup.kind === 'strut' || selectedMarkup.kind === 'comment') {
				styleControls = { family: 'colors', color: selectedMarkup.color, size: 0 };
			} else {
				styleControls = {
					family: selectedMarkup.kind === 'ink' && selectedMarkup.highlighter ? 'highlighter' : 'pen',
					color: selectedMarkup.color,
					size: selectedMarkup.width,
				};
			}
		}
	} else if (markupTool === 'text' || markupTool === 'callout') {
		const typing = textEdit && textEdit.markup.kind !== 'stamp' ? textEdit.markup : null;
		styleControls = { family: 'text', color: typing?.color ?? markupPrefs.textColor, size: typing?.fontSize ?? markupPrefs.textSize };
	} else if (markupTool === 'comment') {
		styleControls = { family: 'colors', color: pendingComment?.color ?? markupPrefs.commentColor, size: 0 };
	} else if (markupTool === 'symbol') {
		// Symbols are placed in the pen colour.
		styleControls = { family: 'colors', color: markupPrefs.penColor, size: 0 };
	} else if (markupTool && markupTool !== 'eraser' && markupTool !== 'stamp' && markupTool !== 'calibrate') {
		const toolStyle = styleForTool(markupPrefs, markupTool);
		styleControls = { family: markupTool === 'highlighter' ? 'highlighter' : 'pen', color: toolStyle.color, size: toolStyle.width };
	}

	const handleMarkupStyleChange = (patch: { color?: string; size?: number }): void => {
		if (markupTool === 'select' && selectedMarkup) {
			const next = { ...selectedMarkup, updatedAt: Date.now() } as Markup;
			if (patch.color) next.color = patch.color;
			if (patch.size !== undefined) {
				if ((next.kind === 'text' || next.kind === 'callout') && (selectedMarkup.kind === 'text' || selectedMarkup.kind === 'callout')) {
					next.fontSize = patch.size;
					// Keep the stored height roughly right until it's next edited and re-measured.
					next.h = roundUnit((selectedMarkup.h * patch.size) / selectedMarkup.fontSize);
					if (next.kind === 'callout') next.width = calloutStrokeWidth(patch.size);
				} else if (next.kind !== 'text' && next.kind !== 'callout' && next.kind !== 'stamp' && next.kind !== 'symbol' && next.kind !== 'strut' && next.kind !== 'comment') {
					next.width = patch.size;
				}
			}
			putMarkup(next);
			return;
		}
		if (markupTool === 'text' || markupTool === 'callout') {
			updateMarkupPrefs({
				...(patch.color ? { textColor: patch.color } : {}),
				...(patch.size !== undefined ? { textSize: patch.size } : {}),
			});
			const current = textEditRef.current;
			if (current && current.markup.kind !== 'stamp') {
				const edited: TypedMarkup = current.markup.kind === 'callout'
					? {
						...current.markup,
						...(patch.color ? { color: patch.color } : {}),
						...(patch.size !== undefined ? { fontSize: patch.size, width: calloutStrokeWidth(patch.size) } : {}),
					}
					: {
						...current.markup,
						...(patch.color ? { color: patch.color } : {}),
						...(patch.size !== undefined ? { fontSize: patch.size } : {}),
					};
				const next = { ...current, markup: edited };
				textEditRef.current = next;
				setTextEdit(next);
			}
			return;
		}
		if (markupTool === 'comment') {
			const color = patch.color;
			if (color) {
				updateMarkupPrefs({ commentColor: color });
				setPendingComment((current) => (current ? { ...current, color } : current));
			}
			return;
		}
		if (markupTool === 'highlighter') {
			updateMarkupPrefs({
				...(patch.color ? { highlighterColor: patch.color } : {}),
				...(patch.size !== undefined ? { highlighterWidth: patch.size } : {}),
			});
			return;
		}
		updateMarkupPrefs({
			...(patch.color ? { penColor: patch.color } : {}),
			...(patch.size !== undefined ? { penWidth: patch.size } : {}),
		});
	};

	const noScaleLabel = t('documents.markupNoScale');
	const openCommentMarkup = openCommentId
		? markup.items.find((item): item is CommentMarkup => item.id === openCommentId && item.kind === 'comment') ?? null
		: null;
	const panelComment = pendingComment
		? { markup: pendingComment, isNew: true }
		: openCommentMarkup
			? { markup: openCommentMarkup, isNew: false }
			: null;
	const currentSheet = sheets[currentPage - 1] ?? null;
	const overlaySources = load.status === 'ready'
		? load.pageSizes.map((_size, index) => ({ pdfPage: index + 1, position: pageLabelByPage.get(index + 1) ?? index + 1, name: shownPageNames.get(index + 1) ?? '' }))
		: [];
	const setup = overlaySetup.setup;
	const setupSheet = setup ? sheets.find((sheet) => sheet.page === setup.overlay.page) ?? null : null;
	const overlayChoicesFor = (sheetPdfPage: number | null) => overlaySources.filter((source) => source.pdfPage !== sheetPdfPage);
	const startOverlayAlign = (): void => {
		if (!setupDraft) return;
		overlayAlign.start(setupDraft.id);
		// Phones: the panel is a sheet over the page, and its backdrop took the first tap on the page
		// to mean "close", along with the instructions that were in it. So it goes as soon as lining
		// up starts and the guide on the page takes over. On desktop it sits beside the page and stays.
		if (isCoarsePointer) closeMarkupPanel();
	};
	/** A page picked in the Layers tab: a draft of it over the sheet on screen, straight into setup. */
	const startNewOverlay = (sourcePage: number): void => {
		if (load.status !== 'ready' || !currentSheet) return;
		const sourceSize = load.pageSizes[sourcePage - 1];
		if (!sourceSize) return;
		// Tinted from the start so it reads apart from the sheet's own linework, in a colour this
		// sheet's other overlays aren't using.
		const used = new Set(markup.overlays.filter((overlay) => overlay.page === currentSheet.page).map((overlay) => overlay.tint));
		overlaySetup.startNew({
			id: createMarkupId(),
			page: currentSheet.page,
			sourcePage,
			matrix: fitMatrix(sourceSize, currentSheet),
			tint: OVERLAY_TINTS.find((tint) => !used.has(tint)) ?? OVERLAY_TINTS[0],
			createdAt: Date.now(),
		});
	};
	const endOverlaySetup = (save: boolean): void => {
		overlayAlign.cancel();
		overlayAlign.dismiss();
		if (save) overlaySetup.commit();
		else overlaySetup.cancel();
	};
	const alignTarget = overlayAlign.alignment ?? overlayAlign.done;
	const alignOverlay = alignTarget && setupDraft?.id === alignTarget.id ? setupDraft : null;
	const overlayAlignGuide = load.status === 'ready' && alignOverlay ? (
		<OverlayAlignGuide
			t={t}
			overlayName={overlaySourceLabel(t, overlaySources, alignOverlay.sourcePage)}
			color={alignOverlay.tint ?? OVERLAY_TINTS[0]}
			isCoarsePointer={isCoarsePointer}
			picking={overlayAlign.alignment
				? { picked: overlayAlign.alignment.from.length + overlayAlign.alignment.to.length, tooClose: overlayAlign.alignment.tooClose }
				: null}
			onUndo={overlayAlign.undoPoint}
			onCancel={overlayAlign.cancel}
			onStartOver={overlayAlign.startOver}
			// Back to the setup panel for the nudging (reopened on a phone, where lining up closed it).
			onFineTune={() => {
				overlayAlign.dismiss();
				openLayersPanel();
			}}
			commitLabel={t(setup?.isNew === false ? 'documents.overlaySave' : 'documents.overlayAddToLayers')}
			onCommit={() => endOverlaySetup(true)}
		/>
	) : null;
	const markupPanel = markupPanelOpen && load.status === 'ready' ? (
		<MarkupPanel
			variant={isCoarsePointer ? 'sheet' : 'side'}
			tab={markupPanelTab}
			onTabChange={setMarkupPanelTab}
			onAddComment={startAddingComment}
			onToggleResolvedFor={toggleResolvedFromList}
			currentUserId={props.authUserId ?? null}
			onAddReply={addReplyToOpenComment}
			onDeleteReply={deleteReply}
			items={markup.items}
			replies={markup.replies}
			selectedId={selectedMarkupId ?? openCommentId}
			comment={panelComment}
			commentText={commentText}
			canEdit={canMarkup}
			t={t}
			onReveal={handleRevealFromList}
			onBackToList={showMarkupList}
			onCommentChange={setCommentBuffer}
			onCommentSave={saveOpenComment}
			onCommentPost={postComment}
			onCommentCancel={cancelComment}
			onToggleResolved={toggleCommentResolved}
			onDeleteComment={deleteOpenComment}
			onClose={closeMarkupPanel}
			pageScales={markup.pageScales}
			noScaleLabel={noScaleLabel}
			pageLabels={pageLabelByPage}
			layersTab={setup ? (
				// Setting one overlay up takes the whole tab (markup/OverlaySetupPanel.tsx).
				<OverlaySetupPanel
					t={t}
					setup={setup}
					sheetSize={sheetSizeByPage.get(setup.overlay.page) ?? null}
					sources={overlaySources}
					choices={overlayChoicesFor(setupSheet?.pdfPage ?? null)}
					opacity={overlayOpacity(overlayView.view, setup.overlay.id)}
					onSetOpacity={(opacity) => overlayView.setOpacity(setup.overlay.id, opacity)}
					aligning={overlayAligning}
					onAlign={startOverlayAlign}
					onCancelAlign={overlayAlign.cancel}
					onChange={overlaySetup.change}
					onPickSource={(sourcePage) => {
						const sourceSize = load.pageSizes[sourcePage - 1];
						const sheetSize = sheetSizeByPage.get(setup.overlay.page);
						if (!sourceSize || !sheetSize) return;
						overlayAlign.cancel();
						overlayAlign.dismiss();
						overlaySetup.change({ ...setup.overlay, sourcePage, matrix: fitMatrix(sourceSize, sheetSize) });
					}}
					onCoarse={overlaySetup.setCoarse}
					onCommit={() => endOverlaySetup(true)}
					onCancel={() => endOverlaySetup(false)}
				/>
			) : (
				<MarkupLayersTab
					t={t}
					canEdit={canMarkup}
					layers={markupLayers}
					after={currentSheet ? (
						<SheetOverlayRows
							t={t}
							canEdit={canMarkup}
							sheetPdfPage={currentSheet.pdfPage}
							sources={overlaySources}
							overlays={markup.overlays.filter((overlay) => overlay.page === currentSheet.page)}
							view={overlayView.view}
							onSetHidden={overlayView.setHidden}
							onSetOpacity={overlayView.setOpacity}
							onPick={startNewOverlay}
							onEdit={(id) => {
								// Adjusting one you've hidden: you'll want to see it.
								if (overlayView.view.hidden.has(id)) overlayView.setHidden(id, false);
								overlaySetup.startEdit(id);
							}}
							onChange={putOverlay}
							onRemove={removeOverlay}
						/>
					) : null}
				/>
			)}
		/>
	) : null;
	const showMarkupListButton = load.status === 'ready' && (canMarkup || markup.items.length > 0);
	const openCommentCount = markup.items.reduce((count, item) => count + (item.kind === 'comment' && item.status === 'open' ? 1 : 0), 0);
	// Sync status for this version's markup: always on desktop, only when something's not right on phones.
	const showSyncIndicator = load.status === 'ready' && Boolean(markupVersionId) && (canMarkup || markup.items.length > 0);
	const syncTone: 'synced' | 'connecting' | 'waiting' | 'offline' | 'denied' = markup.syncState === 'synced'
		? 'synced'
		: markup.syncState === 'denied'
			? 'denied'
			: markup.syncState === 'offline' || markup.syncState === 'local'
				? (markup.unsynced ? 'waiting' : 'offline')
				: 'connecting';
	const syncLabel = t({
		synced: 'documents.markupSyncSynced',
		connecting: 'documents.markupSyncConnecting',
		waiting: 'documents.markupSyncWaiting',
		offline: 'documents.markupSyncOffline',
		denied: 'documents.markupSyncDenied',
	}[syncTone]);

	// The scale shown and set is the page being calibrated, otherwise the page in view.
	const scalePage = calibrationPage ?? Math.max(1, currentPage);
	const scaleForPage = markup.pageScales.get(scalePage) ?? null;
	const markupBar = canMarkup && markupTool && load.status === 'ready' ? (
		<MarkupToolbar
			measure={MEASURE_TOOLS.has(markupTool) ? {
				scaleLabel: scaleLabel(scaleForPage, t),
				hasScale: scaleForPage !== null,
				scaleOpen: scalePanelOpen,
				onToggleScale: () => (scalePanelOpen ? closeScalePanel() : setScalePanelOpen(true)),
				polyPoints,
				onFinishPoly: () => polyControlsRef.current?.finish(),
				onUndoPolyPoint: () => polyControlsRef.current?.undoPoint(),
			} : null}
			panel={scalePanelOpen && MEASURE_TOOLS.has(markupTool) ? (
				<MarkupScalePanel
					key={`${scalePage}:${calibrationPage !== null ? 'calibrate' : 'set'}`}
					placement={isCoarsePointer ? 'bottom' : 'top'}
					page={scalePage}
					scale={scaleForPage}
					calibration={calibrationPage !== null ? calibrationStore : null}
					t={t}
					onApply={(fields) => setPageScale(scalePage, { ...fields, page: scalePage, updatedAt: Date.now() })}
					onApplyCalibration={(fields) => {
						setPageScale(scalePage, { ...fields, page: scalePage, updatedAt: Date.now() });
						closeScalePanel();
					}}
					onStartCalibrate={startCalibrating}
					onRemove={() => setPageScale(scalePage, null)}
					onClose={closeScalePanel}
				/>
			) : null}
			placement={isCoarsePointer ? 'bottom' : 'top'}
			tool={markupTool}
			styleControls={styleControls}
			cloudShape={markupPrefs.cloudShape}
			stampPreset={markupPrefs.stampPreset}
			onCloudShapeChange={(cloudShape) => updateMarkupPrefs({ cloudShape })}
			onStampPresetChange={(stampPreset) => updateMarkupPrefs({ stampPreset })}
			symbolId={markupPrefs.symbolId}
			recentSymbols={markupPrefs.recentSymbols}
			symbolRotation={symbolPlacement.rotation}
			onRotateSymbol={symbolPlacement.canRotate ? symbolPlacement.rotate : null}
			onSymbolChange={(symbolId) => updateMarkupPrefs({
				symbolId,
				recentSymbols: [symbolId, ...markupPrefs.recentSymbols.filter((id) => id !== symbolId)].slice(0, MAX_RECENT_SYMBOLS),
			})}
			canRotate={markupTool === 'select' && selectedMarkup?.kind === 'symbol'}
			onRotateSelection={rotateSelectedMarkup}
			hasSelection={markupTool === 'select' && selectedMarkupIds.size > 0}
			// A lone comment pin is selectable but not copyable, so Cut and Copy stay hidden rather
			// than sitting there doing nothing when you tap them.
			canCopy={markupTool === 'select' && selectionHasCopyable}
			canUndo={markup.canUndo}
			canRedo={markup.canRedo}
			isCoarsePointer={isCoarsePointer}
			t={t}
			onToolChange={selectMarkupTool}
			onStyleChange={handleMarkupStyleChange}
			onDeleteSelection={deleteSelectedMarkup}
			marqueeEnabled={marqueeEnabled}
			onMarqueeEnabledChange={setMarqueeEnabled}
			canPaste={clipboardReady}
			onCut={cutSelectedMarkup}
			onCopy={copySelectedMarkup}
			onPaste={pasteMarkup}
			onUndo={markupUndo}
			onRedo={markupRedo}
			onDone={() => setMarkupTool(null)}
			// Always there while marking up, even with only Base: the chip is the quickest way to Layers.
			layers={{
				entries: markupLayers.entries,
				activeId: markupLayers.view.active,
				onOpen: openLayersPanel,
				onMoveSelection: moveSelectionToLayer,
			}}
		/>
	) : null;

	const content = (
		<div
			className={styles.backdrop}
			role="presentation"
			data-keyboard={visibleViewport ? 'open' : undefined}
			style={visibleViewport ? { top: visibleViewport.top, height: visibleViewport.height, bottom: 'auto' } : undefined}
			onClick={stopPropagation}
			onPointerDown={stopPropagation}
			onTouchStart={stopPropagation}
			onTouchMove={stopPropagation}
			onTouchEnd={stopPropagation}
		>
			<section className={styles.viewer} role="dialog" aria-modal="true" aria-label={namedDocument.fileName}>
				<header className={styles.header}>
					<button type="button" className={styles.button} onClick={requestClose}>
						<FontAwesomeIcon icon={faArrowLeft} />
						<span className={styles.buttonLabel}>{t('common.back')}</span>
					</button>
					<div className={styles.titleWrap}>
						<h2 className={styles.title} title={namedDocument.fileName}>{namedDocument.fileName}</h2>
						{subtitle ? <p className={`${styles.subtitle}${load.status === 'ready' ? ` ${styles.desktopOnly}` : ''}`}>{subtitle}</p> : null}
					</div>
					<div className={styles.toolbar}>
						{load.status === 'ready' ? (
							<>
								{canMarkup ? (
									<button
										type="button"
										className={`${styles.iconButton}${markupTool ? ` ${styles.iconButtonActive}` : ''}`}
										onClick={() => (markupTool ? setMarkupTool(null) : openMarkup())}
										aria-label={t('documents.markup')}
										aria-pressed={Boolean(markupTool)}
										title={t('documents.markup')}
									>
										<FontAwesomeIcon icon={faPen} />
									</button>
								) : null}
								{showSyncIndicator ? (
									<span
										className={`${styles.syncIndicator}${syncTone === 'synced' ? ` ${styles.desktopOnly}` : ''}`}
										data-tone={syncTone}
										role="status"
										aria-label={syncLabel}
										title={syncLabel}
									>
										<FontAwesomeIcon
											icon={syncTone === 'synced' ? faCloud : syncTone === 'connecting' ? faArrowsRotate : syncTone === 'denied' ? faTriangleExclamation : faCloudArrowUp}
											spin={syncTone === 'connecting'}
										/>
									</span>
								) : null}
								{showMarkupListButton ? (
									<button
										type="button"
										className={`${styles.iconButton}${markupPanelOpen && markupPanelTab !== 'layers' ? ` ${styles.iconButtonActive}` : ''}`}
										onClick={() => {
											// Left on the Layers tab by the button beside this one: comments are what this
											// button promises, so it goes back to them rather than reopening Layers.
											if (markupPanelTab === 'layers') {
												setMarkupPanelTab('comments');
												if (!markupPanelOpen) toggleMarkupPanel();
												return;
											}
											toggleMarkupPanel();
										}}
										aria-label={openCommentCount > 0 ? `${t('documents.markupComments')}: ${openCommentCount} ${t('documents.markupCommentOpen')}` : t('documents.markupComments')}
										aria-pressed={markupPanelOpen && markupPanelTab !== 'layers'}
										title={t('documents.markupComments')}
									>
										<FontAwesomeIcon icon={faCommentDots} />
										{/* Open comments at a glance, without scrolling the set looking for pins. */}
										{openCommentCount > 0 ? <span className={styles.iconBadge} aria-hidden="true">{openCommentCount > 99 ? '99+' : openCommentCount}</span> : null}
									</button>
								) : null}
								{showMarkupListButton ? (
									// Its own button: found only as a third tab behind Comments, nobody found it at all.
									<button
										type="button"
										className={`${styles.iconButton}${markupPanelOpen && markupPanelTab === 'layers' ? ` ${styles.iconButtonActive}` : ''}`}
										onClick={() => (markupPanelOpen && markupPanelTab === 'layers' ? closeMarkupPanel() : openLayersPanel())}
										aria-label={t('documents.markupTabLayers')}
										aria-pressed={markupPanelOpen && markupPanelTab === 'layers'}
										title={t('documents.markupTabLayers')}
									>
										<FontAwesomeIcon icon={faLayerGroup} />
									</button>
								) : null}
								<button
									type="button"
									className={`${styles.iconButton}${searchOpen ? ` ${styles.iconButtonActive}` : ''}`}
									onClick={() => (searchOpen ? closeSearch() : openSearch())}
									aria-label={t('documents.search')}
									aria-pressed={searchOpen}
									title={t('documents.search')}
								>
									<FontAwesomeIcon icon={faMagnifyingGlass} />
								</button>
								{/* Phones reach bookmarks from the page pill instead (desktopOnly hides this on touch). */}
								<div className={`${styles.bookmarksAnchor} ${styles.desktopOnly}`}>
									<button
										type="button"
										// Lets the dropdown tell a second press of this button from a press outside it.
										data-bookmarks-toggle=""
										className={`${styles.iconButton}${bookmarksOpen ? ` ${styles.iconButtonActive}` : ''}`}
										onClick={() => setBookmarksOpen((open) => !open)}
										aria-label={t('documents.bookmarks')}
										aria-pressed={bookmarksOpen}
										title={t('documents.bookmarks')}
									>
										<FontAwesomeIcon icon={faBookmark} />
									</button>
									{!isCoarsePointer && bookmarksPanel ? bookmarksPanel('popover') : null}
								</div>
								<button
									type="button"
									className={`${styles.iconButton} ${styles.desktopOnly}${navigatorOpen ? ` ${styles.iconButtonActive}` : ''}`}
									onClick={() => (navigatorOpen ? closeNavigator() : setNavigatorOpen(true))}
									aria-label={t('documents.pagesPanel')}
									aria-pressed={navigatorOpen}
									title={t('documents.pagesPanel')}
								>
									<FontAwesomeIcon icon={faTableColumns} />
								</button>
								<div className={`${styles.zoomControls} ${styles.desktopOnly}`}>
									<button
										type="button"
										className={`${styles.iconButton} ${styles.zoomStep}`}
										onClick={() => zoomAroundCenter(zoomRef.current / ZOOM_BUTTON_STEP)}
										disabled={zoom <= MIN_ZOOM}
										aria-label={t('documents.zoomOut')}
										title={t('documents.zoomOut')}
									>
										<FontAwesomeIcon icon={faMagnifyingGlassMinus} />
									</button>
									<button
										type="button"
										className={styles.zoomValue}
										onClick={() => zoomAroundCenter(MIN_ZOOM)}
										aria-label={t('documents.zoomReset')}
										title={t('documents.zoomReset')}
									>
										{Math.round(zoom * 100)}%
									</button>
									<button
										type="button"
										className={`${styles.iconButton} ${styles.zoomStep}`}
										onClick={() => zoomAroundCenter(zoomRef.current * ZOOM_BUTTON_STEP)}
										disabled={zoom >= maxZoom - 0.001}
										aria-label={t('documents.zoomIn')}
										title={t('documents.zoomIn')}
									>
										<FontAwesomeIcon icon={faMagnifyingGlassPlus} />
									</button>
								</div>
							</>
						) : null}
						<DocumentShareMenu
							document={namedDocument}
							t={t}
							live={load.status === 'ready' ? {
								pdf: load.pdf,
								items: exportMarkupItems,
								replies: markup.replies,
								pageScales: markup.pageScales,
								blankPages: markup.blankPages,
								// As this device shows them: hidden ones left out, at its fade.
								overlays: markup.overlays
									.filter((overlay) => !overlayView.view.hidden.has(overlay.id))
									.map((overlay) => ({ overlay, opacity: overlayOpacity(overlayView.view, overlay.id) })),
								hiddenLayers: markupLayers.hiddenWithMarkup > 0 ? { count: markupLayers.hiddenWithMarkup, isHidden: markupLayers.isHiddenMarkup } : null,
							} : null}
							onDownloadOriginal={props.onDownload}
							buttonClassName={styles.iconButton}
							buttonActiveClassName={styles.iconButtonActive}
						/>
						<button
							type="button"
							// Phones already have Back at the other end of the header, and the room is better spent on the title.
							className={`${styles.iconButton} ${styles.desktopOnly}`}
							onClick={requestClose}
							aria-label={t('common.close')}
							title={t('common.close')}
						>
							<FontAwesomeIcon icon={faXmark} />
						</button>
					</div>
				</header>
				{!isCoarsePointer ? markupBar : null}
				{markupNotice ? <p className={styles.markupNotice} role="status">{markupNotice}</p> : null}
				{searchOpen && load.status === 'ready' ? (
					<div className={styles.searchBar} role="search">
						<div className={styles.searchField}>
							<FontAwesomeIcon icon={faMagnifyingGlass} className={styles.searchIcon} aria-hidden="true" />
							{/* type="text", not "search": Samsung's keyboard does odd things with special input types. */}
							<input
								ref={searchInputRef}
								className={styles.searchInput}
								type="text"
								enterKeyHint="search"
								autoComplete="off"
								autoCorrect="off"
								spellCheck={false}
								value={searchQuery}
								onChange={(event) => setSearchQuery(event.target.value)}
								onKeyDown={handleSearchKeyDown}
								placeholder={t('documents.searchPlaceholder')}
								aria-label={t('documents.searchPlaceholder')}
							/>
						</div>
						<span className={styles.searchCount} aria-live="polite" title={searchStatus}>{searchStatus}</span>
						<button
							type="button"
							className={styles.iconButton}
							onClick={() => stepMatch(-1)}
							disabled={searchTotal === 0}
							aria-label={t('documents.searchPrevious')}
							title={t('documents.searchPrevious')}
						>
							<FontAwesomeIcon icon={faChevronUp} />
						</button>
						<button
							type="button"
							className={styles.iconButton}
							onClick={() => stepMatch(1)}
							disabled={searchTotal === 0}
							aria-label={t('documents.searchNext')}
							title={t('documents.searchNext')}
						>
							<FontAwesomeIcon icon={faChevronDown} />
						</button>
						<button
							type="button"
							className={styles.iconButton}
							onClick={closeSearch}
							aria-label={t('documents.searchClose')}
							title={t('documents.searchClose')}
						>
							<FontAwesomeIcon icon={faXmark} />
						</button>
					</div>
				) : null}
				<div
					ref={bodyRef}
					className={styles.body}
					// Which desktop side panels are taking room from the scroller: the pages' margins read
					// these to stay where they were (.pages in the CSS). Phones' panels are sheets over it.
					data-pages-panel={!isCoarsePointer && pageNavigator ? '' : undefined}
					data-markup-panel={!isCoarsePointer && markupPanel ? '' : undefined}
				>
					{!isCoarsePointer ? pageNavigator : null}
					<div ref={scrollerRef} className={styles.scroller} onScroll={handleScroll}>
						{load.status === 'ready' && fitPageWidth > 0 ? (
							<div
								ref={pagesRef}
								className={styles.pages}
								// Only the very bottom gets the extra room, after the last page, so pinch maths (which
								// relies on padding and gaps scaling with the zoom) is untouched for every page.
								// --pdf-guide-room: the overlay alignment card's height while it's up, so the bottom
								// of the last sheet can still be scrolled out from under it (OverlayAlignGuide).
								style={{
									width: pageCssWidth + padding * 2,
									padding: `${padding}px ${padding}px calc(${padding + (isCoarsePointer ? PAGE_PILL_CLEARANCE_PX : 0)}px + var(--pdf-guide-room, 0px))`,
									gap,
									// The same width again, for the margins that keep the pages put beside the side panels.
									'--pdf-pages-width': `${pageCssWidth + padding * 2}px`,
								} as React.CSSProperties}
							>
								{sheets.map((sheet, index) => (
									<PdfPage
										key={sheet.page}
										pdf={load.pdf}
										pageNumber={sheet.page}
										pdfPage={sheet.pdfPage}
										paper={sheet.blank ? sheet.blank.paper : null}
										overlays={visibleOverlaysByPage.get(sheet.page) ?? NO_OVERLAYS}
										alignMarks={overlayAlign.marks?.page === sheet.page ? overlayAlign.marks : null}
										cssWidth={pageCssWidth}
										cssHeight={layout.heights[index]}
										shouldRender={index >= renderFrom && index <= renderTo}
										redrawToken={pageRedrawToken}
										highlights={sheet.pdfPage === null ? undefined : highlightsByPage.get(sheet.pdfPage - 1)}
										activeHighlight={sheet.pdfPage !== null && sheet.pdfPage - 1 === activeMatchPageIndex ? activeMatch : -1}
										pageWidth={sheet.width}
										pageHeight={sheet.height}
										markups={markupsByPage.get(sheet.page) ?? NO_MARKUPS}
										layerPaint={markupLayers.paint}
										activeLayerOpacity={markupLayers.activeOpacity}
										draftStore={markupDraftStore}
										ghostStore={symbolPlacement.ghostStore}
										selectedMarkup={selectedMarkup && selectedMarkup.page === sheet.page && previewMarkupId !== selectedMarkup.id ? selectedMarkup : null}
										groupSelection={groupSelectionByPage.get(sheet.page) ?? NO_MARKUPS}
										groupDraftStore={groupDraftStore}
										marquee={marqueeRect && marqueeRect.page === sheet.page ? marqueeRect : null}
										textEdit={textEdit && textEdit.markup.page === sheet.page ? textEdit.markup : null}
										textEditor={textEditorHandlers}
										pendingComment={pendingComment && pendingComment.page === sheet.page ? pendingComment : null}
										activeCommentId={openCommentId}
										pageScale={markup.pageScales.get(sheet.page) ?? null}
										noScaleLabel={noScaleLabel}
										calibrationStore={calibrationStore}
										scrollerRef={scrollerRef}
										renderer={pageRenderer}
									/>
								))}
							</div>
						) : null}
						{/* Scroll room for holding the pages still (the chrome effect sizes it). */}
						<div ref={scrollRoomRef} aria-hidden="true" />
						{load.status === 'loading' ? <p className={styles.status}>{t('documents.viewerLoading')}</p> : null}
						{errorMessage ? <p className={styles.status}>{errorMessage}</p> : null}
					</div>
					{overlayAlignGuide}
					{circuitCount.result || circuitCount.shapePoints > 0 ? (
						<CircuitCountCard
							key={circuitCount.result?.id ?? 'shape'}
							t={t}
							result={circuitCount.result}
							shapePoints={circuitCount.shapePoints}
							onFinishShape={circuitCount.finishShape}
							onCancelShape={circuitCount.cancelShape}
							onClose={circuitCount.close}
							includeOverlays={circuitCount.includeOverlays}
							onIncludeOverlays={circuitCount.setIncludeOverlays}
							addMode={circuitCount.addMode}
							onAddMode={circuitCount.setAddMode}
							onTables={canMarkup ? placeCountTables : undefined}
							onRemoveTables={canMarkup ? removeCountTables : undefined}
						/>
					) : null}
					{!isCoarsePointer ? markupPanel : null}
					{/* Phones: page number and zoom live in a small pill over the page instead of squeezing the
					    title out of the header. Tap the page count for the page panel; the zoom part only shows
					    once zoomed, and tapping it goes back to fit-width. */}
					{/* The overlay alignment card takes its place at the bottom while it's up. */}
					{isCoarsePointer && load.status === 'ready' && !navigatorOpen && !markupPanelOpen && !bookmarksOpen && !overlayAlignGuide ? (
						<div className={styles.pagePill}>
							<button
								type="button"
								className={styles.pagePillButton}
								onClick={() => setNavigatorOpen(true)}
								aria-label={`${t('documents.pagesPanel')}: ${t('documents.pageLabel')} ${currentPage} / ${pageCount}`}
							>
								<FontAwesomeIcon icon={faTableColumns} />
								<span>{currentPage} / {pageCount}</span>
							</button>
							<span className={styles.pagePillDivider} aria-hidden="true" />
							<button
								type="button"
								className={styles.pagePillButton}
								onClick={() => setBookmarksOpen(true)}
								aria-label={t('documents.bookmarks')}
							>
								<FontAwesomeIcon icon={faBookmark} />
							</button>
							{zoom > MIN_ZOOM + 0.001 ? (
								<>
									<span className={styles.pagePillDivider} aria-hidden="true" />
									<button
										type="button"
										className={styles.pagePillButton}
										onClick={() => zoomAroundCenter(MIN_ZOOM)}
										aria-label={t('documents.zoomReset')}
									>
										{Math.round(zoom * 100)}%
									</button>
								</>
							) : null}
						</div>
					) : null}
					{isCoarsePointer && pageNavigator ? (
						<div
							className={styles.sheetBackdrop}
							onClick={(event) => {
								if (event.target === event.currentTarget) closeNavigator();
							}}
						>
							{pageNavigator}
						</div>
					) : null}
					{isCoarsePointer && markupPanel ? (
						<div
							className={styles.sheetBackdrop}
							onClick={(event) => {
								if (event.target === event.currentTarget) closeMarkupPanel();
							}}
						>
							{markupPanel}
						</div>
					) : null}
					{isCoarsePointer && bookmarksPanel ? (
						<div
							className={styles.sheetBackdrop}
							onClick={(event) => {
								if (event.target === event.currentTarget) closeBookmarks();
							}}
						>
							{bookmarksPanel('sheet')}
						</div>
					) : null}
				</div>
				{isCoarsePointer ? markupBar : null}
			</section>
		</div>
	);

	return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
