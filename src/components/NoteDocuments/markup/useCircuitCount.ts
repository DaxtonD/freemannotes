import React from 'react';
import type { PdfPageText } from '../pdfTextSearch';
import { countCircuitsInBox, type CircuitCount, type PageBox } from './circuitCount';
import styles from './CircuitCount.module.css';

// The Count tool's drag: a box pulled out over a page, then the circuit labels inside it
// (circuitCount.ts). Mouse, pen or one finger. The box and an outline round every label it found
// stay on the sheet while the result is open, so a label it missed is easy to spot.
//
// The outlines are plain elements added to the page while the card is up, not markup. They're
// never saved, and they're gone when the card closes, the tool changes, or a new box is drawn.

export type CircuitCountResult =
	| { id: number; page: number; status: 'reading' }
	| ({ id: number; page: number; status: 'done'; hasText: boolean } & CircuitCount);

/** Smaller than this either way is a tap or a wobble, not a box. */
const MIN_BOX_PX = 8;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

function place(element: HTMLElement, box: PageBox): void {
	element.style.left = `${box.left * 100}%`;
	element.style.top = `${box.top * 100}%`;
	element.style.width = `${(box.right - box.left) * 100}%`;
	element.style.height = `${(box.bottom - box.top) * 100}%`;
}

export function useCircuitCount(options: {
	scrollerRef: React.RefObject<HTMLElement | null>;
	active: boolean;
	readPageText: (page: number) => Promise<PdfPageText>;
}): { result: CircuitCountResult | null; close: () => void } {
	const { scrollerRef, active } = options;
	const readRef = React.useRef(options.readPageText);
	readRef.current = options.readPageText;
	const [result, setResult] = React.useState<CircuitCountResult | null>(null);
	const markRef = React.useRef<HTMLElement | null>(null);
	// Bumped by every new box and every close, so a slow read can't land on a newer one.
	const requestRef = React.useRef(0);

	const close = React.useCallback((): void => {
		requestRef.current += 1;
		markRef.current?.remove();
		markRef.current = null;
		setResult(null);
	}, []);

	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!active || !scroller) {
			close();
			return undefined;
		}
		scroller.dataset.circuitCounting = 'true';
		let drag: { id: number; host: HTMLElement; page: number; x: number; y: number; box: HTMLElement } | null = null;

		const at = (host: HTMLElement, clientX: number, clientY: number): { x: number; y: number } => {
			const rect = host.getBoundingClientRect();
			return {
				x: clamp(rect.width > 0 ? (clientX - rect.left) / rect.width : 0),
				y: clamp(rect.height > 0 ? (clientY - rect.top) / rect.height : 0),
			};
		};
		const between = (a: { x: number; y: number }, b: { x: number; y: number }): PageBox => ({
			left: Math.min(a.x, b.x),
			top: Math.min(a.y, b.y),
			right: Math.max(a.x, b.x),
			bottom: Math.max(a.y, b.y),
		});

		const onPointerDown = (event: PointerEvent): void => {
			// A second finger is a pinch, not a corner of the box.
			if (!event.isPrimary) {
				if (drag) close();
				drag = null;
				return;
			}
			if (event.pointerType === 'mouse' && event.button !== 0) return;
			const host = (event.target as Element | null)?.closest?.<HTMLElement>('[data-pdf-page]');
			if (!host) return;
			event.preventDefault();
			event.stopPropagation();
			close();
			const mark = document.createElement('div');
			mark.className = styles.mark;
			const box = document.createElement('div');
			box.className = styles.box;
			mark.appendChild(box);
			host.appendChild(mark);
			markRef.current = mark;
			const start = at(host, event.clientX, event.clientY);
			drag = { id: event.pointerId, host, page: Number(host.dataset.pdfPage), x: start.x, y: start.y, box };
			place(box, between(start, start));
		};
		const onPointerMove = (event: PointerEvent): void => {
			if (!drag || event.pointerId !== drag.id) return;
			event.preventDefault();
			place(drag.box, between(drag, at(drag.host, event.clientX, event.clientY)));
		};
		const onPointerUp = (event: PointerEvent): void => {
			if (!drag || event.pointerId !== drag.id) return;
			const done = drag;
			drag = null;
			event.stopPropagation();
			const box = between(done, at(done.host, event.clientX, event.clientY));
			const rect = done.host.getBoundingClientRect();
			if ((box.right - box.left) * rect.width < MIN_BOX_PX || (box.bottom - box.top) * rect.height < MIN_BOX_PX) {
				close();
				return;
			}
			const id = ++requestRef.current;
			setResult({ id, page: done.page, status: 'reading' });
			const finish = (text: PdfPageText | null): void => {
				if (id !== requestRef.current) return;
				const count = text ? countCircuitsInBox(text, box) : { circuits: [], rects: [], labels: 0 };
				const mark = markRef.current;
				for (const found of count.rects) {
					const outline = document.createElement('div');
					outline.className = styles.label;
					place(outline, { left: found.left, top: found.top, right: found.left + found.width, bottom: found.top + found.height });
					mark?.appendChild(outline);
				}
				setResult({ id, page: done.page, status: 'done', hasText: Boolean(text?.hasText), ...count });
			};
			readRef.current(done.page).then(finish, () => finish(null));
		};
		const onPointerCancel = (event: PointerEvent): void => {
			if (!drag || event.pointerId !== drag.id) return;
			drag = null;
			close();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== 'Escape' || !markRef.current) return;
			// Esc puts the count away first; the next one is the viewer's.
			event.stopPropagation();
			drag = null;
			close();
		};

		scroller.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('pointermove', onPointerMove, true);
		window.addEventListener('pointerup', onPointerUp, true);
		window.addEventListener('pointercancel', onPointerCancel, true);
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			delete scroller.dataset.circuitCounting;
			scroller.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('pointermove', onPointerMove, true);
			window.removeEventListener('pointerup', onPointerUp, true);
			window.removeEventListener('pointercancel', onPointerCancel, true);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	}, [active, close, scrollerRef]);

	return { result, close };
}
