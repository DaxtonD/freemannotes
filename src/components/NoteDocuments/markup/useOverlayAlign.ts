import React from 'react';
import { alignByTwoPoints, applyMatrix, invert, type OverlayMatrix, type Point, type SheetOverlay } from './markupOverlays';

// Lining an overlay up by two points: A and B picked on the overlay, then the two places on the
// sheet they belong. Four taps and it snaps into place (alignByTwoPoints does the maths).
//
// This used to be a bare effect in PdfViewer with the step text tucked in the Layers panel. On a
// phone that panel is a sheet over the page with a backdrop, so the first tap on the page closed
// it and took the instructions with it: you were mid-way through something with no idea what. Now
// the viewer closes the panel itself and draws OverlayAlignGuide over the page, and the picked
// points are marked where you put them (OverlayAlignMarks).

/** Two picks closer than this on screen give a useless angle and scale, so the second is refused. */
const MIN_SPREAD_PX = 24;
/** A press that travels further than this was a scroll or a drag, not a pick. */
const TAP_SLOP_PX = 10;

/** One overlay being lined up: picks on it (in its own units), then where they go (in the sheet's). */
export type OverlayAlignment = { id: string; from: readonly Point[]; to: readonly Point[]; tooClose: boolean };

/** Just lined up: the placement it had before, so Start over can put it back. */
export type OverlayAlignDone = { id: string; previous: OverlayMatrix };

/** What the target page draws: the picks so far, all in the sheet's units. */
export type OverlayAlignMarks = {
	page: number;
	color: string;
	/** A and B as picked on the overlay, carried through its current placement onto the sheet. */
	from: readonly Point[];
	/** Where A and B belong on the sheet. */
	to: readonly Point[];
};

type UseOverlayAlignOptions = {
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	overlays: readonly SheetOverlay[];
	pageSizesRef: React.RefObject<ReadonlyMap<number, { width: number; height: number }>>;
	putOverlay: (overlay: SheetOverlay) => void;
	/** The marker colour for an untinted overlay (its linework is plain black). */
	untintedColor: string;
};

export type OverlayAlignControls = {
	alignment: OverlayAlignment | null;
	done: OverlayAlignDone | null;
	marks: OverlayAlignMarks | null;
	start: (id: string) => void;
	cancel: () => void;
	undoPoint: () => void;
	startOver: () => void;
	dismiss: () => void;
};

const typingIn = (target: EventTarget | null): boolean =>
	target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

