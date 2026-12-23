import React from 'react';
import { locateFindMatch, stepFindIndex, totalFindMatches, type FindSegment } from '../../../core/noteFind';

// The state behind "find in note": which match you're on, across every part of the note in reading
// order (title, body, each checklist row), and the scrolling.
//
// Scrolling happens exactly twice-ish: once when the note opens with matches, and once per press of
// up or down. Never because the note changed or the count did, so nothing moves under you while
// you read or type. A requested scroll waits until the current mark is actually on screen (a
// section or the completed list may still be opening), then lands it a third of the way down.

export type NoteFind = {
	active: boolean;
	query: string;
	total: number;
	current: number;
	/** The current match's index within one segment, or null if it's in another. */
	localFor: (key: string) => number | null;
	currentKey: string | null;
	next: () => void;
	previous: () => void;
};

function findScroller(node: HTMLElement): HTMLElement | null {
	let current = node.parentElement;
	while (current) {
		const overflowY = window.getComputedStyle(current).overflowY;
		if ((overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') && current.scrollHeight > current.clientHeight + 1) return current;
		current = current.parentElement;
	}
	return null;
}

function isShown(element: HTMLElement): boolean {
	return element.getClientRects().length > 0;
}

/** Brings `element` a third of the way down its scroller. `smooth` for a step, instant on open. */
function scrollIntoThird(element: HTMLElement, smooth: boolean): void {
	const scroller = findScroller(element);
	if (!scroller) return;
	const elementTop = element.getBoundingClientRect().top;
	const scrollerTop = scroller.getBoundingClientRect().top;
	const target = scroller.scrollTop + (elementTop - scrollerTop) - scroller.clientHeight / 3;
	scroller.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
}

/** The title's segment key. The title is always on screen, so stepping to it never scrolls. */
export const FIND_TITLE_KEY = 'title';

export function useNoteFind(args: {
	query: string | null | undefined;
	segments: readonly FindSegment[];
	/**
	 * Every segment's count is known (the body editor has reported). With none found by then, the
	 * scroll on opening is dropped, so typing the word later can't make the note jump.
	 */
	countsReady: boolean;
	/** Where the marks live: the editor's own element. */
	containerRef: React.RefObject<HTMLElement | null>;
	/** When the current match has no mark to scroll to (it straddles formatting), what to scroll to instead. */
	fallbackElement?: (key: string) => HTMLElement | null;
}): NoteFind {
	const query = String(args.query ?? '').trim();
	const total = query ? totalFindMatches(args.segments) : 0;
	const [current, setCurrent] = React.useState(0);
	// 'open' until the first scroll on opening has happened, 'step' after a press, null otherwise.
	const pendingScrollRef = React.useRef<'open' | 'step' | null>(query ? 'open' : null);
	const previousQueryRef = React.useRef(query);
	if (previousQueryRef.current !== query) {
		previousQueryRef.current = query;
		pendingScrollRef.current = query ? 'open' : null;
	}

	React.useEffect(() => {
		setCurrent(0);
	}, [query]);

	const clamped = total > 0 ? Math.min(current, total - 1) : 0;
	const located = total > 0 ? locateFindMatch(args.segments, clamped) : null;
	const currentKey = located?.key ?? null;
	const currentLocal = located?.local ?? null;

	const step = React.useCallback((direction: 1 | -1): void => {
		if (total < 2) return;
		pendingScrollRef.current = 'step';
		setCurrent((value) => stepFindIndex(Math.min(value, total - 1), total, direction));
	}, [total]);

	const { containerRef, fallbackElement, countsReady } = args;
	React.useLayoutEffect(() => {
		const pending = pendingScrollRef.current;
		if (!pending || typeof window === 'undefined') return;
		if (countsReady && total === 0) {
			pendingScrollRef.current = null;
			return;
		}
		if (!currentKey) return;
		if (currentKey === FIND_TITLE_KEY) {
			pendingScrollRef.current = null;
			return;
		}
		const container = containerRef.current;
		if (!container) return;
		const mark = container.querySelector<HTMLElement>('.note-find-mark.is-current');
		const target = mark && isShown(mark) ? mark : (fallbackElement?.(currentKey) ?? null);
		// Not drawn yet (a section or the completed list is still opening): try again next render.
		if (!target || !isShown(target)) return;
		pendingScrollRef.current = null;
		scrollIntoThird(target, pending === 'step');
	});

	return {
		active: total > 0,
		query,
		total,
		current: clamped,
		localFor: (key) => (currentKey === key ? currentLocal : null),
		currentKey,
		next: () => step(1),
		previous: () => step(-1),
	};
}
