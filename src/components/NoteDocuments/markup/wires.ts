import { fromBoxFrame, roundUnit } from './markupGeometry';
import { symbolById } from './markupSymbols';
import { symbolTerminalPoints } from './symbolLabels';
import { isRailsMarkup, type InkMarkup, type Markup, type SymbolMarkup, type WireAnchor, type WireEndMark, type WireInfo } from './markupTypes';
import { nearestOnRails, railPoint } from './railsShape';

// Wires (drawings release 4): lines that hold onto symbols. A wire is a straight-ink polyline, so
// an app from before wires still draws it, plus a `wire` field saying what each end is attached
// to. The points are always the truth for drawing it; the anchors are what keeps it attached:
// move, turn or resize a symbol and every wire on it is routed again from its anchors
// (followWires, run by the markup store in the same change, so it's one Undo step and reaches
// collaborators as one update).
//
// The anchors name things by id and are kept when the thing goes away. That end is then "loose"
// (a hollow ring) at its last spot, and Undo of the delete puts the symbol back and the wire is
// attached again with nobody touching it.

export type Point = { x: number; y: number };

/** A junction dot's (or a loose end's ring's) radius for a wire this wide: visible on a hairline, not a blob on a thick one. */
export function wireDotRadius(width: number): number {
	return Math.max(width * 1.75, 2.5);
}

/** How far a wire's middle has to be from its own ends to tee onto (a tee on an end is just that end). */
const TEE_CLEAR_OF_ENDS = 1;

function isAnchor(value: unknown): value is WireAnchor {
	if (!value || typeof value !== 'object') return false;
	const anchor = value as { id?: unknown; terminal?: unknown; along?: unknown };
	if (typeof anchor.id !== 'string' || !anchor.id) return false;
	if (typeof anchor.terminal === 'number') return Number.isInteger(anchor.terminal) && anchor.terminal >= 0;
	const side = (value as { side?: unknown }).side;
	if (side !== undefined && side !== 'left' && side !== 'right') return false;
	return typeof anchor.along === 'number' && Number.isFinite(anchor.along) && anchor.along >= 0 && anchor.along <= 1;
}

/** A markup's wire details, cleaned up; null when it isn't a wire (or its details are mangled). */
export function wireInfo(markup: Markup): WireInfo | null {
	if (markup.kind !== 'ink' || markup.straight !== true || markup.points.length < 4) return null;
	const raw = markup.wire as Partial<WireInfo> | undefined;
	if (!raw || typeof raw !== 'object') return null;
	const route = raw.route === 'v' || raw.route === 'straight' ? raw.route : 'h';
	const info: WireInfo = { route };
	if (isAnchor(raw.from)) info.from = raw.from;
	if (isAnchor(raw.to)) info.to = raw.to;
	if (raw.fromEnd === 'tee' || raw.fromEnd === 'loose') info.fromEnd = raw.fromEnd;
	if (raw.toEnd === 'tee' || raw.toEnd === 'loose') info.toEnd = raw.toEnd;
	if (raw.jog === true && route !== 'straight') info.jog = true;
	if (typeof raw.number === 'string' && raw.number.trim()) info.number = raw.number.trim().slice(0, MAX_WIRE_NUMBER);
	return info;
}

/** Long enough for "1001A"; short enough to sit on a rung. */
export const MAX_WIRE_NUMBER = 12;

export type WireMarkup = InkMarkup & { straight: true; wire: WireInfo };

export function isWire(markup: Markup): markup is WireMarkup {
	return wireInfo(markup) !== null;
}

/**
 * Where wires attach on a symbol. Schematic symbols say exactly where (markupSymbols' `terminals`);
 * anything else (a flowchart box, a j-box, a receptacle) gets the middle of each side, so one-lines
 * and flowcharts wire up too. Turned and sized with the symbol.
 */
export function symbolTerminals(markup: SymbolMarkup): Point[] {
	const definition = symbolById(markup.symbol);
	if (!definition) return [];
	if (definition.terminals) return symbolTerminalPoints(markup);
	const { x, y, w, h } = markup;
	return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]].map(([px, py]) => fromBoxFrame(markup, px, py));
}

