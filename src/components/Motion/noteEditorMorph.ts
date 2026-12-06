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
// Material's emphasized curves: decelerate into place on the way in, accelerate away on the way out.
const EASE_OPEN = 'cubic-bezier(0.2, 0, 0, 1)';
const EASE_CLOSE = 'cubic-bezier(0.3, 0, 0.2, 1)';

function prefersReducedMotion(): boolean {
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

// ── Where the open starts ───────────────────────────────────────────────────
// Captured at the tap, from the card that was tapped, and matched to the editor by note id rather
// than by "whatever opens next". Only grid/list taps capture one; every other way of opening a
// note (Bubble view, the inbox, a deep link, a link inside another note) has no card to grow from
// and gets a gentle grow from the editor's own centre instead.
let pendingOrigin: { noteId: string; surface: MorphSurface } | null = null;

export function captureNoteMorphOrigin(noteId: string): void {
	const card = findNoteCardElement(noteId);
	pendingOrigin = card ? { noteId, surface: readMorphSurface(card) } : null;
}

// ── A close that hasn't started moving yet ──────────────────────────────────
// The close surface appears synchronously as the editor unmounts, so there is never a frame with
// neither, and starts shrinking a frame later, once the grid has settled (it restores its scroll
// on close) and the card's position can be trusted. If an editor mounts again in that same
// commit, the close is called off:
// - a DIFFERENT note: you followed a link from one note to another without leaving the editor,
//   so nothing should shrink or grow;
// - the SAME note: React StrictMode's development double-mount, or the same note reopening, so
//   the open plays normally.
let pendingClose: { noteId: string; surfaceElement: HTMLDivElement; frame: number } | null = null;

function cancelPendingClose(): { noteId: string } | null {
	const current = pendingClose;
	if (!current) return null;
	pendingClose = null;
	window.cancelAnimationFrame(current.frame);
	current.surfaceElement.remove();
	return { noteId: current.noteId };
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
		const target = cardSurface && isMostlyOnScreen(cardSurface)
			? { ...cardSurface, color: isTransparent(cardSurface.color) ? from.color : cardSurface.color }
			: null;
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
	pendingClose = { noteId, surfaceElement, frame };
}

/** Grow from `origin` (or from the panel's centre) and then fade the editor in on top. */
function playOpen(noteId: string, overlay: HTMLElement, target: MorphSurface): () => void {
	const origin = pendingOrigin?.noteId === noteId ? pendingOrigin.surface : null;
	const from = origin
		? { ...origin, color: isTransparent(origin.color) ? target.color : origin.color }
		: shrunkAroundCentre(target, 0.92);
	overlay.style.opacity = '0';
	const surfaceElement = createSurfaceElement(from);
	const duration = origin ? OPEN_MS : OPEN_MS * 0.75;
	const morph = surfaceElement.animate(
		[
			{ clipPath: clipFor(from), backgroundColor: from.color, opacity: origin ? 1 : 0 },
			{ clipPath: clipFor(target), backgroundColor: target.color, opacity: 1 },
		],
		{ duration, easing: EASE_OPEN, fill: 'forwards' }
	);
	// The editor starts fading in just before the surface lands, so the two overlap instead of
	// pausing on a blank panel.
	const fade = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
		duration: EDITOR_FADE_MS,
		delay: Math.max(0, duration - EDITOR_FADE_MS * 0.6),
		easing: 'ease-out',
		fill: 'both',
	});
	let settled = false;
	const settle = (): void => {
		if (settled) return;
		settled = true;
		morph.cancel();
		fade.cancel();
		overlay.style.opacity = '';
		surfaceElement.remove();
	};
	void fade.finished
		.then(() => {
			// Used up only once the open actually played, so a StrictMode remount (or a cancelled
			// open) still finds it.
			if (pendingOrigin?.noteId === noteId) pendingOrigin = null;
			settle();
		})
		.catch(() => undefined);
	return settle;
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

		const calledOff = cancelPendingClose();
		const followedLinkToAnotherNote = calledOff !== null && calledOff.noteId !== noteId;
		lastPanelRef.current = readMorphSurface(panel);
		const settleOpen = !followedLinkToAnotherNote && !prefersReducedMotion()
			? playOpen(noteId, overlay, lastPanelRef.current)
			: null;

		const track = (): void => {
			if (panel.isConnected) lastPanelRef.current = readMorphSurface(panel);
		};
		window.addEventListener('resize', track);
		return () => {
			window.removeEventListener('resize', track);
			// Closed (or remounted) mid-open: jump the open to its end first.
			settleOpen?.();
			if (prefersReducedMotion()) return;
			const from = panel.isConnected ? readMorphSurface(panel) : lastPanelRef.current;
			if (from && from.width > 0 && from.height > 0) startClose(noteId, from);
		};
	}, [noteId, overlayRef]);
}