export function useOverlayAlign(options: UseOverlayAlignOptions): OverlayAlignControls {
	const { scrollerRef, overlays, pageSizesRef, putOverlay, untintedColor } = options;
	const [alignment, setAlignment] = React.useState<OverlayAlignment | null>(null);
	const [done, setDone] = React.useState<OverlayAlignDone | null>(null);
	// Written straight away as well as rendered: two quick taps can both land before React renders
	// the first, and the second must see it.
	const alignmentRef = React.useRef(alignment);
	const doneRef = React.useRef(done);
	const overlaysRef = React.useRef(overlays);
	overlaysRef.current = overlays;

	const commit = React.useCallback((next: OverlayAlignment | null): void => {
		alignmentRef.current = next;
		setAlignment(next);
	}, []);
	const commitDone = React.useCallback((next: OverlayAlignDone | null): void => {
		doneRef.current = next;
		setDone(next);
	}, []);

	const start = React.useCallback((id: string): void => {
		commitDone(null);
		commit({ id, from: [], to: [], tooClose: false });
	}, [commit, commitDone]);
	const cancel = React.useCallback((): void => commit(null), [commit]);
	const undoPoint = React.useCallback((): void => {
		const current = alignmentRef.current;
		if (!current) return;
		if (current.to.length > 0) commit({ ...current, to: current.to.slice(0, -1), tooClose: false });
		else if (current.from.length > 0) commit({ ...current, from: current.from.slice(0, -1), tooClose: false });
	}, [commit]);
	const dismiss = React.useCallback((): void => commitDone(null), [commitDone]);
	const startOver = React.useCallback((): void => {
		const finished = doneRef.current;
		if (!finished) return;
		// Back where it was before the picks, so a bad pick that flung it across the sheet at triple
		// size isn't what you have to pick the next A on.
		const overlay = overlaysRef.current.find((entry) => entry.id === finished.id);
		if (overlay) putOverlay({ ...overlay, matrix: finished.previous });
		start(finished.id);
	}, [putOverlay, start]);

	const target = alignment ? overlays.find((overlay) => overlay.id === alignment.id) ?? null : null;
	const doneTarget = done ? overlays.find((overlay) => overlay.id === done.id) ?? null : null;
	// Removed mid-way (here, or by someone else on the same version): nothing left to line up.
	React.useEffect(() => {
		if (alignment && !target) commit(null);
	}, [alignment, commit, target]);
	React.useEffect(() => {
		if (done && !doneTarget) commitDone(null);
	}, [commitDone, done, doneTarget]);

	const active = alignment !== null;
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || !active) return undefined;
		scroller.dataset.overlayAligning = 'true';
		let press: { id: number; x: number; y: number; left: number; top: number; mouse: boolean; panning: boolean } | null = null;

		const pick = (clientX: number, clientY: number): void => {
			const current = alignmentRef.current;
			const overlay = current ? overlaysRef.current.find((entry) => entry.id === current.id) : undefined;
			const host = (document.elementFromPoint(clientX, clientY) as Element | null)?.closest<HTMLElement>('[data-pdf-page]');
			if (!current || !overlay || !host || Number(host.dataset.pdfPage) !== overlay.page) return;
			const size = pageSizesRef.current?.get(overlay.page);
			const rect = host.getBoundingClientRect();
			if (!size || rect.width <= 0 || rect.height <= 0) return;
			const point = { x: ((clientX - rect.left) / rect.width) * size.width, y: ((clientY - rect.top) / rect.height) * size.height };
			const pxPerUnit = rect.width / size.width;
			// B on top of A says nothing about angle or scale. Refuse it here, while it's one tap to
			// fix, instead of finding out after the fourth.
			const tooCloseTo = (other: Point | undefined): boolean => Boolean(other) && Math.hypot(point.x - other!.x, point.y - other!.y) * pxPerUnit < MIN_SPREAD_PX;
			if (current.from.length < 2) {
				const pickedA = current.from[0] ? applyMatrix(overlay.matrix, current.from[0]) : undefined;
				if (current.from.length === 1 && tooCloseTo(pickedA)) {
					commit({ ...current, tooClose: true });
					return;
				}
				commit({ ...current, from: [...current.from, applyMatrix(invert(overlay.matrix), point)], tooClose: false });
				return;
			}
			if (current.to.length === 1 && tooCloseTo(current.to[0])) {
				commit({ ...current, tooClose: true });
				return;
			}
			const to = [...current.to, point];
			if (to.length < 2) {
				commit({ ...current, to, tooClose: false });
				return;
			}
			const matrix = alignByTwoPoints(current.from[0], current.from[1], to[0], to[1]);
			if (!matrix) {
				commit({ id: current.id, from: [], to: [], tooClose: false });
				return;
			}
			putOverlay({ ...overlay, matrix });
			commit(null);
			commitDone({ id: overlay.id, previous: overlay.matrix });
		};

		const onPointerDown = (event: PointerEvent): void => {
			// A second finger is a pinch, and nothing that pinch does is a pick, including whichever
			// finger lifts last without having moved much.
			if (!event.isPrimary) {
				press = null;
				return;
			}
			if (event.pointerType === 'mouse' && event.button !== 0) return;
			if (!(event.target as Element | null)?.closest?.('[data-align-target]')) return;
			press = { id: event.pointerId, x: event.clientX, y: event.clientY, left: scroller.scrollLeft, top: scroller.scrollTop, mouse: event.pointerType === 'mouse', panning: false };
			if (!press.mouse) return; // touch pans natively; only a press that stays put is a pick
			// The mouse is ours on this sheet. Left to the viewer's grab-to-pan, every click flashed the
			// grabbing hand (that handler takes the pointer on press, before it knows it's a drag),
			// which is the "am I meant to drag this?" cursor alignment was showing. So the press stays a
			// crosshair, and only once it travels does it pan, the same way the hand would.
			event.stopPropagation();
			event.preventDefault();
		};
		const onPointerMove = (event: PointerEvent): void => {
			if (!press?.mouse || press.id !== event.pointerId) return;
			const dx = event.clientX - press.x;
			const dy = event.clientY - press.y;
			if (!press.panning) {
				if (Math.hypot(dx, dy) <= TAP_SLOP_PX) return;
				press.panning = true;
				scroller.dataset.dragging = 'true';
			}
			scroller.scrollLeft = press.left - dx;
			scroller.scrollTop = press.top - dy;
		};
		const onPointerUp = (event: PointerEvent): void => {
			if (!press || press.id !== event.pointerId) return;
			const from = press;
			press = null;
			if (from.panning) {
				delete scroller.dataset.dragging;
				return;
			}
			if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_SLOP_PX) return;
			event.stopPropagation();
			pick(event.clientX, event.clientY);
		};
		const onPointerCancel = (event: PointerEvent): void => {
			if (press?.id !== event.pointerId) return;
			if (press.panning) delete scroller.dataset.dragging;
			press = null;
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (typingIn(event.target)) return;
			const undoKey = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
			if (event.key === 'Escape') commit(null);
			else if (event.key === 'Backspace' || event.key === 'Delete' || undoKey) undoPoint();
			else return;
			// Ahead of the viewer's own keys (window, bubble phase), which would otherwise leave markup
			// mode, close the viewer or undo a markup on the same press.
			event.preventDefault();
			event.stopPropagation();
		};

		// Down on the scroller (only presses on the sheet count); move, up and cancel on the window,
		// so a drag that wanders off the viewer still ends, and still pans while it's out there.
		scroller.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('pointermove', onPointerMove, true);
		window.addEventListener('pointerup', onPointerUp, true);
		window.addEventListener('pointercancel', onPointerCancel, true);
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			delete scroller.dataset.overlayAligning;
			if (press?.panning) delete scroller.dataset.dragging;
			scroller.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('pointermove', onPointerMove, true);
			window.removeEventListener('pointerup', onPointerUp, true);
			window.removeEventListener('pointercancel', onPointerCancel, true);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	}, [active, commit, commitDone, pageSizesRef, putOverlay, scrollerRef, undoPoint]);

	// Escape puts the "Lined up" card away too.
	const finished = done !== null;
	React.useEffect(() => {
		if (!finished) return undefined;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape' || typingIn(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			commitDone(null);
		};
		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	}, [commitDone, finished]);

	const marks = React.useMemo<OverlayAlignMarks | null>(() => {
		if (!alignment || !target) return null;
		return {
			page: target.page,
			color: target.tint ?? untintedColor,
			from: alignment.from.map((point) => applyMatrix(target.matrix, point)),
			to: alignment.to,
		};
	}, [alignment, target, untintedColor]);

	return { alignment, done, marks, start, cancel, undoPoint, startOver, dismiss };
}
