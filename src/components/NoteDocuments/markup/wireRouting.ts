import { markupBounds, type MarkupBounds } from './markupGeometry';
import { isRailsMarkup, markupRotation, type Markup, type SymbolMarkup, type WireInfo } from './markupTypes';
import { wireNets } from './wireNumbers';
import { followWires, isWire, symbolTerminals, wireInfo, wireJogAt, wireRoutePoints, type Point, type WireMarkup } from './wires';

// Keeping wires off each other (his report, 2026-12-18: "moving an element makes it possible for
// the wires to then be drawn over each other"). Following a symbol only knows about the wire's own
// two ends, so two wires could end up in the same line and read as one connection, which on a
// schematic is a lie. After a change, every square wire it touched is checked: one lying along a
// wire of ANOTHER net (or along a rail it isn't on), or running back through the symbol it's
// attached to, is sent round, the other way or with a step in it. Wires of the same net may share a
// line: they are the same conductor. Wires that cross are left alone, which is how crossings read,
// unless they'd cross exactly AT another circuit's connection (a tee's dot, the end of a rail, a
// symbol's terminal): that reads as joined to it, so it counts as lying on it.
//
// Only wires the change touched move; nothing else on the page shifts under you. A wire goes back
// to its plain one-bend route as soon as that's clear again.

type Segment = { x1: number; y1: number; x2: number; y2: number; width: number };

type Obstacles = {
	/** Runs of other nets' wires, and of rails this net isn't on. */
	lines: Segment[];
	/** Where other nets connect: the ends of their wires and rails, and symbols' terminals. */
	joints: Point[];
	/** The symbols this wire is attached to: running back through them is as bad as an overlap. */
	own: MarkupBounds[];
	/** The rest of the page's symbols: worth going round when there's a choice, never a reason to move. */
	others: MarkupBounds[];
};

/** Overlapping less than this (page units) is a corner touching, not a wire on top of a wire. */
const TOUCH_UNITS = 1.5;
/** Runs through your own symbol shorter than this are the lead into it. */
const LEAD_UNITS = 4;

/** How far apart side-by-side runs are kept: room for both lines and the gap between them. */
const spacingFor = (width: number): number => Math.max(8, width * 5);

function segmentsOf(points: readonly number[], width: number): Segment[] {
	const segments: Segment[] = [];
	for (let index = 0; index + 3 < points.length; index += 2) {
		segments.push({ x1: points[index], y1: points[index + 1], x2: points[index + 2], y2: points[index + 3], width });
	}
	return segments;
}

const isLevel = (segment: Segment): boolean => Math.abs(segment.y1 - segment.y2) < 0.05;
const isUpright = (segment: Segment): boolean => Math.abs(segment.x1 - segment.x2) < 0.05;

const overlap = (a1: number, a2: number, b1: number, b2: number): number => (
	Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2))
);

/** How much of two runs lies side by side, no further apart than `within`. 0 for runs that cross. */
function alongside(a: Segment, b: Segment, within: number): number {
	if (isLevel(a) && isLevel(b) && Math.abs(a.y1 - b.y1) <= within) return Math.max(0, overlap(a.x1, a.x2, b.x1, b.x2));
	if (isUpright(a) && isUpright(b) && Math.abs(a.x1 - b.x1) <= within) return Math.max(0, overlap(a.y1, a.y2, b.y1, b.y2));
	return 0;
}

/** Does a square run go through (or stop at) a point? */
function passesThrough(run: Segment, point: Point): boolean {
	const near = run.width / 2 + 1;
	return point.x >= Math.min(run.x1, run.x2) - near && point.x <= Math.max(run.x1, run.x2) + near
		&& point.y >= Math.min(run.y1, run.y2) - near && point.y <= Math.max(run.y1, run.y2) + near;
}