const samePoint = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

/** Where a stepped wire's middle run is: its x when it leaves sideways, its y when it leaves up or down. Null without a step. */
export function wireJogAt(points: readonly number[], route: WireInfo['route']): number | null {
	if (points.length !== 8 || route === 'straight') return null;
	return route === 'h' ? points[2] : points[3];
}

/**
 * A wire's points from one end to the other. Square: along `route` first, one bend, then the
 * other way (no bend when the ends already line up). Straight: end to end. With `jogAt`, square
 * with a step: along `route` to there, across, then along `route` again.
 */
export function wireRoutePoints(start: Point, end: Point, route: WireInfo['route'], jogAt: number | null = null): number[] {
	const s = { x: roundUnit(start.x), y: roundUnit(start.y) };
	const e = { x: roundUnit(end.x), y: roundUnit(end.y) };
	if (jogAt !== null && route !== 'straight') {
		const at = roundUnit(jogAt);
		const stepped = route === 'h' ? [s, { x: at, y: s.y }, { x: at, y: e.y }, e] : [s, { x: s.x, y: at }, { x: e.x, y: at }, e];
		return stepped.filter((point, index) => index === 0 || !samePoint(point, stepped[index - 1])).flatMap((point) => [point.x, point.y]);
	}
	const corner = route === 'straight' ? null : route === 'h' ? { x: e.x, y: s.y } : { x: s.x, y: e.y };
	const points = corner && !samePoint(corner, s) && !samePoint(corner, e) ? [s, corner, e] : [s, e];
	return points.flatMap((point) => [point.x, point.y]);
}

function segmentLengths(points: readonly number[]): { lengths: number[]; total: number } {
	const lengths: number[] = [];
	let total = 0;
	for (let index = 0; index + 3 < points.length; index += 2) {
		const length = Math.hypot(points[index + 2] - points[index], points[index + 3] - points[index + 1]);
		lengths.push(length);
		total += length;
	}
	return { lengths, total };
}

/** The point a fraction (0 to 1) of the way along a polyline. */
export function pointAlong(points: readonly number[], along: number): Point {
	const { lengths, total } = segmentLengths(points);
	if (total <= 0) return { x: points[0], y: points[1] };
	let remaining = Math.min(1, Math.max(0, along)) * total;
	for (let segment = 0; segment < lengths.length; segment += 1) {
		const length = lengths[segment];
		if (remaining <= length || segment === lengths.length - 1) {
			const t = length > 0 ? Math.min(1, remaining / length) : 0;
			const index = segment * 2;
			return { x: points[index] + (points[index + 2] - points[index]) * t, y: points[index + 1] + (points[index + 3] - points[index + 1]) * t };
		}
		remaining -= length;
	}
	return { x: points[points.length - 2], y: points[points.length - 1] };
}

/** The nearest point on a polyline to (x, y): where it is, how far, and how far along (0 to 1). */
export function nearestAlong(points: readonly number[], x: number, y: number): Point & { along: number; distance: number; fromStart: number; toEnd: number } {
	const { lengths, total } = segmentLengths(points);
	let best = { x: points[0], y: points[1], distance: Math.hypot(x - points[0], y - points[1]), walked: 0 };
	let walked = 0;
	for (let segment = 0; segment < lengths.length; segment += 1) {
		const index = segment * 2;
		const ax = points[index];
		const ay = points[index + 1];
		const dx = points[index + 2] - ax;
		const dy = points[index + 3] - ay;
		const length = lengths[segment];
		const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (length * length))) : 0;
		const px = ax + dx * t;
		const py = ay + dy * t;
		const distance = Math.hypot(x - px, y - py);
		if (distance < best.distance) best = { x: px, y: py, distance, walked: walked + length * t };
		walked += length;
	}
	return {
		x: best.x,
		y: best.y,
		distance: best.distance,
		along: total > 0 ? best.walked / total : 0,
		fromStart: best.walked,
		toEnd: total - best.walked,
	};
}

