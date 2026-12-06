import React from 'react';

// ── Card <-> editor morph ────────────────────────────────────────────────────
//
// Tap a note card and it grows into the editor; close the editor and it shrinks back into the
// card. Material calls this a "container transform".
//
// The editor itself never animates. A separate "surface" does: a plain fixed div, the size of the
// viewport, clipped with `clip-path: inset(... round R)` to the card's rectangle and grown to the
// editor panel's, its colour going from the card's to the panel's. The editor stays invisible
// while that happens and fades in on top of the finished surface, which is exactly its own size
// and colour, so there is no seam. Closing runs the other way.
//
// It starts THE MOMENT A NOTE IS SELECTED, not when the editor mounts. App always loads the open
// note's document asynchronously, so between the tap and the editor there are a frame or two (a
// brand-new note: more) where App draws its "Loading editor..." placeholder. The first version
// started at mount, which showed that placeholder as a white flash and then the grid, before the
// editor grew. Now the surface is already on its way to where the editor will be and serves as
// the loading state itself; when the editor mounts it is "claimed", re-aimed at the editor's
// exact rectangle, and the editor fades in on top.
//
// Why not something cleverer:
// - Animating the editor panel would mean either scaling it (stretched text, squashed corners) or
//   clipping it (a repaint of a large, live TipTap DOM every frame). The surface paints one flat
//   colour.
// - framer-motion's shared `layoutId` would have to cooperate with the grid's own layout
//   animations and virtualization, and with a component tree the editor isn't part of.
// - The View Transitions API isn't on iPhones before iOS 18, and it freezes input while it runs.
// - Nothing about the editor's lifecycle changes. It mounts and unmounts exactly as before, so
//   Yjs, TipTap and the pending-new-note logic can't be affected by an animation.
//
// The close runs from the editor's UNMOUNT, not from its close button, so every way of closing
// gets it: the X, Save, a backdrop tap, Android's Back button (popstate -> state cleared ->
// unmount), a workspace switch.

export type MorphSurface = {
	top: number;
	left: number;
	width: number;
	height: number;
	radius: number;
	color: string;
};

const SURFACE_Z_INDEX = 219; // one below the editor overlay (Editors.module.css: 220)
const OPEN_MS = 320;
const CLOSE_MS = 260;
const EDITOR_FADE_MS = 160;
const SURFACE_FADE_MS = 140;
// Re-aiming at the real editor rectangle never takes less than this, so a correction is a glide
// rather than a jump.
const RETARGET_MIN_MS = 140;
// Material's emphasized curves: decelerate into place on the way in, accelerate away on the way out.
const EASE_OPEN = 'cubic-bezier(0.2, 0, 0, 1)';
const EASE_CLOSE = 'cubic-bezier(0.3, 0, 0.2, 1)';