/** How much of a square run is inside a box (its own edge doesn't count: that's where terminals are). */
function inside(segment: Segment, box: MarkupBounds): number {
	const inset = Math.min(2, box.w / 4, box.h / 4);
	const left = box.x + inset;
	const right = box.x + box.w - inset;
	const top = box.y + inset;
	const bottom = box.y + box.h - inset;
	if (isLevel(segment)) return segment.y1 > top && segment.y1 < bottom ? Math.max(0, overlap(segment.x1, segment.x2, left, right)) : 0;
	return segment.x1 > left && segment.x1 < right ? Math.max(0, overlap(segment.y1, segment.y2, top, bottom)) : 0;
}

/** A route's faults: length lying on other wires, and length running through its own symbols. */
function faults(points: readonly number[], width: number, obstacles: Obstacles): { onWires: number; throughOwn: number } {
	let onWires = 0;
	let throughOwn = 0;
	for (const run of segmentsOf(points, width)) {
		for (const line of obstacles.lines) {
			const shared = alongside(run, line, (run.width + line.width) / 2 + 1);
			if (shared > TOUCH_UNITS) onWires += shared;
		}
		for (const joint of obstacles.joints) if (passesThrough(run, joint)) onWires += TOUCH_UNITS * 2;
		for (const box of obstacles.own) throughOwn += inside(run, box);
	}
	return { onWires, throughOwn: throughOwn > LEAD_UNITS ? throughOwn : 0 };
}

const isClear = (points: readonly number[], width: number, obstacles: Obstacles): boolean => {
	const { onWires, throughOwn } = faults(points, width, obstacles);
	return onWires === 0 && throughOwn === 0;
};

/** Lower is better: an overlap is worse than anything, then going through symbols, then crowding, bends and length. */
function cost(points: readonly number[], width: number, obstacles: Obstacles): number {
	const { onWires, throughOwn } = faults(points, width, obstacles);
	const spacing = spacingFor(width);
	let total = onWires * 1000 + throughOwn * 200 + points.length * 6;
	for (const run of segmentsOf(points, width)) {
		total += (Math.abs(run.x2 - run.x1) + Math.abs(run.y2 - run.y1)) * 0.5;
		for (const line of obstacles.lines) total += alongside(run, line, spacing - 0.5) * 2;
		for (const box of obstacles.others) total += inside(run, box) * 40;
		// Off the top or left of the page is no way round.
		if (Math.min(run.x1, run.x2) < 4 || Math.min(run.y1, run.y2) < 4) total += 5000;
	}
	return total;
}

/** Places a step could go, between the ends, outside them, and clear of the symbols at each end. */
function stepPositions(from: number, to: number, spacing: number, edges: readonly number[]): number[] {
	const low = Math.min(from, to);
	const high = Math.max(from, to);
	const positions = [(low + high) / 2];
	const inner = Math.min(10, Math.floor((high - low) / spacing));
	for (let step = 1; step < inner; step += 1) positions.push(low + ((high - low) * step) / inner);
	for (let step = 1; step <= 6; step += 1) positions.push(low - spacing * step, high + spacing * step);
	for (const edge of edges) positions.push(edge - spacing, edge + spacing, edge - spacing * 2, edge + spacing * 2);
	return positions;
}

type Route = { points: number[]; route: WireInfo['route']; jog: boolean };

function bestRoute(wire: WireMarkup, info: WireInfo, obstacles: Obstacles): Route {
	const n = wire.points.length;
	const start: Point = { x: wire.points[0], y: wire.points[1] };
	const end: Point = { x: wire.points[n - 2], y: wire.points[n - 1] };
	const spacing = spacingFor(wire.width);
	const candidates: Route[] = [];
	const add = (route: 'h' | 'v', jogAt: number | null): void => {
		const points = wireRoutePoints(start, end, route, jogAt);
		candidates.push({ points, route, jog: points.length === 8 });
	};
	const first = info.route === 'v' ? 'v' : 'h';
	add(first, null);
	add(first === 'h' ? 'v' : 'h', null);
	for (const x of stepPositions(start.x, end.x, spacing, obstacles.own.flatMap((box) => [box.x, box.x + box.w]))) add('h', x);
	for (const y of stepPositions(start.y, end.y, spacing, obstacles.own.flatMap((box) => [box.y, box.y + box.h]))) add('v', y);
	let best = candidates[0];
	let bestCost = Infinity;
	for (const candidate of candidates) {
		const isCurrent = candidate.points.length === n && candidate.points.every((value, index) => Math.abs(value - wire.points[index]) < 0.05);
		// Two routes about as good as each other: keep the one it has, so it doesn't flip back and forth.
		const price = cost(candidate.points, wire.width, obstacles) - (isCurrent ? 10 : 0);
		if (price < bestCost) {
			best = candidate;
			bestCost = price;
		}
	}
	return best;
}