/** Where an anchor is on the page now. Null when what it names is gone (or isn't on this page): a loose end. */
export function anchorPoint(anchor: WireAnchor, page: number, lookup: (id: string) => Markup | undefined, selfId?: string): Point | null {
	if (anchor.id === selfId) return null;
	const target = lookup(anchor.id);
	if (!target || target.page !== page) return null;
	if ('terminal' in anchor) {
		if (target.kind !== 'symbol') return null;
		return symbolTerminals(target)[anchor.terminal] ?? null;
	}
	if (isRailsMarkup(target)) return railPoint(target, anchor.side ?? 'left', anchor.along);
	if (!isWire(target)) return null;
	return pointAlong(target.points, anchor.along);
}

export type WireSnap = Point & { anchor?: WireAnchor; kind: 'terminal' | 'tee' | 'free' };

/**
 * What a wire end at (x, y) attaches to: the nearest terminal within `reach`, else the middle of a
 * wire within reach (a tee; near that wire's own ends doesn't count), else nothing, where it is.
 * `excludeId` is the wire whose end is being dragged, so it can't tee onto itself.
 */
export function snapWireEnd(items: readonly Markup[], page: number, x: number, y: number, reach: number, excludeId?: string): WireSnap {
	let best: WireSnap | null = null;
	let bestDistance = Infinity;
	for (const item of items) {
		if (item.page !== page || item.kind !== 'symbol') continue;
		const points = symbolTerminals(item);
		for (let index = 0; index < points.length; index += 1) {
			const distance = Math.hypot(points[index].x - x, points[index].y - y);
			if (distance <= reach && distance < bestDistance) {
				bestDistance = distance;
				best = { x: points[index].x, y: points[index].y, kind: 'terminal', anchor: { id: item.id, terminal: index } };
			}
		}
	}
	if (best) return best;
	for (const item of items) {
		// A rail: anywhere down either one (a rung ending on a rail is the whole point of rails).
		if (item.page === page && isRailsMarkup(item)) {
			const near = nearestOnRails(item, x, y);
			if (near.distance <= reach && near.distance < bestDistance) {
				bestDistance = near.distance;
				const along = Math.round(near.along * 10000) / 10000;
				best = { ...railPoint(item, near.side, along), kind: 'tee', anchor: { id: item.id, along, side: near.side } };
			}
			continue;
		}
		if (item.page !== page || item.id === excludeId || !isWire(item)) continue;
		const near = nearestAlong(item.points, x, y);
		if (near.distance > reach || Math.min(near.fromStart, near.toEnd) <= Math.max(reach, TEE_CLEAR_OF_ENDS)) continue;
		if (near.distance < bestDistance) {
			bestDistance = near.distance;
			// The point from the stored (rounded) fraction, so routing it again later lands on the same spot.
			const along = Math.round(near.along * 10000) / 10000;
			best = { ...pointAlong(item.points, along), kind: 'tee', anchor: { id: item.id, along } };
		}
	}
	return best ?? { x, y, kind: 'free' };
}

function endMark(anchor: WireAnchor | undefined, point: Point | null): WireEndMark | undefined {
	if (!anchor) return undefined;
	if (!point) return 'loose';
	return 'along' in anchor ? 'tee' : undefined;
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.005);
}

/**
 * A tee keeps its place when the wire it's on is routed again: the same spot if that wire still
 * runs through it, else the nearest point on it. A fraction of the way along would slide the dot
 * down the rung every time the wire it's on got longer.
 */
function keepTeeInPlace(anchor: WireAnchor | undefined, wire: WireMarkup, at: Point, lookup: (id: string) => Markup | undefined): WireAnchor | undefined {
	if (!anchor || 'terminal' in anchor || anchor.id === wire.id) return anchor;
	const host = lookup(anchor.id);
	if (!host || host.page !== wire.page || !isWire(host)) return anchor;
	const now = pointAlong(host.points, anchor.along);
	if (Math.hypot(now.x - at.x, now.y - at.y) < 0.05) return anchor;
	// Finer than a new tee's fraction: on a long wire, a ten-thousandth is a visible kink.
	return { id: anchor.id, along: Math.round(nearestAlong(host.points, at.x, at.y).along * 1e7) / 1e7 };
}