export function prefersReducedMotion(): boolean {
	return typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isTransparent(color: string): boolean {
	return !color || color === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(color.replace(/\s+/g, ' '));
}

/** The theme's plain surface colour, for anything whose own background reads as transparent. */
function themeSurfaceColor(): string {
	const value = window.getComputedStyle(document.documentElement).getPropertyValue('--color-surface').trim();
	return value || '#ffffff';
}

export function readMorphSurface(element: HTMLElement): MorphSurface {
	const rect = element.getBoundingClientRect();
	const style = window.getComputedStyle(element);
	return {
		top: rect.top,
		left: rect.left,
		width: rect.width,
		height: rect.height,
		radius: parseFloat(style.borderTopLeftRadius) || 0,
		// A background image or gradient leaves the colour transparent; a see-through surface
		// would animate nothing at all.
		color: isTransparent(style.backgroundColor) ? themeSurfaceColor() : style.backgroundColor,
	};
}

/** The visual card for a note in the grid, if it's drawn right now. */
function findNoteCardElement(noteId: string): HTMLElement | null {
	if (typeof document === 'undefined' || !noteId) return null;
	const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(noteId) : noteId;
	const wrapper = document.querySelector<HTMLElement>(`[data-note-id="${escaped}"]`);
	if (!wrapper) return null;
	return wrapper.querySelector<HTMLElement>('[data-note-card="true"]') ?? wrapper;
}

function isMostlyOnScreen(surface: MorphSurface): boolean {
	const visibleWidth = Math.min(surface.left + surface.width, window.innerWidth) - Math.max(surface.left, 0);
	const visibleHeight = Math.min(surface.top + surface.height, window.innerHeight) - Math.max(surface.top, 0);
	return visibleWidth > 0
		&& visibleHeight > 0
		&& visibleWidth * visibleHeight >= surface.width * surface.height * 0.4;
}

/** The same rectangle shrunk around its own centre: the stand-in when there's no card to use. */
function shrunkAroundCentre(surface: MorphSurface, factor: number): MorphSurface {
	const width = surface.width * factor;
	const height = surface.height * factor;
	return {
		...surface,
		top: surface.top + (surface.height - height) / 2,
		left: surface.left + (surface.width - width) / 2,
		width,
		height,
	};
}

function clipFor(surface: MorphSurface): string {
	const right = Math.max(0, window.innerWidth - (surface.left + surface.width));
	const bottom = Math.max(0, window.innerHeight - (surface.top + surface.height));
	return `inset(${Math.max(0, surface.top)}px ${right}px ${bottom}px ${Math.max(0, surface.left)}px round ${surface.radius}px)`;
}

function createSurfaceElement(at: MorphSurface): HTMLDivElement {
	const element = document.createElement('div');
	element.setAttribute('aria-hidden', 'true');
	element.dataset.noteMorphSurface = 'true';
	Object.assign(element.style, {
		position: 'fixed',
		inset: '0',
		zIndex: String(SURFACE_Z_INDEX),
		pointerEvents: 'none',
		background: at.color,
		clipPath: clipFor(at),
		willChange: 'clip-path',
	} satisfies Partial<CSSStyleDeclaration>);
	document.body.appendChild(element);
	return element;
}

function fadeOutAndRemove(element: HTMLElement): void {
	const fade = element.animate([{ opacity: Number(window.getComputedStyle(element).opacity) || 1 }, { opacity: 0 }], {
		duration: SURFACE_FADE_MS,
		easing: 'ease-out',
		fill: 'forwards',
	});
	void fade.finished.catch(() => undefined).finally(() => element.remove());
}

// ── Where the editor will be ────────────────────────────────────────────────
// The open starts before the editor exists, so it aims at the best guess and is corrected on
// mount. After the first open of the session the guess is exact (unless the window changed size).
let lastEditorPanel: MorphSurface | null = null;

function estimateEditorPanel(color: string): MorphSurface {
	if (lastEditorPanel && lastEditorPanel.width <= window.innerWidth && lastEditorPanel.height <= window.innerHeight) {
		return { ...lastEditorPanel, color };
	}
	const isPhone = window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 760;
	if (isPhone) return { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight, radius: 0, color };
	const width = Math.min(window.innerWidth - 48, 960);
	const height = window.innerHeight - 96;
	return { top: 64, left: (window.innerWidth - width) / 2, width, height, radius: 14, color };
}

// ── Where the open starts ───────────────────────────────────────────────────
// Captured at the tap, from the card that was tapped, and matched by note id rather than by
// "whatever opens next". Only grid taps capture one; every other way of opening a note (Bubble
// view, the inbox, search, a deep link, a new note) has no card to grow from and gets a gentle
// grow from the middle of where the editor will be.
let pendingOrigin: { noteId: string; surface: MorphSurface } | null = null;

export function captureNoteMorphOrigin(noteId: string): void {
	const card = findNoteCardElement(noteId);
	pendingOrigin = card ? { noteId, surface: readMorphSurface(card) } : null;
}

// ── The open in flight ──────────────────────────────────────────────────────
type OpenInFlight = {
	noteId: string;
	surfaceElement: HTMLDivElement;
	animation: Animation;
	startedAt: number;
	duration: number;
	claimedBy: HTMLElement | null;
	settle: () => void;
};
let openInFlight: OpenInFlight | null = null;

// The note App currently has selected. Read by a closing editor to tell "the editor closed" from
// "the editor is switching to another note" (following a link inside a note).
let selectedNoteIdForMorph: string | null = null;

/**
 * App tells the morph about every change of the selected note, from a layout effect, so the
 * surface is on screen in the same frame the selection is.
 * - nothing -> a note: the editor is opening, so begin growing.
 * - a note -> nothing: if the editor never got as far as mounting, put the surface away.
 * - a note -> another note: switching inside the editor, nothing to animate.
 */
export function noteMorphSelectionChanged(previous: string | null, next: string | null): void {
	selectedNoteIdForMorph = next;
	if (!previous && next) {
		beginOpen(next);
		return;
	}
	if (previous && !next && openInFlight && !openInFlight.claimedBy) {
		const abandoned = openInFlight;
		openInFlight = null;
		abandoned.animation.cancel();
		fadeOutAndRemove(abandoned.surfaceElement);
	}
}

function beginOpen(noteId: string): void {
	cancelPendingClose();
	if (openInFlight) {
		openInFlight.animation.cancel();
		openInFlight.surfaceElement.remove();
		openInFlight = null;
	}
	const origin = pendingOrigin?.noteId === noteId ? pendingOrigin.surface : null;
	pendingOrigin = null;
	if (prefersReducedMotion()) return;
	const target = estimateEditorPanel(origin?.color ?? themeSurfaceColor());
	const from = origin ?? shrunkAroundCentre(target, 0.92);
	const surfaceElement = createSurfaceElement(from);
	const duration = origin ? OPEN_MS : OPEN_MS * 0.75;
	const animation = surfaceElement.animate(
		[
			{ clipPath: clipFor(from), backgroundColor: from.color, opacity: origin ? 1 : 0 },
			{ clipPath: clipFor(target), backgroundColor: target.color, opacity: 1 },
		],
		{ duration, easing: EASE_OPEN, fill: 'forwards' }
	);
	const entry: OpenInFlight = {
		noteId,
		surfaceElement,
		animation,
		startedAt: performance.now(),
		duration,
		claimedBy: null,
		settle: () => undefined,
	};
	openInFlight = entry;
}

/**
 * The editor for `noteId` has mounted: re-aim the surface at its real panel and fade it in on top.
 * Returns a function that jumps everything to the end (for a close that arrives mid-open), or null
 * when there was no open in flight for this note (a link from another note, reduced motion).
 * Safe to call twice for the same overlay (React StrictMode mounts twice in development).
 */
function claimOpen(noteId: string, overlay: HTMLElement, panel: HTMLElement): (() => void) | null {
	const entry = openInFlight;
	if (!entry || entry.noteId !== noteId) return null;
	if (entry.claimedBy === overlay) return entry.settle;

	const target = readMorphSurface(panel);
	const current = window.getComputedStyle(entry.surfaceElement);
	const fromClip = current.clipPath;
	const fromColor = current.backgroundColor;
	const fromOpacity = Number(current.opacity);
	entry.animation.cancel();
	const remaining = Math.max(RETARGET_MIN_MS, entry.duration - (performance.now() - entry.startedAt));
	const animation = entry.surfaceElement.animate(
		[
			{ clipPath: fromClip, backgroundColor: fromColor, opacity: Number.isFinite(fromOpacity) ? fromOpacity : 1 },
			{ clipPath: clipFor(target), backgroundColor: target.color, opacity: 1 },
		],
		{ duration: remaining, easing: EASE_OPEN, fill: 'forwards' }
	);
	overlay.style.opacity = '0';
	// The editor starts fading in just before the surface lands, so the two overlap instead of
	// pausing on a blank panel.
	const fade = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
		duration: EDITOR_FADE_MS,
		delay: Math.max(0, remaining - EDITOR_FADE_MS * 0.6),
		easing: 'ease-out',
		fill: 'both',
	});
	let settled = false;
	const settle = (): void => {
		if (settled) return;
		settled = true;
		animation.cancel();
		fade.cancel();
		overlay.style.opacity = '';
		entry.surfaceElement.remove();
		if (openInFlight === entry) openInFlight = null;
	};
	void fade.finished.then(settle).catch(() => undefined);
	entry.animation = animation;
	entry.claimedBy = overlay;
	entry.settle = settle;
	return settle;
}

