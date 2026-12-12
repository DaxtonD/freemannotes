import React from 'react';
import { boxPolygon, insidePolygon, tallyCircuits, type CircuitLabel, type CountedCircuit, type PageBox, type PagePoint } from './circuitCount';
import styles from './CircuitCount.module.css';

// The Count tool's selection (circuitCount.ts does the reading). A congested electrical plan
// needs more than one box (his ask, 2026-12-10), so:
//   - drag: a box;
//   - tap, tap, tap: a shape of any outline, closed by tapping its first point, a double-click
//     or Enter;
//   - Shift with either: added to what's already picked, instead of starting over;
//   - tap a label: in or out by hand, whatever the areas say.
// Every circuit label on the sheet gets a faint outline while counting, so it's clear what can be
// tapped; picked ones are solid, ones taken out by hand are dashed red.
//
// It's all drawn in one SVG laid over the page: never markup, never saved, gone with the card.

export type CircuitCountResult =
	| { id: number; page: number; status: 'reading' }
	| { id: number; page: number; status: 'done'; hasText: boolean; circuits: CountedCircuit[]; labels: number; bounds: PageBox; overlays: number };

/** A page's circuit labels, its own plus (when asked) those of the sheets overlaid on it, and how many overlays it has showing. */
export type CountPageLabels = { hasText: boolean; labels: CircuitLabel[]; overlays: number };

const OVERLAYS_KEY = 'freemannotes.circuitCountOverlays.v1';

function readIncludeOverlays(): boolean {
	try {
		return window.localStorage.getItem(OVERLAYS_KEY) !== '0';
	} catch {
		return true;
	}
}

/** Further than this between press and release is a drag, not a tap. */
const TAP_SLOP_PX = 6;
/** A tap this close to a shape's first point closes it: a mouse, then a finger. */
const CLOSE_PX = 14;
const CLOSE_TOUCH_PX = 26;
/** A tap this close to a label's box counts as on it: a mouse, then a finger, which is a lot less exact. */
const LABEL_REACH_PX = 4;
const LABEL_REACH_TOUCH_PX = 12;

type Session = {
	/** Identifies the current result: a new area that replaces the old gets a new one. */
	id: number;
	page: number;
	host: HTMLElement;
	mark: HTMLElement;
	svg: SVGSVGElement;
	loaded: boolean;
	hasText: boolean;
	/** Overlays showing on the page when it was read. */
	overlays: number;
	labels: CircuitLabel[];
	areas: PagePoint[][];
	/** Labels put in (true) or taken out (false) by hand, by index into `labels`. */
	manual: Map<number, boolean>;
	shape: { points: PagePoint[]; add: boolean } | null;
	hover: PagePoint | null;
	band: PagePoint[] | null;
};

const pointsAttr = (points: readonly PagePoint[]): string => points.map((point) => `${point.x},${point.y}`).join(' ');

