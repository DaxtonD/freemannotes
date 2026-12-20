import { translateMarkup } from './markupGeometry';
import { isRailsMarkup, type Markup, type SymbolMarkup, type WireAnchor, type WireInfo } from './markupTypes';
import { nearestOnRails } from './railsShape';
import { isWire, symbolTerminals, wireInfo, wireRoutePoints, wireWidthFor, type Point, type WireMarkup } from './wires';

// Parts that touch are joined, like CAD (his ask, 2026-12-20: "shapes that kiss should get
// connected"). Drop, nudge or turn a symbol so one of its terminals lands on another symbol's
// terminal, or on a rail, and it's wired there: the moved part is pulled the last few units so the
// two meet exactly, and a wire with no length is added between them, anchored at both ends. It
// looks like nothing. Pull the parts apart later and followWires stretches it into a real wire,
// because that's all it is.
//
// Run by the markup store inside the save that moved the part, so the nudge, the new wire and the
// move are one Undo step and one update for collaborators. Only the device doing the moving runs
// it, so two people can't each add the same joint.
//
// What deliberately doesn't connect:
// - a terminal that didn't move (renaming a symbol, restacking it, changing its colour);
// - two parts moved together (their relationship didn't change, and one of the pair may have been
//   unhooked on purpose);
// - a pair that was already touching before this change: if someone deleted the auto-wire to keep
//   two parts apart, nudging one of them mustn't sneak it back in;
// - a pair a wire already joins.

/**
 * How near counts as touching: this fraction of the moved symbol's longer side. There's no snap
 * while dragging, so "touching" is by eye; at the sizes symbols are placed this is a few screen
 * pixels, which is what reads as touching without catching parts that are merely close.
 */
const KISS_FRACTION = 0.08;

type Target = { point: Point; anchor: WireAnchor; tee: boolean };

type Kiss = { symbol: SymbolMarkup; terminal: number; from: Point; target: Target; distance: number };