// ── The close ───────────────────────────────────────────────────────────────
// The close surface appears before the next paint after the editor unmounts, so there is never a
// frame with neither, and starts shrinking a frame later, once the grid has settled (it restores
// its scroll on close) and the card's position can be trusted.
let pendingClose: { surfaceElement: HTMLDivElement; frame: number } | null = null;

function cancelPendingClose(): void {
	const current = pendingClose;
	if (!current) return;
	pendingClose = null;
	window.cancelAnimationFrame(current.frame);
	current.surfaceElement.remove();
}

function startClose(noteId: string, from: MorphSurface): void {
	// Only ever one: an earlier close still waiting for its frame would otherwise leave its
	// surface behind on screen.
	cancelPendingClose();
	const surfaceElement = createSurfaceElement(from);
	const frame = window.requestAnimationFrame(() => {
		if (pendingClose?.surfaceElement !== surfaceElement) return;
		pendingClose = null;
		const card = findNoteCardElement(noteId);
		const cardSurface = card ? readMorphSurface(card) : null;
		const target = cardSurface && isMostlyOnScreen(cardSurface) ? cardSurface : null;
		// No card to land in (scrolled out of the grid's drawn window, deleted, another workspace):
		// shrink a little where it is and fade.
		const end = target ?? shrunkAroundCentre(from, 0.9);
		const morph = surfaceElement.animate(
			[
				{ clipPath: clipFor(from), backgroundColor: from.color, opacity: 1 },
				{ clipPath: clipFor(end), backgroundColor: end.color, opacity: target ? 1 : 0 },
			],
			{ duration: target ? CLOSE_MS : CLOSE_MS * 0.8, easing: EASE_CLOSE, fill: 'forwards' }
		);
		void morph.finished
			.then(() => {
				if (!target) return undefined;
				// Landed on the card: fade out to reveal the card's own content underneath.
				return surfaceElement.animate([{ opacity: 1 }, { opacity: 0 }], {
					duration: SURFACE_FADE_MS,
					easing: 'ease-out',
					fill: 'forwards',
				}).finished;
			})
			.catch(() => undefined)
			.finally(() => surfaceElement.remove());
	});
	pendingClose = { surfaceElement, frame };
}

