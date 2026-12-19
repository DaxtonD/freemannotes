import React from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfPageRenderer, PdfRenderTask } from '../pdfPageRenderer';
import type { PdfPageHighlight } from '../pdfTextSearch';
import {
	MarkupCalibrationLayer,
	MarkupDraftLayer,
	MarkupGroupPreviewLayer,
	MarkupGroupSelectionLayer,
	MarkupLayer,
	MarkupMarqueeLayer,
	MarkupPinLayer,
	MarkupSelectionLayer,
	MarkupTerminalLayer,
	MarkupTextEditor,
	MarkupTextLayer,
	type LayerPaint,
	type MarkupTextEditorHandlers,
} from '../markup/MarkupLayer';
import type { MeasureContext } from '../markup/markupMeasure';
import type { MarkupDraftStore, MarkupGroupDraftStore } from '../markup/markupStore';
import {
	GRAPH_MAJOR_COLOR,
	GRAPH_MAJOR_EVERY,
	GRAPH_MAJOR_WIDTH,
	GRAPH_MINOR_COLOR,
	GRAPH_MINOR_WIDTH,
	GRAPH_SQUARE_UNITS,
	type BlankPaper,
} from '../markup/markupSheets';
import type { OverlayAlignMarks as OverlayAlignMarksData } from '../markup/useOverlayAlign';
import { OverlayAlignMarks } from '../markup/OverlayAlignMarks';
import { SheetOverlayLayer, type VisibleOverlay } from '../markup/SheetOverlayLayer';
import type { CommentMarkup, Markup, TypedMarkup } from '../markup/markupTypes';
import styles from '../PdfViewer.module.css';

const NO_OVERLAYS: readonly VisibleOverlay[] = [];

// One sheet in the page stack: the PDF page drawn on a canvas (or a blank page's paper), with
// its markup, search hits and overlays stacked on top. Moved out of PdfViewer.tsx so the drawing
// editor can stack the very same sheets; it still draws exactly what it always did.

// Each page's backing canvas is capped (renderer.maxCanvasPixels, pdfPageRenderer.ts): canvas
// memory is 4 bytes a pixel, and mobile browsers kill the tab well before desktop ones would.
// Zoomed in past that cap, the on-screen part of a page is redrawn sharp once scrolling has been
// still this long, with this share of the view added on each side so small pans stay sharp.
const DETAIL_SETTLE_MS = 150;
const DETAIL_MARGIN = 0.25;

/**
 * Graph paper for a blank page, as CSS: quarter-inch squares (in page units, so they zoom with the
 * page), every fourth line heavier. The PDF export draws the same grid (markupSheets.graphLines).
 */