const near = (a: Point, b: Point, within: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= within;

function anchorsEqual(a: WireAnchor | undefined, b: WireAnchor): boolean {
	if (!a || a.id !== b.id) return false;
	if ('terminal' in b) return 'terminal' in a && a.terminal === b.terminal;
	// A rail: one wire from this terminal to anywhere on it already joins them.
	return 'along' in a;
}

/** Whether some wire already joins these two ends, either way round. */
function alreadyJoined(items: readonly Markup[], a: WireAnchor, b: WireAnchor): boolean {
	return items.some((item) => {
		const info = isWire(item) ? wireInfo(item) : null;
		if (!info) return false;
		return (anchorsEqual(info.from, a) && anchorsEqual(info.to, b)) || (anchorsEqual(info.from, b) && anchorsEqual(info.to, a));
	});
}

/** Every terminal and rail on the page a moved terminal could join, nearest first, within reach. */
function targetsNear(point: Point, others: readonly Markup[], reach: number): Array<Target & { distance: number }> {
	const found: Array<Target & { distance: number }> = [];
	for (const other of others) {
		if (other.kind === 'symbol') {
			symbolTerminals(other).forEach((terminal, index) => {
				const distance = Math.hypot(terminal.x - point.x, terminal.y - point.y);
				if (distance <= reach) found.push({ point: terminal, anchor: { id: other.id, terminal: index }, tee: false, distance });
			});
		} else if (isRailsMarkup(other)) {
			const onRail = nearestOnRails(other, point.x, point.y);
			if (onRail.distance > reach) continue;
			const along = Math.round(onRail.along * 10000) / 10000;
			found.push({ point: { x: onRail.x, y: onRail.y }, anchor: { id: other.id, along, side: onRail.side }, tee: true, distance: onRail.distance });
		}
	}
	return found.sort((a, b) => a.distance - b.distance);
}

export type KissResult = {
	/** The batch as it should be saved: everything in it nudged by the same amount when a kiss pulled it in. */
	markups: Markup[];
	/** New zero-length wires, one per joint. Empty when nothing touched. */
	wires: WireMarkup[];
};

/**
 * The joints a save makes. `markups` is what's being saved, `before` reads what was there until
 * now, `items` is everything on the document. Returns the batch unchanged and no wires when
 * nothing touches, which is the usual case and costs one pass over the batch.
 */
export function kissingWires(
	markups: readonly Markup[],
	before: (id: string) => Markup | undefined,
	items: readonly Markup[],
	now: number,
	createId: () => string,
): KissResult {
	const unchanged: KissResult = { markups: markups as Markup[], wires: [] };
	const batchIds = new Set(markups.map((markup) => markup.id));
	const moved: Array<{ symbol: SymbolMarkup; terminals: Point[]; previous: Point[] | null }> = [];
	for (const markup of markups) {
		if (markup.kind !== 'symbol') continue;
		const old = before(markup.id);
		const previous = old && old.kind === 'symbol' && old.page === markup.page ? symbolTerminals(old) : null;
		const terminals = symbolTerminals(markup);
		if (terminals.length === 0) continue;
		if (previous && previous.length === terminals.length && terminals.every((point, index) => near(point, previous[index], 0.01))) continue;
		moved.push({ symbol: markup, terminals, previous });
	}
	if (moved.length === 0) return unchanged;

	const pageItems = (page: number): Markup[] => items.filter((item) => item.page === page && !batchIds.has(item.id));
	const reachFor = (symbol: SymbolMarkup): number => Math.max(symbol.w, symbol.h) * KISS_FRACTION;

	// Pass one: every touching pair, to find the closest, which decides the nudge.
	const kisses: Kiss[] = [];
	for (const entry of moved) {
		const others = pageItems(entry.symbol.page);
		const reach = reachFor(entry.symbol);
		entry.terminals.forEach((point, terminal) => {
			const wasAt = entry.previous?.[terminal];
			for (const target of targetsNear(point, others, reach)) {
				// Already touching before this change: leave it as the user left it.
				if (wasAt && targetsNear(wasAt, others, reach).some((old) => anchorsEqual(old.anchor, target.anchor))) continue;
				if (alreadyJoined(items, { id: entry.symbol.id, terminal }, target.anchor)) continue;
				kisses.push({ symbol: entry.symbol, terminal, from: point, target, distance: target.distance });
			}
		});
	}
	if (kisses.length === 0) return unchanged;
	kisses.sort((a, b) => a.distance - b.distance);
	const closest = kisses[0];
	const dx = closest.target.point.x - closest.from.x;
	const dy = closest.target.point.y - closest.from.y;
	const shifted = Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6;
	const nextMarkups = shifted ? markups.map((markup) => translateMarkup(markup, dx, dy)) : (markups as Markup[]);
	const nextById = new Map(nextMarkups.map((markup) => [markup.id, markup]));

	// Pass two: after the nudge, which pairs actually meet. Each terminal joins at most one thing,
	// and the same target isn't taken twice by one symbol.
	const wires: WireMarkup[] = [];
	const used = new Set<string>();
	for (const kiss of kisses) {
		const key = `${kiss.symbol.id}:${kiss.terminal}`;
		if (used.has(key)) continue;
		const symbol = nextById.get(kiss.symbol.id);
		if (!symbol || symbol.kind !== 'symbol') continue;
		const start = symbolTerminals(symbol)[kiss.terminal];
		if (!start) continue;
		const reach = reachFor(symbol);
		const target = targetsNear(start, pageItems(symbol.page), reach).find((candidate) => anchorsEqual(candidate.anchor, kiss.target.anchor));
		if (!target) continue;
		used.add(key);
		const from: WireAnchor = { id: symbol.id, terminal: kiss.terminal };
		const info: WireInfo = { route: 'h', from, to: target.anchor };
		if (target.tee) info.toEnd = 'tee';
		const width = wireWidthFor([{ ...start, kind: 'terminal', anchor: from }, { ...target.point, kind: target.tee ? 'tee' : 'terminal', anchor: target.anchor }], [...items, ...nextMarkups]) ?? symbol.width;
		const wire: WireMarkup = {
			id: createId(),
			kind: 'ink',
			page: symbol.page,
			color: symbol.color,
			width,
			points: wireRoutePoints(start, target.point, 'h'),
			straight: true,
			wire: info,
			createdAt: now,
			updatedAt: now,
		};
		// On the part's own layer, so hiding that layer hides its joints too.
		if (symbol.layerId !== undefined) wire.layerId = symbol.layerId;
		wires.push(wire);
	}
	return { markups: nextMarkups, wires };
}
