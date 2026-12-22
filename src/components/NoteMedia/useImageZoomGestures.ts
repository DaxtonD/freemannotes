import React from 'react';
import {
	DOUBLE_TAP_SCALE,
	IDENTITY,
	MAX_SCALE,
	MIN_SCALE,
	clampOffsets,
	distance,
	flingTarget,
	isZoomed,
	midpoint,
	panTransform,
	pinchTransform,
	rubberBand,
	settleTransform,
	swipeDecision,
	velocityFrom,
	zoomAround,
	type Point,
	type Size,
	type ZoomTransform,
} from './zoomPanMath';

// Touch, pen and mouse handling for the image viewer, meant to feel like a phone's own photo app:
//
//   - Pinch zooms around the point between your fingers, and moving both fingers moves the picture.
//   - One finger on a zoomed picture pans it, and a flick keeps it gliding to a stop at the edge.
//     It NEVER changes picture: zoomed in, every drag is a pan. (It used to treat a long pan that
//     reached the edge as "next", so flicking around a zoomed photo kept throwing you to another.)
//   - One finger on an unzoomed picture swipes to the next or previous one, and the picture
//     follows the finger while you do it.
//   - Double tap zooms in on the spot you tapped, or back out.
//   - Past an edge, or past the ends of the zoom range, it stretches and springs back.
//   - Mouse wheel and trackpad pinch zoom around the pointer.
//
// The transform is written straight onto the <img> while a finger moves, without a React render per
// frame. React doesn't manage the image's transform at all (no `transform` in its style prop), so
// the two can't fight. The glide and spring-back after release are a CSS transition; touching the
// picture mid-glide stops it exactly where it is on screen.

type PointerSample = { t: number; x: number; y: number };

type Gesture =
	| { kind: 'idle' }
	| {
		kind: 'drag';
		pointerId: number;
		startClient: Point;
		start: ZoomTransform;
		/** Zoomed in when it started (or carried on from a pinch): a pan, never a swipe. */
		pan: boolean;
		moved: boolean;
		/** Unzoomed only: which way the drag went first. Up/down does nothing. */
		axis: 'x' | 'y' | null;
		samples: PointerSample[];
	}
	| { kind: 'pinch'; ids: [number, number]; startMid: Point; startDistance: number; start: ZoomTransform; lastMid: Point };

// Finger slop before a press counts as a drag rather than a tap, and how far apart / how quickly two
// taps make a double tap. Both describe hands, not the network: the usual platform numbers.
const TAP_SLOP_PX = 8;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP_PX = 28;
const SETTLE_MS = 240;
const SETTLE_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const GLIDE_EASING = 'cubic-bezier(0.15, 0.85, 0.3, 1)';

function transformCss(transform: ZoomTransform): string {
	return `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`;
}