export function useCircuitCount(options: {
	scrollerRef: React.RefObject<HTMLElement | null>;
	active: boolean;
	readPageLabels: (page: number, withOverlays: boolean) => Promise<CountPageLabels>;
}): {
	result: CircuitCountResult | null;
	shapePoints: number;
	includeOverlays: boolean;
	setIncludeOverlays: (include: boolean) => void;
	/** New areas add to what's picked instead of starting over, like holding Shift. A phone has no Shift. */
	addMode: boolean;
	setAddMode: (add: boolean) => void;
	close: () => void;
	finishShape: () => void;
	cancelShape: () => void;
} {
	const { scrollerRef, active } = options;
	const readRef = React.useRef(options.readPageLabels);
	readRef.current = options.readPageLabels;
	// Count the sheets overlaid on the page too (lighting over power, his ask). On unless turned off on this device.
	const [includeOverlays, setIncludeOverlaysState] = React.useState(readIncludeOverlays);
	const includeOverlaysRef = React.useRef(includeOverlays);
	includeOverlaysRef.current = includeOverlays;
	const [result, setResult] = React.useState<CircuitCountResult | null>(null);
	const [shapePoints, setShapePoints] = React.useState(0);
	const [addMode, setAddModeState] = React.useState(false);
	const addModeRef = React.useRef(addMode);
	addModeRef.current = addMode;
	const setAddMode = React.useCallback((add: boolean): void => {
		addModeRef.current = add;
		setAddModeState(add);
	}, []);
	const sessionRef = React.useRef<Session | null>(null);
	const nextIdRef = React.useRef(0);

	const picked = (session: Session): boolean[] => session.labels.map((label, index) => (
		session.manual.get(index) ?? session.areas.some((area) => insidePolygon(label.x, label.y, area))
	));

	const draw = React.useCallback((session: Session, flags: readonly boolean[] = picked(session)): void => {
		const rect = session.host.getBoundingClientRect();
		const parts: string[] = [];
		for (const area of session.areas) parts.push(`<polygon class="${styles.area}" points="${pointsAttr(area)}" vector-effect="non-scaling-stroke"/>`);
		if (session.band) parts.push(`<polygon class="${styles.area}" points="${pointsAttr(session.band)}" vector-effect="non-scaling-stroke"/>`);
		session.labels.forEach((label, index) => {
			const className = flags[index] ? styles.picked : session.manual.get(index) === false ? styles.dropped : styles.open;
			const { left, top, width, height } = label.rect;
			parts.push(`<rect class="${className}" x="${left}" y="${top}" width="${width}" height="${height}" vector-effect="non-scaling-stroke"/>`);
		});
		if (session.shape) {
			const line = session.hover ? [...session.shape.points, session.hover] : session.shape.points;
			parts.push(`<polyline class="${styles.shape}" points="${pointsAttr(line)}" vector-effect="non-scaling-stroke"/>`);
			// The first point, as a little square: tap it to close the shape.
			const first = session.shape.points[0];
			const w = rect.width > 0 ? 10 / rect.width : 0;
			const h = rect.height > 0 ? 10 / rect.height : 0;
			parts.push(`<rect class="${styles.shapeStart}" x="${first.x - w / 2}" y="${first.y - h / 2}" width="${w}" height="${h}" vector-effect="non-scaling-stroke"/>`);
		}
		session.svg.innerHTML = parts.join('');
	}, []);

	const publish = React.useCallback((session: Session): void => {
		if (sessionRef.current !== session) return;
		const hasPick = session.areas.length > 0 || session.manual.size > 0;
		if (!session.loaded) {
			draw(session, []);
			setResult(hasPick ? { id: session.id, page: session.page, status: 'reading' } : null);
			return;
		}
		const flags = picked(session);
		draw(session, flags);
		if (!hasPick) {
			setResult(null);
			return;
		}
		const chosen = session.labels.filter((_, index) => flags[index]);
		const xs = [...session.areas.flat().map((point) => point.x), ...chosen.flatMap((label) => [label.rect.left, label.rect.left + label.rect.width])];
		const ys = [...session.areas.flat().map((point) => point.y), ...chosen.flatMap((label) => [label.rect.top, label.rect.top + label.rect.height])];
		setResult({
			id: session.id,
			page: session.page,
			status: 'done',
			hasText: session.hasText,
			circuits: tallyCircuits(chosen),
			labels: chosen.length,
			bounds: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) },
			overlays: session.overlays,
		});
	}, [draw]);

	const close = React.useCallback((): void => {
		sessionRef.current?.mark.remove();
		sessionRef.current = null;
		setResult(null);
		setShapePoints(0);
		setAddMode(false);
	}, [setAddMode]);

	// Reads the page's labels into the session. Hand picks are by label index, so a re-read drops them.
	const load = React.useCallback((session: Session): void => {
		const empty: CountPageLabels = { hasText: false, labels: [], overlays: 0 };
		readRef.current(session.page, includeOverlaysRef.current).catch(() => empty).then((read) => {
			if (sessionRef.current !== session) return;
			session.loaded = true;
			session.hasText = read.hasText;
			session.labels = read.labels;
			session.overlays = read.overlays;
			session.manual.clear();
			publish(session);
		});
	}, [publish]);

	const setIncludeOverlays = React.useCallback((include: boolean): void => {
		setIncludeOverlaysState(include);
		includeOverlaysRef.current = include;
		try {
			window.localStorage.setItem(OVERLAYS_KEY, include ? '1' : '0');
		} catch {
			// Storage blocked: it still holds for now.
		}
		const session = sessionRef.current;
		if (session) load(session);
	}, [load]);

	const addArea = React.useCallback((session: Session, area: PagePoint[], add: boolean): void => {
		if (!add) {
			session.areas = [area];
			session.manual.clear();
			session.id = ++nextIdRef.current;
		} else {
			session.areas.push(area);
		}
		publish(session);
	}, [publish]);

	const cancelShape = React.useCallback((): void => {
		const session = sessionRef.current;
		if (!session?.shape) return;
		session.shape = null;
		session.hover = null;
		setShapePoints(0);
		draw(session);
	}, [draw]);

	const finishShape = React.useCallback((): void => {
		const session = sessionRef.current;
		if (!session?.shape) return;
		const { points, add } = session.shape;
		session.shape = null;
		session.hover = null;
		setShapePoints(0);
		if (points.length < 3) {
			draw(session);
			return;
		}
		addArea(session, points, add);
	}, [addArea, draw]);

	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!active || !scroller) {
			close();
			return undefined;
		}
		scroller.dataset.circuitCounting = 'true';
		let press: { id: number; session: Session; x: number; y: number; clientX: number; clientY: number; shift: boolean; touch: boolean; moved: boolean } | null = null;
		let hoverFrame = 0;

		const at = (host: HTMLElement, clientX: number, clientY: number): PagePoint => {
			const rect = host.getBoundingClientRect();
			return {
				x: Math.min(1, Math.max(0, rect.width > 0 ? (clientX - rect.left) / rect.width : 0)),
				y: Math.min(1, Math.max(0, rect.height > 0 ? (clientY - rect.top) / rect.height : 0)),
			};
		};
		const apartPx = (session: Session, a: PagePoint, b: PagePoint): number => {
			const rect = session.host.getBoundingClientRect();
			return Math.hypot((a.x - b.x) * rect.width, (a.y - b.y) * rect.height);
		};
		const labelAt = (session: Session, point: PagePoint, touch: boolean): number => {
			const rect = session.host.getBoundingClientRect();
			const reach = touch ? LABEL_REACH_TOUCH_PX : LABEL_REACH_PX;
			const reachX = rect.width > 0 ? reach / rect.width : 0;
			const reachY = rect.height > 0 ? reach / rect.height : 0;
			return session.labels.findIndex(({ rect: box }) => (
				point.x >= box.left - reachX && point.x <= box.left + box.width + reachX
				&& point.y >= box.top - reachY && point.y <= box.top + box.height + reachY
			));
		};

		// One counting session per page. Moving to another page starts over.
		const begin = (host: HTMLElement, page: number): Session => {
			const current = sessionRef.current;
			if (current && current.page === page && current.host === host && host.isConnected) return current;
			close();
			const mark = document.createElement('div');
			mark.className = styles.mark;
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
			svg.setAttribute('viewBox', '0 0 1 1');
			svg.setAttribute('preserveAspectRatio', 'none');
			mark.appendChild(svg);
			host.appendChild(mark);
			const session: Session = {
				id: ++nextIdRef.current, page, host, mark, svg, loaded: false, hasText: false, overlays: 0, labels: [], areas: [], manual: new Map(), shape: null, hover: null, band: null,
			};
			sessionRef.current = session;
			load(session);
			return session;
		};

		const onPointerDown = (event: PointerEvent): void => {
			// A second finger is a pinch, not part of a pick: drop the half-drawn box.
			if (!event.isPrimary) {
				if (press?.session.band) {
					press.session.band = null;
					draw(press.session);
				}
				press = null;
				return;
			}
			if (event.pointerType === 'mouse' && event.button !== 0) return;
			const host = (event.target as Element | null)?.closest?.<HTMLElement>('[data-pdf-page]');
			if (!host) return;
			event.preventDefault();
			event.stopPropagation();
			const session = begin(host, Number(host.dataset.pdfPage));
			const point = at(host, event.clientX, event.clientY);
			press = { id: event.pointerId, session, x: point.x, y: point.y, clientX: event.clientX, clientY: event.clientY, shift: event.shiftKey || addModeRef.current, touch: event.pointerType !== 'mouse', moved: false };
		};
		const onPointerMove = (event: PointerEvent): void => {
			const session = sessionRef.current;
			if (press && event.pointerId === press.id) {
				event.preventDefault();
				if (!press.moved && !press.session.shape && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > TAP_SLOP_PX) press.moved = true;
				if (press.moved) {
					const point = at(press.session.host, event.clientX, event.clientY);
					press.session.band = boxPolygon({ left: Math.min(press.x, point.x), top: Math.min(press.y, point.y), right: Math.max(press.x, point.x), bottom: Math.max(press.y, point.y) });
					draw(press.session);
				}
				return;
			}
			// With a mouse, the shape's next edge follows the pointer.
			if (session?.shape && event.pointerType === 'mouse') {
				session.hover = at(session.host, event.clientX, event.clientY);
				if (!hoverFrame) {
					hoverFrame = window.requestAnimationFrame(() => {
						hoverFrame = 0;
						if (sessionRef.current === session) draw(session);
					});
				}
			}
		};
		const onPointerUp = (event: PointerEvent): void => {
			if (!press || event.pointerId !== press.id) return;
			const from = press;
			press = null;
			event.stopPropagation();
			const session = from.session;
			if (sessionRef.current !== session) return;
			const point = at(session.host, event.clientX, event.clientY);
			if (from.moved) {
				session.band = null;
				const box = { left: Math.min(from.x, point.x), top: Math.min(from.y, point.y), right: Math.max(from.x, point.x), bottom: Math.max(from.y, point.y) };
				if (apartPx(session, { x: box.left, y: box.top }, { x: box.right, y: box.bottom }) < TAP_SLOP_PX * 2) {
					draw(session);
					return;
				}
				addArea(session, boxPolygon(box), from.shift);
				return;
			}
			if (session.shape) {
				const { points } = session.shape;
				if (points.length >= 3 && apartPx(session, points[0], point) <= (from.touch ? CLOSE_TOUCH_PX : CLOSE_PX)) {
					finishShape();
					return;
				}
				points.push(point);
				setShapePoints(points.length);
				draw(session);
				return;
			}
			const label = labelAt(session, point, from.touch);
			if (label >= 0) {
				const flags = picked(session);
				session.manual.set(label, !flags[label]);
				publish(session);
				return;
			}
			session.shape = { points: [point], add: from.shift };
			setShapePoints(1);
			draw(session);
		};
		const onPointerCancel = (event: PointerEvent): void => {
			if (!press || event.pointerId !== press.id) return;
			press.session.band = null;
			draw(press.session);
			press = null;
		};
		const onDoubleClick = (event: MouseEvent): void => {
			const session = sessionRef.current;
			if (!session?.shape) return;
			event.preventDefault();
			event.stopPropagation();
			// The double-click's two presses each added a point on the same spot: drop the extra.
			const { points } = session.shape;
			while (points.length >= 2 && apartPx(session, points[points.length - 1], points[points.length - 2]) <= CLOSE_PX) points.pop();
			finishShape();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			const session = sessionRef.current;
			if (!session) return;
			if (event.key === 'Enter' && session.shape) {
				event.preventDefault();
				event.stopPropagation();
				finishShape();
				return;
			}
			if (event.key !== 'Escape') return;
			// Esc backs out one step: the shape being drawn, then the count. The next is the viewer's.
			event.stopPropagation();
			press = null;
			if (session.shape) cancelShape();
			else close();
		};

		scroller.addEventListener('pointerdown', onPointerDown, true);
		scroller.addEventListener('dblclick', onDoubleClick, true);
		window.addEventListener('pointermove', onPointerMove, true);
		window.addEventListener('pointerup', onPointerUp, true);
		window.addEventListener('pointercancel', onPointerCancel, true);
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
			delete scroller.dataset.circuitCounting;
			scroller.removeEventListener('pointerdown', onPointerDown, true);
			scroller.removeEventListener('dblclick', onDoubleClick, true);
			window.removeEventListener('pointermove', onPointerMove, true);
			window.removeEventListener('pointerup', onPointerUp, true);
			window.removeEventListener('pointercancel', onPointerCancel, true);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	}, [active, addArea, cancelShape, close, draw, finishShape, load, publish, scrollerRef]);


	return { result, shapePoints, includeOverlays, setIncludeOverlays, addMode, setAddMode, close, finishShape, cancelShape };
}