/** A symbol squarely on the page (its box is its outline). At other angles the box says nothing about where its leads go. */
const isSquare = (symbol: SymbolMarkup): boolean => markupRotation(symbol) % 90 === 0;

function obstaclesFor(wire: WireMarkup, info: WireInfo, onPage: readonly Markup[], netOf: ReadonlyMap<string, number>, railsOfNet: ReadonlyMap<number, ReadonlySet<string>>): Obstacles {
	const net = netOf.get(wire.id);
	const attached = new Set([info.from?.id, info.to?.id].filter((id): id is string => Boolean(id)));
	const obstacles: Obstacles = { lines: [], joints: [], own: [], others: [] };
	const last = wire.points.length;
	const ends: Point[] = [{ x: wire.points[0], y: wire.points[1] }, { x: wire.points[last - 2], y: wire.points[last - 1] }];
	/** Where this wire itself connects is where it's meant to be. */
	const addJoint = (x: number, y: number): void => {
		if (!ends.some((end) => Math.hypot(end.x - x, end.y - y) < wire.width / 2 + 1.5)) obstacles.joints.push({ x, y });
	};
	/** Terminals wired to this same net: going through one of those is fine too. */
	const sameNetTerminals = new Set<string>();
	for (const item of onPage) {
		if (!isWire(item) || net === undefined || netOf.get(item.id) !== net) continue;
		const details = wireInfo(item);
		for (const anchor of [details?.from, details?.to]) if (anchor && 'terminal' in anchor) sameNetTerminals.add(`${anchor.id}:${anchor.terminal}`);
	}
	for (const item of onPage) {
		if (item.id === wire.id) continue;
		if (isWire(item)) {
			if (netOf.get(item.id) === net) continue;
			obstacles.lines.push(...segmentsOf(item.points, item.width));
			const n = item.points.length;
			addJoint(item.points[0], item.points[1]);
			addJoint(item.points[n - 2], item.points[n - 1]);
		} else if (isRailsMarkup(item)) {
			const joined = net === undefined ? undefined : railsOfNet.get(net);
			for (const side of ['left', 'right'] as const) {
				if (joined?.has(`${item.id}:${side}`)) continue;
				const x = side === 'left' ? item.x : item.x + item.w;
				obstacles.lines.push({ x1: x, y1: item.y, x2: x, y2: item.y + item.h, width: item.width });
				addJoint(x, item.y);
				addJoint(x, item.y + item.h);
			}
		} else if (item.kind === 'symbol' && isSquare(item)) {
			symbolTerminals(item).forEach((terminal, index) => {
				if (!sameNetTerminals.has(`${item.id}:${index}`)) addJoint(terminal.x, terminal.y);
			});
			(attached.has(item.id) ? obstacles.own : obstacles.others).push(markupBounds(item));
		}
	}
	return obstacles;
}

/**
 * A run along the rail a wire is already on says nothing (it's the same conductor) and puts the
 * dot in the wrong place: move a rung's symbol down and the wire went across, then up its own rail
 * to the old tee. The tee slides to where the run meets the rail instead, so the rung stays level.
 */