/**
 * Wire the morph to a mounted note editor. `overlayRef` is the editor's full-screen overlay; the
 * panel is its `section` child. Call it once, unconditionally, from the editor.
 */
export function useNoteEditorMorph(noteId: string, overlayRef: React.RefObject<HTMLElement | null>): void {
	const lastPanelRef = React.useRef<MorphSurface | null>(null);
	React.useLayoutEffect(() => {
		const overlay = overlayRef.current;
		const panel = overlay?.querySelector<HTMLElement>(':scope > section') ?? null;
		if (!overlay || !panel || typeof window === 'undefined') return undefined;

		lastPanelRef.current = readMorphSurface(panel);
		lastEditorPanel = lastPanelRef.current;
		const settleOpen = claimOpen(noteId, overlay, panel);

		const track = (): void => {
			if (!panel.isConnected) return;
			lastPanelRef.current = readMorphSurface(panel);
			lastEditorPanel = lastPanelRef.current;
		};
		window.addEventListener('resize', track);
		return () => {
			window.removeEventListener('resize', track);
			// Read where the panel is now, while it's still on the page.
			const from = panel.isConnected ? readMorphSurface(panel) : lastPanelRef.current;
			// Decide a moment later, once React has finished this commit, because a cleanup alone
			// can't tell a real close from two things that aren't one:
			// - React StrictMode's development rehearsal, which runs this cleanup and the effect
			//   again without ever taking the editor off the page;
			// - the same editor switching to another note (a link inside a note), which reuses
			//   the same DOM.
			// In both, the panel is still on the page afterwards. A microtask still runs before
			// the next paint, so a real close's surface appears with no blank frame.
			queueMicrotask(() => {
				if (panel.isConnected) return;
				settleOpen?.();
				if (prefersReducedMotion()) return;
				// Another note is still selected: the editor is reloading for it, not closing.
				if (selectedNoteIdForMorph !== null) return;
				if (from && from.width > 0 && from.height > 0) startClose(noteId, from);
			});
		};
	}, [noteId, overlayRef]);
}

/**
 * For an editor that doesn't take part (the drawing editor, a full-screen canvas): put away any
 * surface that started growing for this note when it mounts, so one can never be left behind.
 */
export function useDismissNoteMorph(noteId: string): void {
	React.useLayoutEffect(() => {
		const entry = openInFlight;
		if (!entry || entry.noteId !== noteId || entry.claimedBy) return;
		openInFlight = null;
		entry.animation.cancel();
		fadeOutAndRemove(entry.surfaceElement);
	}, [noteId]);
}

/** Whether a note open is animating right now, for App's loading placeholder. */
export function isNoteOpenMorphing(noteId: string | null): boolean {
	return Boolean(noteId) && openInFlight?.noteId === noteId;
}
