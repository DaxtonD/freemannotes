import React from 'react';
import { createMarkupDraftStore, type MarkupDraftStore } from './markupStore';
import { symbolById } from './markupSymbols';
import type { Markup, MarkupTool, PageScale, SymbolMarkup } from './markupTypes';
import { newSymbol } from './useMarkupDrawing';

// Placing symbols the way you'd place a part on a drawing (his ask, 2026-12-08): the shape you've
// picked rides under the mouse as a faint preview, a tap of Space turns it 90°, and a click puts it
// down exactly as shown. Space TAP, because Space HELD already means "hand tool" while marking up
// (hold, drag, let go): a press of Space that had a drag in it panned, and only one without is a turn.
//
// With the select tool the same tap turns the symbol you're dragging ("pick it up, turn it, put it
// down") or, failing that, the one selected. Boxes and text turn the same way (any of them can be
// turned freely too, by the rotate handle above the selection).
//
// A phone has no mouse to carry a preview, and press-and-hold-to-place was ruled out (it fights
// one-finger scrolling), so there the turn is the tool bar's button and the bar's symbols turn with
// it: you set which way round, then every tap places it that way. Strut is dragged out to length,
// so none of this applies to it.

type Rotation = SymbolMarkup['rotation'];

type UseSymbolPlacementOptions = {
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	/** The tool the drawing hook is using (null while it's put away). */
	tool: MarkupTool | null;
	symbolId: string;
	color: string;
	items: readonly Markup[];
	pageScales: ReadonlyMap<number, PageScale>;
	pageSizesRef: React.RefObject<ReadonlyMap<number, { width: number; height: number }>>;
	spaceHeldRef: React.MutableRefObject<boolean>;
	/** Filled in by the drawing hook: turns a symbol mid-drag, true if there was one. */
	rotateDragRef: React.MutableRefObject<(() => boolean) | null>;
	/** Turns the selected symbol, if a symbol is selected. */
	onRotateSelection: () => void;
};

export type SymbolPlacement = {
	rotation: Rotation;
	/** Turn the next symbol 90° clockwise. */
	rotate: () => void;
	/** The preview under the mouse, drawn faint on its page. */
	ghostStore: MarkupDraftStore;
	/** Whether the symbol picked can be turned before it's placed (not strut). */
	canRotate: boolean;
};

const typingIn = (target: EventTarget | null): boolean =>
	target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

export function useSymbolPlacement(options: UseSymbolPlacementOptions): SymbolPlacement {
	const { scrollerRef, tool, symbolId } = options;
	const [rotation, setRotation] = React.useState<Rotation>(0);
	const [ghostStore] = React.useState(createMarkupDraftStore);
	const latest = React.useRef({ ...options, rotation });
	latest.current = { ...options, rotation };
	/** Draws the preview again where the mouse last was (after a turn, or a scroll under a still mouse). */
	const refreshRef = React.useRef<(() => void) | null>(null);
	const placesShape = tool === 'symbol' && !symbolById(symbolId)?.run;

	const rotate = React.useCallback((): void => {
		// From the ref, not the state: two quick taps can land before React renders the first.
		const next = ((latest.current.rotation + 90) % 360) as Rotation;
		latest.current.rotation = next;
		setRotation(next);
		refreshRef.current?.();
	}, []);

	// The preview under the mouse.
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || !placesShape) return undefined;
		let mouse: { x: number; y: number } | null = null;
		const show = (): void => {
			const current = latest.current;
			if (!mouse || current.spaceHeldRef.current) {
				ghostStore.set(null);
				return;
			}
			const host = (document.elementFromPoint(mouse.x, mouse.y) as Element | null)?.closest<HTMLElement>('[data-pdf-page]');
			const page = host ? Number(host.dataset.pdfPage) : NaN;
			const size = current.pageSizesRef.current?.get(page);
			const rect = host?.getBoundingClientRect();
			if (!host || !scroller.contains(host) || !size || !rect || rect.width <= 0 || rect.height <= 0) {
				ghostStore.set(null);
				return;
			}
			const unitsPerPx = size.width / rect.width;
			const point = { host, page, size, unitsPerPx, x: (mouse.x - rect.left) * unitsPerPx, y: (mouse.y - rect.top) * (size.height / rect.height) };
			ghostStore.set(newSymbol(point, current.symbolId, current.color, current.items, current.pageScales.get(page) ?? null, current.rotation));
		};
		refreshRef.current = show;
		const onPointerMove = (event: PointerEvent): void => {
			if (event.pointerType !== 'mouse') return;
			mouse = { x: event.clientX, y: event.clientY };
			// A button down is a click on its way (placed on release) or a pan: no preview meanwhile.
			if (event.buttons !== 0) ghostStore.set(null);
			else show();
		};
		const onPointerDown = (): void => ghostStore.set(null);
		const onLeave = (): void => {
			mouse = null;
			ghostStore.set(null);
		};
		scroller.addEventListener('pointermove', onPointerMove);
		scroller.addEventListener('pointerdown', onPointerDown);
		scroller.addEventListener('pointerleave', onLeave);
		scroller.addEventListener('scroll', show, { passive: true });
		return () => {
			refreshRef.current = null;
			scroller.removeEventListener('pointermove', onPointerMove);
			scroller.removeEventListener('pointerdown', onPointerDown);
			scroller.removeEventListener('pointerleave', onLeave);
			scroller.removeEventListener('scroll', show);
			ghostStore.set(null);
		};
	}, [ghostStore, placesShape, scrollerRef]);

	// The colour, size or symbol changed under a still mouse: redraw the preview to match.
	React.useEffect(() => {
		refreshRef.current?.();
	}, [options.color, options.items, symbolId]);

	// A Space tap turns; a Space hold with a drag in it was the hand tool.
	const turnsWithSpace = placesShape || tool === 'select';
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || !turnsWithSpace) return undefined;
		let held = false;
		let panned = false;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.code !== 'Space' || event.repeat || typingIn(event.target)) return;
			held = true;
			panned = false;
			ghostStore.set(null);
		};
		const onPointerDown = (): void => {
			if (held) panned = true;
		};
		const onKeyUp = (event: KeyboardEvent): void => {
			if (event.code !== 'Space' || !held) return;
			held = false;
			// Ours either way: a tool bar button keeps focus after it's clicked, and Space would click it
			// again on the way up (the Turn button would turn it twice).
			event.preventDefault();
			// Space is up: the hand tool is over whichever of us hears the key first.
			latest.current.spaceHeldRef.current = false;
			if (panned) {
				refreshRef.current?.();
				return;
			}
			if (latest.current.tool === 'select') {
				if (!latest.current.rotateDragRef.current?.()) latest.current.onRotateSelection();
				return;
			}
			rotate();
		};
		const onBlur = (): void => {
			held = false;
		};
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);
		window.addEventListener('blur', onBlur);
		scroller.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('blur', onBlur);
			scroller.removeEventListener('pointerdown', onPointerDown, true);
		};
	}, [ghostStore, rotate, scrollerRef, turnsWithSpace]);

	return { rotation, rotate, ghostStore, canRotate: placesShape };
}
