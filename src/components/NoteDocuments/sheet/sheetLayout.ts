// The page stack's geometry: how big the pages are, where each one sits, and how a zoom or a
// scroll position maps onto them. Shared by the PDF viewer and the drawing editor, which lay
// out their sheets exactly the same way. No React in here, just numbers.

// Gap and padding scale with the zoom, so the whole page stack scales as one piece. That's
// what lets a pinch be an exact transform: every point on the stack moves by the same factor.
export const PAGE_GAP_PX = 12;
export const PAGES_PADDING_PX = 12;
// Fit-to-width fills the viewer, but never past this many screen pixels per PDF point (about 150%
// of printed size). A 36" plan fills a big monitor; a letter page stops at a comfortable reading
// size instead of stretching to 2500px of giant text. Zooming in still goes as far as it ever did.
export const MAX_FIT_PX_PER_POINT = 2;
// Phones: room under the last page so the floating page pill never sits on top of its bottom edge.
export const PAGE_PILL_CLEARANCE_PX = 56;
export const MIN_ZOOM = 1;
// How far you can zoom in: at least 5×, and on a big sheet far enough that one PDF point (1/72")
// is MAX_ZOOM_PX_PER_POINT screen pixels, so a 1" scale bar on a 36" plan can be picked out exactly.
export const MIN_MAX_ZOOM = 5;
export const MAX_ZOOM_LIMIT = 64;
export const MAX_ZOOM_PX_PER_POINT = 10;
export const ZOOM_BUTTON_STEP = 1.25;
export const DOUBLE_TAP_ZOOM = 2.5;
export const DOUBLE_TAP_WINDOW_MS = 300;
export const TAP_SLOP_PX = 24;
export const ZOOM_ANIMATION_MS = 180;
export const WHEEL_ZOOM_COMMIT_DELAY_MS = 160;
/** The most one wheel event can zoom: a mouse notch is one 15% step. */
export const WHEEL_ZOOM_MAX_STEP = 1.15;

export function clampZoom(value: number, maxZoom: number): number {
	return Math.min(maxZoom, Math.max(MIN_ZOOM, value));
}

export type VisiblePages = { first: number; last: number; current: number };

/** Which pages a scroll position shows (0-based first and last), and the page counter's page (1-based). */
export function visiblePagesAt(layout: PageLayout, top: number, height: number): VisiblePages {
	if (layout.offsets.length === 0) return { first: 0, last: 0, current: 0 };
	return {
		first: findLastAtOrBefore(layout.offsets, top),
		last: findLastAtOrBefore(layout.offsets, top + height),
		// The page counter follows whichever page covers the upper part of the screen.
		current: findLastAtOrBefore(layout.offsets, top + height * 0.35) + 1,
	};
}

/** Index of the last offset that is <= value (offsets ascending). */
export function findLastAtOrBefore(offsets: readonly number[], value: number): number {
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
export type ZoomGesture = {
	baseZoom: number;
	originLeft: number;
	originTop: number;
	localX: number;
	localY: number;
	scale: number;
	focusX: number;
	focusY: number;
};

export type PendingZoomCommit = {
	localX: number;
	localY: number;
	scale: number;
	focusX: number;
	focusY: number;
};

export type PageLayout = { heights: number[]; offsets: number[]; gap: number; pageWidth: number; padding: number };

/** Reading position as "which page, and how far down it", so it survives zoom and width changes. */
export type PageAnchor = { index: number; fraction: number };

export function anchorForScrollTop(layout: PageLayout, scrollTop: number): PageAnchor | null {
	if (layout.offsets.length === 0) return null;
	const index = findLastAtOrBefore(layout.offsets, scrollTop);
	const height = layout.heights[index] || 0;
	const fraction = height > 0 ? Math.min(1, Math.max(0, (scrollTop - layout.offsets[index]) / height)) : 0;
	return { index, fraction };
}

export function scrollTopForAnchor(layout: PageLayout, anchor: PageAnchor): number {
	const index = Math.min(layout.offsets.length - 1, Math.max(0, anchor.index));
	return layout.offsets[index] + anchor.fraction * (layout.heights[index] || 0);
}