/** A wire routed again from its anchors (a loose or free end stays where it is). The same object when nothing changed. */
export function rerouteWire<T extends WireMarkup>(wire: T, lookup: (id: string) => Markup | undefined): T {
	const info = wireInfo(wire);
	if (!info) return wire;
	const n = wire.points.length;
	const from = keepTeeInPlace(info.from, wire, { x: wire.points[0], y: wire.points[1] }, lookup);
	const to = keepTeeInPlace(info.to, wire, { x: wire.points[n - 2], y: wire.points[n - 1] }, lookup);
	const fromPoint = from ? anchorPoint(from, wire.page, lookup, wire.id) : null;
	const toPoint = to ? anchorPoint(to, wire.page, lookup, wire.id) : null;
	const start = fromPoint ?? { x: wire.points[0], y: wire.points[1] };
	const end = toPoint ?? { x: wire.points[n - 2], y: wire.points[n - 1] };
	const points = wireRoutePoints(start, end, info.route, info.jog ? wireJogAt(wire.points, info.route) : null);
	const fromEnd = endMark(from, fromPoint);
	const toEnd = endMark(to, toPoint);
	const sameAnchors = from === info.from && to === info.to;
	if (sameAnchors && sameNumbers(points, wire.points) && fromEnd === info.fromEnd && toEnd === info.toEnd) return wire;
	const nextInfo: WireInfo = { route: info.route };
	if (from) nextInfo.from = from;
	if (to) nextInfo.to = to;
	if (fromEnd) nextInfo.fromEnd = fromEnd;
	if (toEnd) nextInfo.toEnd = toEnd;
	if (info.jog && points.length === 8) nextInfo.jog = true;
	if (info.number) nextInfo.number = info.number;
	return { ...wire, points, wire: nextInfo };
}

/**
 * The wires to save alongside a change: every wire attached (directly, or through a chain of tees)
 * to something in `changedIds`, routed again. The changed markups themselves must already be in
 * `items` as they're being saved, and deleted ones absent. A changed wire is routed again too, so
 * its ends stay on what they're attached to. Each wire is visited a few times at most, so wires
 * that tee onto each other can't loop.
 */
export function followWires(changedIds: Iterable<string>, items: Iterable<Markup>, now: number): Markup[] {
	const byId = new Map<string, Markup>();
	const dependents = new Map<string, string[]>();
	for (const item of items) {
		byId.set(item.id, item);
		const info = wireInfo(item);
		if (!info) continue;
		for (const anchor of [info.from, info.to]) {
			if (!anchor) continue;
			const list = dependents.get(anchor.id);
			if (list) list.push(item.id);
			else dependents.set(anchor.id, [item.id]);
		}
	}
	const lookup = (id: string): Markup | undefined => byId.get(id);
	const seeds = new Set(changedIds);
	const queue = Array.from(seeds);
	const visits = new Map<string, number>();
	const changed = new Map<string, Markup>();
	while (queue.length > 0) {
		const id = queue.shift() as string;
		// A changed wire straightens itself out the first time round; after that it's here because
		// it was just routed, and only what hangs off it needs another look.
		const own = seeds.has(id) && !visits.has(id) ? [id] : [];
		for (const wireId of [...own, ...(dependents.get(id) ?? [])]) {
			const count = visits.get(wireId) ?? 0;
			if (count >= 3) continue;
			visits.set(wireId, count + 1);
			const wire = byId.get(wireId);
			if (!wire || !isWire(wire)) continue;
			const next = rerouteWire(wire, lookup);
			if (next === wire) continue;
			const updated = { ...next, updatedAt: now };
			byId.set(wireId, updated);
			changed.set(wireId, updated);
			queue.push(wireId);
		}
	}
	return Array.from(changed.values());
}