export function useImageZoomGestures(options: {
	stageRef: React.RefObject<HTMLDivElement | null>;
	imageRef: React.RefObject<HTMLImageElement | null>;
	/** Changes when another picture is shown: everything resets. */
	resetKey: string;
	hasNext: boolean;
	hasPrevious: boolean;
	onNext: () => void;
	onPrevious: () => void;
}): {
	handlers: {
		onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
		onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
		onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
		onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => void;
		onWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
	};
	dragging: boolean;
} {
	const { stageRef, imageRef, resetKey } = options;
	const [dragging, setDragging] = React.useState(false);
	const transformRef = React.useRef<ZoomTransform>({ ...IDENTITY });
	const gestureRef = React.useRef<Gesture>({ kind: 'idle' });
	const pointersRef = React.useRef(new Map<number, Point>());
	// Once two fingers were down, nothing in that touch is a tap or a swipe.
	const hadPinchRef = React.useRef(false);
	const lastTapRef = React.useRef<{ t: number; x: number; y: number } | null>(null);
	const latestRef = React.useRef(options);
	latestRef.current = options;

	/** The stage's and the picture's laid-out sizes, and the stage's middle on screen. */
	const measure = React.useCallback((): { stage: Size; image: Size; center: Point } | null => {
		const stageEl = stageRef.current;
		const imageEl = imageRef.current;
		if (!stageEl || !imageEl) return null;
		const rect = stageEl.getBoundingClientRect();
		return {
			stage: { width: rect.width, height: rect.height },
			// offsetWidth/Height ignore transforms: the picture's size at scale 1.
			image: { width: imageEl.offsetWidth, height: imageEl.offsetHeight },
			center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
		};
	}, [imageRef, stageRef]);

	const apply = React.useCallback((next: ZoomTransform, animation?: { ms: number; easing: string }): void => {
		transformRef.current = next;
		const imageEl = imageRef.current;
		if (!imageEl) return;
		imageEl.style.transition = animation ? `transform ${animation.ms}ms ${animation.easing}` : 'none';
		imageEl.style.transform = transformCss(next);
	}, [imageRef]);

	/** Stops a glide or spring-back exactly where it is on screen. */
	const freeze = React.useCallback((): void => {
		const imageEl = imageRef.current;
		if (!imageEl || typeof window === 'undefined') return;
		if (!imageEl.style.transition || imageEl.style.transition === 'none') return;
		const computed = window.getComputedStyle(imageEl).transform;
		if (computed && computed !== 'none' && typeof DOMMatrixReadOnly !== 'undefined') {
			const matrix = new DOMMatrixReadOnly(computed);
			apply({ scale: matrix.a || 1, x: matrix.e, y: matrix.f });
		} else {
			apply(transformRef.current);
		}
	}, [apply, imageRef]);

	// Another picture: start from scratch. Its <img> is a new element, untransformed.
	React.useEffect(() => {
		transformRef.current = { ...IDENTITY };
		gestureRef.current = { kind: 'idle' };
		pointersRef.current.clear();
		hadPinchRef.current = false;
		lastTapRef.current = null;
		setDragging(false);
	}, [resetKey]);

	// Rotating the phone changes the stage: pull the picture back inside its edges.
	React.useEffect(() => {
		if (typeof window === 'undefined') return undefined;
		const onResize = (): void => {
			const sizes = measure();
			if (!sizes || gestureRef.current.kind !== 'idle') return;
			apply(settleTransform(transformRef.current, sizes.image, sizes.stage));
		};
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, [apply, measure]);

	const startPinch = React.useCallback((): void => {
		const sizes = measure();
		const entries = Array.from(pointersRef.current.entries()).slice(0, 2);
		if (!sizes || entries.length < 2) return;
		const [first, second] = entries;
		const toLocal = (point: Point): Point => ({ x: point.x - sizes.center.x, y: point.y - sizes.center.y });
		const startMid = toLocal(midpoint(first[1], second[1]));
		gestureRef.current = {
			kind: 'pinch',
			ids: [first[0], second[0]],
			startMid,
			startDistance: distance(first[1], second[1]),
			start: transformRef.current,
			lastMid: startMid,
		};
		hadPinchRef.current = true;
		setDragging(false);
	}, [measure]);

	const startDrag = React.useCallback((pointerId: number, client: Point, timeStamp: number, pan: boolean): void => {
		gestureRef.current = {
			kind: 'drag',
			pointerId,
			startClient: client,
			start: transformRef.current,
			pan,
			moved: false,
			axis: null,
			samples: [{ t: timeStamp, x: client.x, y: client.y }],
		};
	}, []);

	const onPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>): void => {
		// A press on a control is a button press, not a gesture. Bail before capturing: capture would
		// retarget the pointerup to the stage and the button would never get its click (Back, Close
		// and the arrows all went dead once the picture was zoomed, back when this lived inline).
		const origin = event.target as Element | null;
		if (origin && typeof origin.closest === 'function' && origin.closest('button, a, [role="button"], input, textarea, select')) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		freeze();
		try {
			event.currentTarget.setPointerCapture(event.pointerId);
		} catch {
			// Not every browser lets every pointer be captured; the gesture still works without it.
		}
		const client = { x: event.clientX, y: event.clientY };
		pointersRef.current.set(event.pointerId, client);
		if (pointersRef.current.size === 1) {
			startDrag(event.pointerId, client, event.timeStamp, isZoomed(transformRef.current));
			return;
		}
		if (pointersRef.current.size === 2) startPinch();
	}, [freeze, startDrag, startPinch]);

	const onPointerMove = React.useCallback((event: React.PointerEvent<HTMLDivElement>): void => {
		if (!pointersRef.current.has(event.pointerId)) return;
		const client = { x: event.clientX, y: event.clientY };
		pointersRef.current.set(event.pointerId, client);
		const gesture = gestureRef.current;
		const sizes = measure();
		if (!sizes) return;

		if (gesture.kind === 'pinch') {
			const a = pointersRef.current.get(gesture.ids[0]);
			const b = pointersRef.current.get(gesture.ids[1]);
			if (!a || !b) return;
			const mid = midpoint(a, b);
			gesture.lastMid = { x: mid.x - sizes.center.x, y: mid.y - sizes.center.y };
			apply(pinchTransform({
				start: gesture.start,
				startMid: gesture.startMid,
				startDistance: gesture.startDistance,
				mid: gesture.lastMid,
				distance: distance(a, b),
				image: sizes.image,
				stage: sizes.stage,
			}));
			return;
		}

		if (gesture.kind !== 'drag' || gesture.pointerId !== event.pointerId) return;
		const delta = { x: client.x - gesture.startClient.x, y: client.y - gesture.startClient.y };
		if (!gesture.moved && Math.hypot(delta.x, delta.y) < TAP_SLOP_PX) return;
		if (!gesture.moved) {
			gesture.moved = true;
			setDragging(true);
		}
		gesture.samples.push({ t: event.timeStamp, x: client.x, y: client.y });
		if (gesture.samples.length > 12) gesture.samples.shift();

		if (gesture.pan) {
			apply(panTransform(gesture.start, delta, sizes.image, sizes.stage));
			return;
		}
		// Unzoomed: a swipe between pictures, but only sideways.
		if (!gesture.axis) gesture.axis = Math.abs(delta.x) >= Math.abs(delta.y) ? 'x' : 'y';
		if (gesture.axis !== 'x') return;
		const { hasNext, hasPrevious } = latestRef.current;
		// No picture that way: it still moves, but stiffly, so you can tell there's nothing there.
		const open = delta.x < 0 ? hasNext : hasPrevious;
		apply({ scale: 1, x: open ? delta.x : rubberBand(delta.x, 0, sizes.stage.width), y: 0 });
	}, [apply, measure]);

	const finish = React.useCallback((event: React.PointerEvent<HTMLDivElement>, cancelled: boolean): void => {
		if (!pointersRef.current.has(event.pointerId)) return;
		pointersRef.current.delete(event.pointerId);
		try {
			if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
		} catch {
			// Already released.
		}
		const gesture = gestureRef.current;
		const sizes = measure();

		// One finger lifted mid-pinch: the other carries on panning from where it is, no jump.
		if (gesture.kind === 'pinch' && pointersRef.current.size === 1) {
			const [remainingId, remaining] = Array.from(pointersRef.current.entries())[0];
			startDrag(remainingId, remaining, event.timeStamp, true);
			const next = gestureRef.current;
			if (next.kind === 'drag') next.moved = true;
			return;
		}
		// A third finger was down and one of the pinching two lifted: pinch with the two that are left.
		if (gesture.kind === 'pinch' && pointersRef.current.size >= 2 && gesture.ids.includes(event.pointerId)) {
			startPinch();
			return;
		}
		if (pointersRef.current.size > 0) return;

		const wasPinch = hadPinchRef.current;
		hadPinchRef.current = false;
		gestureRef.current = { kind: 'idle' };
		setDragging(false);
		if (!sizes) return;
		const current = transformRef.current;

		if (gesture.kind === 'pinch' || (wasPinch && gesture.kind === 'drag')) {
			// Settle around where the fingers last were, so a pinch past 4x springs back under them.
			const focal = gesture.kind === 'pinch' ? gesture.lastMid : { x: event.clientX - sizes.center.x, y: event.clientY - sizes.center.y };
			apply(settleTransform(current, sizes.image, sizes.stage, focal), { ms: SETTLE_MS, easing: SETTLE_EASING });
			return;
		}
		if (gesture.kind !== 'drag') return;

		if (!gesture.moved) {
			if (cancelled) return;
			// A tap. Two close together, quickly, is a double tap: zoom in on that spot, or back out.
			const tap = { t: event.timeStamp, x: event.clientX, y: event.clientY };
			const previous = lastTapRef.current;
			if (previous && tap.t - previous.t < DOUBLE_TAP_MS && Math.hypot(tap.x - previous.x, tap.y - previous.y) < DOUBLE_TAP_SLOP_PX) {
				lastTapRef.current = null;
				if (isZoomed(current)) {
					apply({ ...IDENTITY }, { ms: SETTLE_MS, easing: SETTLE_EASING });
				} else {
					const focal = { x: tap.x - sizes.center.x, y: tap.y - sizes.center.y };
					apply(clampOffsets(zoomAround(current, focal, DOUBLE_TAP_SCALE), sizes.image, sizes.stage), { ms: SETTLE_MS, easing: SETTLE_EASING });
				}
				return;
			}
			lastTapRef.current = tap;
			return;
		}

		gesture.samples.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
		const velocity = cancelled ? { x: 0, y: 0 } : velocityFrom(gesture.samples);

		if (gesture.pan) {
			const inside = clampOffsets(current, sizes.image, sizes.stage);
			// Pulled past an edge: spring back. Otherwise glide on in the direction of the flick.
			if (inside.x !== current.x || inside.y !== current.y) {
				apply(inside, { ms: SETTLE_MS, easing: SETTLE_EASING });
				return;
			}
			const target = flingTarget(current, velocity, sizes.image, sizes.stage);
			const travel = Math.hypot(target.x - current.x, target.y - current.y);
			if (travel > 1) apply(target, { ms: Math.min(650, 280 + travel * 0.6), easing: GLIDE_EASING });
			return;
		}

		// Unzoomed swipe.
		const { hasNext, hasPrevious, onNext, onPrevious } = latestRef.current;
		const decision = gesture.axis === 'x' && !cancelled
			? swipeDecision({ dx: event.clientX - gesture.startClient.x, vx: velocity.x, stageWidth: sizes.stage.width, hasNext, hasPrevious })
			: null;
		if (decision) {
			// The new picture replaces this <img> in the same commit, before anything is painted, so
			// this reset is never seen; it only matters if the viewer didn't actually move on.
			apply({ ...IDENTITY });
			if (decision === 'next') onNext();
			else onPrevious();
			return;
		}
		apply({ ...IDENTITY }, { ms: SETTLE_MS, easing: SETTLE_EASING });
	}, [apply, measure, startDrag, startPinch]);

	const onPointerUp = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => finish(event, false), [finish]);
	const onPointerCancel = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => finish(event, true), [finish]);

	// Mouse wheel, and a trackpad pinch (which browsers send as a wheel with ctrlKey): zoom around the pointer.
	const onWheel = React.useCallback((event: React.WheelEvent<HTMLDivElement>): void => {
		const sizes = measure();
		if (!sizes || gestureRef.current.kind !== 'idle') return;
		freeze();
		const current = transformRef.current;
		const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
		const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * factor));
		if (nextScale === current.scale) return;
		const focal = { x: event.clientX - sizes.center.x, y: event.clientY - sizes.center.y };
		apply(settleTransform(zoomAround(current, focal, nextScale), sizes.image, sizes.stage, focal));
	}, [apply, freeze, measure]);

	return { handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onWheel }, dragging };
}