function graphPaperStyle(cssWidth: number, pageWidth: number, pageColor: string): React.CSSProperties {
	const pxPerUnit = pageWidth > 0 ? cssWidth / pageWidth : 1;
	const square = GRAPH_SQUARE_UNITS * pxPerUnit;
	const major = square * GRAPH_MAJOR_EVERY;
	const thin = Math.max(0.5, GRAPH_MINOR_WIDTH * pxPerUnit);
	const thick = Math.max(1, GRAPH_MAJOR_WIDTH * pxPerUnit);
	const line = (direction: string, color: string, width: number): string => `linear-gradient(to ${direction}, ${color} ${width}px, transparent ${width}px)`;
	return {
		backgroundColor: pageColor,
		backgroundImage: [line('right', GRAPH_MAJOR_COLOR, thick), line('bottom', GRAPH_MAJOR_COLOR, thick), line('right', GRAPH_MINOR_COLOR, thin), line('bottom', GRAPH_MINOR_COLOR, thin)].join(', '),
		backgroundSize: `${major}px ${major}px, ${major}px ${major}px, ${square}px ${square}px, ${square}px ${square}px`,
	};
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

export type SheetPageProps = {
	/** Null in the drawing editor, where every sheet is a blank page. */
	pdf: PDFDocumentProxy | null;
	/** Its page number in the markup (the PDF's page number, or a blank page's own). */
	pageNumber: number;
	/** The PDF page to draw on it; null for a blank page added in the markup. */
	pdfPage: number | null;
	/** A blank page's paper. */
	paper: BlankPaper | null;
	/** A drawing's page colour (the fill bucket's). Left out, a page is white. */
	pageColor?: string;
	/** Other pages of this PDF laid over this one, that this device shows (markupOverlays.ts). */
	overlays?: readonly VisibleOverlay[];
	/** Set on the one page an overlay is being lined up on: its picks so far (useOverlayAlign.ts). */
	alignMarks?: OverlayAlignMarksData | null;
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
	activeHighlight?: number;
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
	ghostStore?: MarkupDraftStore;
	/** The selected markup, when it's on this page and it's the only one selected. */
	selectedMarkup: Markup | null;
	/** The Wire tool is out: show every symbol's terminals (markup/wires.ts). */
	showWireTerminals?: boolean;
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
	pendingComment?: CommentMarkup | null;
	/** The comment open in the markup panel, highlighted on its pin. */
	activeCommentId?: string | null;
	/** This page's scale for measurement labels (null: not set). */
	pageScale?: MeasureContext['scale'];
	noScaleLabel?: string;
	/** The calibration line while a scale is being calibrated (drawn on its own page). */
	calibrationStore?: MarkupDraftStore;
	/** The viewer's scroll box, for working out which part of a zoomed-in page is on screen. */
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	/** The viewer's render queue and memory budget (pdfPageRenderer.ts). The same object for the viewer's life. */
	renderer: PdfPageRenderer;
};

/** What the canvas on a page was drawn for. Any of these changing means it needs drawing again. */
type DrawnFor = { pdf: PDFDocumentProxy; cssWidth: number; redrawToken: number; contextLostToken: number };

export const SheetPage = React.memo(function SheetPage(props: SheetPageProps): React.JSX.Element {
	const { pdf, pageNumber, cssWidth, shouldRender, redrawToken, renderer } = props;
	// A blank page has nothing for pdf.js to draw: the page box is the sheet.
	const pdfPage = props.pdfPage;
	const hostRef = React.useRef<HTMLDivElement | null>(null);
	const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
	const drawnForRef = React.useRef<DrawnFor | null>(null);
	const [drawn, setDrawn] = React.useState(false);
	const measure = React.useMemo<MeasureContext>(() => ({ scale: props.pageScale ?? null, noScale: props.noScaleLabel ?? '' }), [props.noScaleLabel, props.pageScale]);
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
		if (pdfPage === null || !pdf) return;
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
		if (pdfPage === null || !pdf || !shouldRender || !capped || !host || !scroller) {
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
				...(props.pageColor ? { backgroundColor: props.pageColor } : {}),
				...(props.paper === 'graph' ? graphPaperStyle(props.cssWidth, props.pageWidth, props.pageColor ?? '#ffffff') : {}),
			} as React.CSSProperties}
			data-pdf-page={pageNumber}
			data-blank-page={pdfPage === null ? (props.paper ?? 'plain') : undefined}
			data-align-target={props.alignMarks ? '' : undefined}
		>
			{!drawn && pdfPage !== null ? <span className={styles.pagePlaceholder}>{pdfPage}</span> : null}
			{pdf ? (
				<SheetOverlayLayer
					pdf={pdf}
					overlays={props.overlays ?? NO_OVERLAYS}
					cssWidth={cssWidth}
					pageWidth={props.pageWidth}
					shouldRender={shouldRender}
					renderer={renderer}
				/>
			) : null}
			{showContent && props.highlights ? props.highlights.map((highlight) => highlight.rects.map((rect, rectIndex) => (
				<span
					key={`${highlight.index}:${rectIndex}`}
					className={highlight.index === props.activeHighlight ? `${styles.highlight} ${styles.highlightActive}` : styles.highlight}
					style={{ left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }}
					aria-hidden="true"
				/>
			))) : null}
			{showContent ? <MarkupLayer items={props.markups} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} paint={props.layerPaint} paper={props.pageColor} /> : null}
			{showContent ? <MarkupTextLayer items={props.markups} pageWidth={props.pageWidth} pageHeight={props.pageHeight} paint={props.layerPaint} /> : null}
			{showContent ? (
				<MarkupPinLayer items={props.markups} pending={props.pendingComment ?? null} activeId={props.activeCommentId ?? null} pageWidth={props.pageWidth} pageHeight={props.pageHeight} />
			) : null}
			{shouldRender ? (
				<>
					<MarkupDraftLayer store={props.draftStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} opacity={props.activeLayerOpacity} />
					{props.ghostStore ? <MarkupDraftLayer store={props.ghostStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} opacity={props.activeLayerOpacity * 0.5} /> : null}
				</>
			) : null}
			{shouldRender && props.calibrationStore ? (
				<MarkupCalibrationLayer store={props.calibrationStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} cssWidth={props.cssWidth} />
			) : null}
			{shouldRender ? (
				<MarkupGroupPreviewLayer store={props.groupDraftStore} page={pageNumber} pageWidth={props.pageWidth} pageHeight={props.pageHeight} measure={measure} opacity={props.activeLayerOpacity} />
			) : null}
			{shouldRender && props.showWireTerminals ? (
				<MarkupTerminalLayer items={props.markups} pageWidth={props.pageWidth} pageHeight={props.pageHeight} cssWidth={props.cssWidth} />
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