/**
 * Pasted or duplicated markup keeps its wires attached among the copies: an anchor on something
 * copied along with it points at the copy, and one on something left behind is dropped (that end
 * stays put, free). Without this a pasted wire would leap back to the originals. Wire numbers
 * aren't copied: the copies are new wires, and the numbering pass gives them their own.
 */
export function remapWireAnchors(markups: readonly Markup[], newIdFor: ReadonlyMap<string, string>): Markup[] {
	return markups.map((markup) => {
		const info = wireInfo(markup);
		if (!info || markup.kind !== 'ink') return markup;
		const remap = (anchor: WireAnchor | undefined): WireAnchor | undefined => {
			if (!anchor) return undefined;
			const id = newIdFor.get(anchor.id);
			if (!id) return undefined;
			if ('terminal' in anchor) return { id, terminal: anchor.terminal };
			return anchor.side ? { id, along: anchor.along, side: anchor.side } : { id, along: anchor.along };
		};
		const next: WireInfo = { route: info.route };
		if (info.jog) next.jog = true;
		const from = remap(info.from);
		const to = remap(info.to);
		if (from) next.from = from;
		if (to) next.to = to;
		if (from && info.fromEnd) next.fromEnd = info.fromEnd;
		if (to && info.toEnd) next.toEnd = info.toEnd;
		return { ...markup, wire: next };
	});
}

/**
 * A selected wire with one end dragged to (x, y): attached to whatever terminal or wire is in
 * reach there (never itself), or free where it's let go. The other end stays as it was.
 */
export function dragWireEnd<T extends WireMarkup>(wire: T, which: 'start' | 'end', x: number, y: number, items: readonly Markup[], reach: number): T {
	const info = wireInfo(wire);
	if (!info) return wire;
	const snap = snapWireEnd(items, wire.page, x, y, reach, wire.id);
	const n = wire.points.length;
	const start = which === 'start' ? snap : { x: wire.points[0], y: wire.points[1] };
	const end = which === 'end' ? snap : { x: wire.points[n - 2], y: wire.points[n - 1] };
	const next: WireInfo = { route: info.route };
	const from = which === 'start' ? snap.anchor : info.from;
	const to = which === 'end' ? snap.anchor : info.to;
	if (from) next.from = from;
	if (to) next.to = to;
	const fromEnd = which === 'start' ? (snap.kind === 'tee' ? 'tee' : undefined) : info.fromEnd;
	const toEnd = which === 'end' ? (snap.kind === 'tee' ? 'tee' : undefined) : info.toEnd;
	if (fromEnd) next.fromEnd = fromEnd;
	if (toEnd) next.toEnd = toEnd;
	// Kept for now; the store's numbering pass changes it if the end moved it to another net.
	if (info.number) next.number = info.number;
	return { ...wire, points: wireRoutePoints(start, end, info.route), wire: next };
}

/**
 * How heavy a new wire is: the line weight of the symbol it starts on (or ends on), at that
 * symbol's size, so a schematic reads as one drawing instead of thin symbols joined by fat pen
 * lines. Null when neither end is on a symbol: then it's the pen's width.
 */
export function wireWidthFor(ends: readonly WireSnap[], items: readonly Markup[]): number | null {
	for (const end of ends) {
		if (!end.anchor) continue;
		const id = end.anchor.id;
		const target = items.find((item) => item.id === id);
		if (!target) continue;
		// Teed onto a wire or a rail: the same weight as what it joins.
		if ('along' in end.anchor) {
			if (isWire(target) || isRailsMarkup(target)) return target.width;
			continue;
		}
		if (target.kind !== 'symbol') continue;
		const definition = symbolById(target.symbol);
		if (definition && definition.w > 0) return roundUnit(Math.max(0.5, definition.stroke * (target.w / definition.w)));
	}
	return null;
}

/** The wire's route for a drag that has gone `dx`, `dy` from its start: square runs go the way you went first. */
export function routeForDrag(straight: boolean, dx: number, dy: number): WireInfo['route'] {
	if (straight) return 'straight';
	return Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
}
