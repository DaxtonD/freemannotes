// The arithmetic behind zooming and panning a picture in the image viewer, kept apart from the
// pointer handling so it can be tested on its own (tests/image-zoom-math.test.js).
//
// The picture is drawn as `translate(x, y) scale(s)` around its own centre, and its centre sits in
// the middle of the stage. Every point here is measured from that middle, so a point p on the
// picture (in unscaled picture pixels from its centre) is on screen at (x, y) + s * p.
//
// Dependency-free on purpose.

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type ZoomTransform = { scale: number; x: number; y: number };

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
/** Where a double tap zooms to. */
export const DOUBLE_TAP_SCALE = 2.5;
/** Below this the picture is "not zoomed": it snaps back to exactly 1 and swipes change picture. */
export const ZOOMED_EPSILON = 0.02;

export const IDENTITY: ZoomTransform = { scale: 1, x: 0, y: 0 };

export function isZoomed(transform: ZoomTransform): boolean {
	return transform.scale > MIN_SCALE + ZOOMED_EPSILON;
}

export function distance(left: Point, right: Point): number {
	return Math.hypot(right.x - left.x, right.y - left.y);
}

export function midpoint(left: Point, right: Point): Point {
	return { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
}

/** How far the picture can move each way at this scale before an edge comes away from the stage's. */
export function panBounds(image: Size, stage: Size, scale: number): { maxX: number; maxY: number } {
	return {
		maxX: Math.max(0, (image.width * scale - stage.width) / 2),
		maxY: Math.max(0, (image.height * scale - stage.height) / 2),
	};
}

/**
 * Past an edge the picture still follows the finger, but less and less the further it goes, the
 * way a phone's own photo viewer stretches: you can feel the edge without hitting a wall. Within
 * [-limit, limit] the value comes back unchanged.
 */
export function rubberBand(value: number, limit: number, dimension: number): number {
	const size = Math.max(1, dimension);
	const stretch = (over: number): number => (1 - 1 / ((over * 0.55) / size + 1)) * size;
	if (value > limit) return limit + stretch(value - limit);
	if (value < -limit) return -limit - stretch(-limit - value);
	return value;
}

/** The same give at the ends of the zoom range: a pinch past 4x or under 1x goes a little further, then springs back. */
export function softScale(raw: number): number {
	if (raw > MAX_SCALE) return MAX_SCALE + (raw - MAX_SCALE) * 0.3;
	if (raw < MIN_SCALE) return Math.max(MIN_SCALE * 0.6, MIN_SCALE - (MIN_SCALE - raw) * 0.4);
	return raw;
}

/** Scale to `nextScale` keeping the bit of picture under `focal` exactly where it is. */
export function zoomAround(transform: ZoomTransform, focal: Point, nextScale: number): ZoomTransform {
	const ratio = nextScale / transform.scale;
	return {
		scale: nextScale,
		x: focal.x - (focal.x - transform.x) * ratio,
		y: focal.y - (focal.y - transform.y) * ratio,
	};
}

/**
 * Two fingers: the bit of picture that was under the point between them when they landed stays
 * under that point, wherever it goes and however far apart they get. That one rule is both
 * "zoom around my fingers" and "pan with two fingers". Softened at the ends of the zoom range and
 * past the edges, because the fingers are still down.
 */
export function pinchTransform(args: {
	start: ZoomTransform;
	startMid: Point;
	startDistance: number;
	mid: Point;
	distance: number;
	image: Size;
	stage: Size;
}): ZoomTransform {
	const { start, startMid, startDistance, mid, image, stage } = args;
	const scale = softScale(start.scale * (args.distance / Math.max(1, startDistance)));
	const anchor = { x: (startMid.x - start.x) / start.scale, y: (startMid.y - start.y) / start.scale };
	const bounds = panBounds(image, stage, scale);
	return {
		scale,
		x: rubberBand(mid.x - scale * anchor.x, bounds.maxX, stage.width),
		y: rubberBand(mid.y - scale * anchor.y, bounds.maxY, stage.height),
	};
}

/** One finger on a zoomed picture: it moves with the finger, stretching past the edges. */
export function panTransform(start: ZoomTransform, delta: Point, image: Size, stage: Size): ZoomTransform {
	const bounds = panBounds(image, stage, start.scale);
	return {
		scale: start.scale,
		x: rubberBand(start.x + delta.x, bounds.maxX, stage.width),
		y: rubberBand(start.y + delta.y, bounds.maxY, stage.height),
	};
}

/** Inside the edges, no stretch. */
export function clampOffsets(transform: ZoomTransform, image: Size, stage: Size): ZoomTransform {
	const bounds = panBounds(image, stage, transform.scale);
	// `|| 0` turns Math's -0 into 0, so "back in the middle" compares equal to the middle.
	const clamp = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value)) || 0;
	return {
		scale: transform.scale,
		x: clamp(transform.x, bounds.maxX),
		y: clamp(transform.y, bounds.maxY),
	};
}

/**
 * Where the picture comes to rest when the fingers lift: back inside the zoom range (around the
 * point the fingers were over, so a pinch past 4x settles under them rather than drifting), back
 * inside the edges, and exactly unzoomed if it's within a hair of it.
 */
export function settleTransform(transform: ZoomTransform, image: Size, stage: Size, focal: Point = { x: 0, y: 0 }): ZoomTransform {
	const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, transform.scale));
	if (scale <= MIN_SCALE + ZOOMED_EPSILON) return { ...IDENTITY };
	const scaled = scale === transform.scale ? transform : zoomAround(transform, focal, scale);
	return clampOffsets(scaled, image, stage);
}

/**
 * A flick on a zoomed picture keeps it gliding: a fling of v px/ms travels about v * glideMs
 * further, then stops at the edge rather than past it. glideMs ~ 300 is roughly where Android's
 * own scroll fling comes to rest.
 */
export function flingTarget(transform: ZoomTransform, velocity: Point, image: Size, stage: Size, glideMs = 300): ZoomTransform {
	return clampOffsets({
		scale: transform.scale,
		x: transform.x + velocity.x * glideMs,
		y: transform.y + velocity.y * glideMs,
	}, image, stage);
}

/**
 * An unzoomed swipe: on to the next or previous picture once it has gone a good way across, or
 * been flicked. The picture follows the finger the whole time, so this is only about the release.
 */
export function swipeDecision(args: { dx: number; vx: number; stageWidth: number; hasNext: boolean; hasPrevious: boolean }): 'next' | 'previous' | null {
	const { dx, vx, stageWidth, hasNext, hasPrevious } = args;
	const farEnough = Math.abs(dx) > stageWidth * 0.22;
	const flicked = Math.abs(vx) > 0.45 && Math.abs(dx) > 24 && Math.sign(vx) === Math.sign(dx);
	if (!farEnough && !flicked) return null;
	if (dx < 0 && hasNext) return 'next';
	if (dx > 0 && hasPrevious) return 'previous';
	return null;
}

/** Finger velocity in px/ms from recent samples, ignoring anything older than `windowMs` before the last one. */
export function velocityFrom(samples: ReadonlyArray<{ t: number; x: number; y: number }>, windowMs = 100): Point {
	if (samples.length < 2) return { x: 0, y: 0 };
	const last = samples[samples.length - 1];
	let first = samples[samples.length - 2];
	for (let index = samples.length - 2; index >= 0; index -= 1) {
		if (last.t - samples[index].t > windowMs) break;
		first = samples[index];
	}
	const dt = last.t - first.t;
	if (dt <= 0) return { x: 0, y: 0 };
	return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
}
