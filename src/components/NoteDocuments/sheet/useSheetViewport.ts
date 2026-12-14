import React from 'react';
import { viewFromRects, zoomForView, type BookmarkView } from '../markup/markupBookmarks';
import type { Sheet } from '../markup/markupSheets';
import type { MarkupTool } from '../markup/markupTypes';
import type { PdfPageRenderer } from '../pdfPageRenderer';
import {
	anchorForScrollTop,
	clampZoom,
	DOUBLE_TAP_WINDOW_MS,
	DOUBLE_TAP_ZOOM,
	findLastAtOrBefore,
	MAX_FIT_PX_PER_POINT,
	MAX_ZOOM_LIMIT,
	MAX_ZOOM_PX_PER_POINT,
	MIN_MAX_ZOOM,
	MIN_ZOOM,
	PAGE_GAP_PX,
	PAGES_PADDING_PX,
	scrollTopForAnchor,
	TAP_SLOP_PX,
	visiblePagesAt,
	WHEEL_ZOOM_COMMIT_DELAY_MS,
	WHEEL_ZOOM_MAX_STEP,
	ZOOM_ANIMATION_MS,
	type PageAnchor,
	type PageLayout,
	type PendingZoomCommit,
	type ZoomGesture,
} from './sheetLayout';

// The page stack in motion: zooming (pinch, double-tap, Ctrl+wheel, the buttons), scrolling and
// dragging it about, which pages are on screen, and putting the reader back where they were.
// Lifted out of PdfViewer.tsx as it was, so the drawing editor moves around its sheets exactly
// the way the PDF viewer does. The caller owns the sheets, the render queue, and where a reading
// position is kept; everything to do with getting around them lives here.

/** How long scrolling has to stop before the reading position is saved. */
const POSITION_SAVE_DELAY_MS = 500;

export type SheetViewportOptions = {
	/** The sheets in reading order (markupSheets.buildSheets). */
	sheets: readonly Sheet[];
	/** Markup page number -> where that sheet is in reading order. */
	sheetIndexByPageRef: { readonly current: ReadonlyMap<number, number> };
	/** The sheets have their real sizes: gestures and the position restore wait for it. */
	ready: boolean;
	pageRenderer: PdfPageRenderer;
	/** While a tool is out, the left button draws and a quick second tap is not a zoom. */
	markupToolRef: { readonly current: MarkupTool | null };
	/** Space held: the left button pans even with a tool out. */
	spaceHeldRef: { readonly current: boolean };
	/** Where to open: read once, when the sheets first have their sizes. */
	readSavedPosition: () => PageAnchor | null;
	/** Called once scrolling settles, and when the viewer closes. */
	onSavePosition: (anchor: PageAnchor) => void;
};

export function useSheetViewport(options: SheetViewportOptions) {
	const { sheets, sheetIndexByPageRef, ready, pageRenderer, markupToolRef, spaceHeldRef, readSavedPosition, onSavePosition } = options;
	const sheetsRef = React.useRef(sheets);
	sheetsRef.current = sheets;
	// The scroller's width as if neither desktop side panel were open: the fit width comes from this,
	// so opening Comments or the page panel doesn't shrink every page (see the measuring effect).
	const [stageWidth, setStageWidth] = React.useState(0);
	const [scroll, setScroll] = React.useState({ top: 0, height: 0 });
	const [zoom, setZoom] = React.useState(MIN_ZOOM);
	const [zoomCommitTick, setZoomCommitTick] = React.useState(0);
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
	const layoutRef = React.useRef<PageLayout>({ heights: [], offsets: [], gap: 0, pageWidth: 0, padding: 0 });
	const anchorRef = React.useRef<PageAnchor | null>(null);
	const positionRestoredRef = React.useRef(false);
	const previousFitWidthRef = React.useRef<number | null>(null);
	const positionSaveTimerRef = React.useRef(0);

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

	// The scroll handler's pending frame dies with the viewer.
	React.useEffect(() => () => window.cancelAnimationFrame(scrollFrameRef.current), []);

	// ── Reading position ────────────────────────────────────────────────────

	const saveReadingPosition = React.useCallback((): void => {
		const anchor = anchorRef.current;
		if (!positionRestoredRef.current || !anchor) return;
		onSavePosition(anchor);
	}, [onSavePosition]);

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
		if (!scroller || !ready) return;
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
	}, [animateZoomTo, beginZoomGesture, commitZoomGesture, ready, updateZoomGesture]);

	// Desktop: grab the page and drag it around like any PDF reader, instead of hunting for the
	// scrollbars once you've zoomed in. Mouse only: touch already pans natively, and pinch lives
	// in the touch handlers above.
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || !ready) return;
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
	}, [ready]);

	// ── Layout ──────────────────────────────────────────────────────────────

	const pageSizes = sheets;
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
		if (positionRestoredRef.current || !ready || fitPageWidth <= 0) return;
		const scroller = scrollerRef.current;
		if (!scroller) return;
		positionRestoredRef.current = true;
		const anchor = readSavedPosition();
		if (!anchor || anchor.index + 1 > layout.offsets.length) return;
		scroller.scrollTop = scrollTopForAnchor(layout, anchor);
		anchorRef.current = anchor;
		setScroll({ top: scroller.scrollTop, height: scroller.clientHeight });
	}, [fitPageWidth, layout, readSavedPosition, ready]);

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

	return {
		scrollerRef,
		pagesRef,
		bodyRef,
		scrollRoomRef,
		layoutRef,
		gestureRef,
		zoomRef,
		zoom,
		maxZoom,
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
	};
}