function meetRails(route: Route, info: WireInfo, byId: ReadonlyMap<string, Markup>): { route: Route; info: WireInfo } {
	let points = route.points;
	const details = { ...info };
	for (const end of ['from', 'to'] as const) {
		const anchor = details[end];
		if (!anchor || !('along' in anchor) || points.length < 6) continue;
		const rails = byId.get(anchor.id);
		if (!rails || !isRailsMarkup(rails) || rails.h <= 0) continue;
		const n = points.length;
		const [x, , cornerX, cornerY] = end === 'from' ? points : [points[n - 2], points[n - 1], points[n - 4], points[n - 3]];
		// Only an upright last run, and only to somewhere that's still on the rail.
		if (Math.abs(x - cornerX) > 0.05 || cornerY < rails.y || cornerY > rails.y + rails.h) continue;
		points = end === 'from' ? points.slice(2) : points.slice(0, n - 2);
		details[end] = { ...anchor, along: Math.round(((cornerY - rails.y) / rails.h) * 1e7) / 1e7 };
	}
	return points === route.points ? { route, info } : { route: { ...route, points, jog: points.length === 8 }, info: details };
}

function withRoute(wire: WireMarkup, info: WireInfo, next: Route, now: number): WireMarkup {
	const details: WireInfo = { ...info, route: next.route };
	if (next.jog) details.jog = true;
	else delete details.jog;
	return { ...wire, points: next.points, wire: details, updatedAt: now };
}

const samePoints = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.005);

/**
 * The wires to save alongside a change: followWires (every wire attached to something in
 * `changedIds`, routed to where it now is), then any of those that came out lying on another wire
 * sent round. What the markup store saves and what a drag shows, so a wire doesn't jump on the drop.
 */
export function routeWires(changedIds: Iterable<string>, items: Iterable<Markup>, now: number): Markup[] {
	const all = Array.from(items);
	const seeds = Array.from(changedIds);
	const byId = new Map(all.map((item) => [item.id, item]));
	const changed = new Map<string, Markup>();
	const take = (markups: readonly Markup[]): void => {
		for (const markup of markups) {
			byId.set(markup.id, markup);
			changed.set(markup.id, markup);
		}
	};
	const followed = followWires(seeds, all, now);
	take(followed);

	const queue = [...seeds, ...followed.map((wire) => wire.id)];
	const visits = new Map<string, number>();
	while (queue.length > 0) {
		const id = queue.shift() as string;
		const wire = byId.get(id);
		if (!wire || !isWire(wire)) continue;
		const info = wireInfo(wire);
		const count = visits.get(id) ?? 0;
		// Twice is enough: once for the change, once more if a wire it's teed onto then moved.
		if (!info || info.route === 'straight' || count >= 2) continue;
		visits.set(id, count + 1);

		const onPage = Array.from(byId.values()).filter((item) => item.page === wire.page);
		const netOf = new Map<string, number>();
		const railsOfNet = new Map<number, Set<string>>();
		wireNets(onPage, wire.page).forEach((net, index) => {
			const rails = new Set<string>();
			for (const member of net.wires) {
				netOf.set(member.id, index);
				const details = wireInfo(member);
				for (const anchor of [details?.from, details?.to]) if (anchor && 'along' in anchor) rails.add(`${anchor.id}:${anchor.side ?? 'left'}`);
			}
			railsOfNet.set(index, rails);
		});
		const obstacles = obstaclesFor(wire, info, onPage, netOf, railsOfNet);

		const n = wire.points.length;
		const plain = wireRoutePoints({ x: wire.points[0], y: wire.points[1] }, { x: wire.points[n - 2], y: wire.points[n - 1] }, info.route);
		const chosen = isClear(plain, wire.width, obstacles)
			? { points: plain, route: info.route, jog: false }
			: bestRoute(wire, info, obstacles);
		const { route: next, info: details } = meetRails(chosen, info, byId);
		if (samePoints(next.points, wire.points) && Boolean(info.jog) === next.jog && next.route === info.route) continue;
		take([withRoute(wire, details, next, now)]);
		// Whatever is teed onto it has to come along, and be checked in turn.
		const pulled = followWires([id], byId.values(), now);
		take(pulled);
		for (const dependent of pulled) queue.push(dependent.id);
	}
	return Array.from(changed.values());
}

/** For tests: is a wire stepped, and where. */
export const stepOf = (wire: WireMarkup): number | null => wireJogAt(wire.points, wireInfo(wire)?.route ?? 'h');
