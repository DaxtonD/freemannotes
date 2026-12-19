import { markupBounds, type MarkupBounds } from './markupGeometry';
import { isRailsMarkup, type Markup, type SymbolMarkup } from './markupTypes';
import { railsCoreLines, railsLabels, railsLabelSize } from './railsShape';
import { symbolLabelPlacement } from './symbolLabels';
import { isWire, wireInfo, type WireMarkup } from './wires';

// Where a schematic's words go: the symbols' labels (CR1) and the wires' numbers (101). They used
// to be drawn with the thing they name, always in the same spot beside it, so a wire drawn later
// went straight over them (his report, 2026-12-18: "hidden behind wires making it hard to read").
//
// Now the whole page's labels are laid out together and drawn last, over the wires. Each takes the
// first spot near its symbol or wire that nothing runs through: its usual one if that's clear,
// then the other side, then further along. If a page is so crowded that none is, it takes the least
// crowded one and gets a patch of paper behind it, so it can still be read.
//
// The page, the card thumbnail and the PDF export all ask here, so they always agree.

export type PageLabel = {
	/** The symbol, wire or rail pair it belongs to. */
	id: string;
	kind: 'symbol' | 'wire' | 'rail';
	text: string;
	/** Page units: its left edge, middle or right edge, by `anchor`. */
	x: number;
	/** Its vertical centre. */
	y: number;
	size: number;
	anchor: 'start' | 'middle' | 'end';
	color: string;
	/** The patch to paint behind it when something runs through even its best spot. Null when the spot is clear. */
	backing: MarkupBounds | null;
};

type Spot = { x: number; y: number; anchor: PageLabel['anchor'] };
type Line = { x1: number; y1: number; x2: number; y2: number; half: number };
/** What labels keep clear of. `owner` lets a symbol's label ignore the symbol it's sitting beside. */
type Clutter = { lines: Line[]; boxes: Array<{ owner: string | null; box: MarkupBounds }> };

/** Bold system font: an average character's width as a share of its size. A little wide, on purpose. */
const GLYPH_WIDTH = 0.62;

const NO_LABELS: PageLabel[] = [];

function spotBox(spot: Spot, text: string, size: number): MarkupBounds {
	const w = text.length * size * GLYPH_WIDTH;
	const x = spot.anchor === 'middle' ? spot.x - w / 2 : spot.anchor === 'end' ? spot.x - w : spot.x;
	return { x, y: spot.y - size * 0.46, w, h: size * 0.92 };
}

/** Does a line (as thick as it's drawn) touch a box? Liang-Barsky: clip it to the box and see if anything is left. */
function lineTouches(line: Line, box: MarkupBounds): boolean {
	const left = box.x - line.half;
	const right = box.x + box.w + line.half;
	const top = box.y - line.half;
	const bottom = box.y + box.h + line.half;
	const dx = line.x2 - line.x1;
	const dy = line.y2 - line.y1;
	let from = 0;
	let to = 1;
	for (const [step, room] of [[-dx, line.x1 - left], [dx, right - line.x1], [-dy, line.y1 - top], [dy, bottom - line.y1]]) {
		if (step === 0) {
			if (room <= 0) return false;
			continue;
		}
		const at = room / step;
		if (step < 0) from = Math.max(from, at);
		else to = Math.min(to, at);
		if (from >= to) return false;
	}
	return true;
}

const boxesTouch = (a: MarkupBounds, b: MarkupBounds): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function addPolyline(lines: Line[], points: readonly number[], width: number): void {
	for (let index = 0; index + 3 < points.length; index += 2) {
		lines.push({ x1: points[index], y1: points[index + 1], x2: points[index + 2], y2: points[index + 3], half: width / 2 + 0.4 });
	}
}

/** Everything a label would be unreadable on top of. Freehand strokes aren't in it: those are drawn on purpose. */
function clutterOf(items: readonly Markup[]): Clutter {
	const clutter: Clutter = { lines: [], boxes: [] };
	for (const item of items) {
		switch (item.kind) {
			case 'ink':
				if (item.straight) addPolyline(clutter.lines, item.points, item.width);
				break;
			case 'line':
			case 'arrow':
				addPolyline(clutter.lines, [item.x1, item.y1, item.x2, item.y2], item.width);
				break;
			case 'rect':
				if (!isRailsMarkup(item)) break;
				addPolyline(clutter.lines, [item.x, item.y, item.x, item.y + item.h], item.width);
				addPolyline(clutter.lines, [item.x + item.w, item.y, item.x + item.w, item.y + item.h], item.width);
				if (item.rails.transformer) addPolyline(clutter.lines, [item.x, item.y, item.x + item.w, item.y], item.width);
				for (const core of railsCoreLines(item)) addPolyline(clutter.lines, [core.x1, core.y, core.x2, core.y], item.width);
				break;
			case 'symbol':
			case 'text':
				clutter.boxes.push({ owner: item.id, box: markupBounds(item) });
				break;
			default:
				break;
		}
	}
	return clutter;
}

/** The first spot nothing touches; failing that, the one the fewest things do, with a patch behind it. */
function settle(id: string, spots: readonly Spot[], text: string, size: number, clutter: Clutter): Spot & { backing: MarkupBounds | null } {
	let best = spots[0];
	let fewest = Infinity;
	for (const spot of spots) {
		const box = spotBox(spot, text, size);
		let touching = 0;
		for (const line of clutter.lines) if (lineTouches(line, box)) touching += 1;
		for (const other of clutter.boxes) if (other.owner !== id && boxesTouch(box, other.box)) touching += 1;
		if (touching === 0) return { ...spot, backing: null };
		if (touching < fewest) {
			best = spot;
			fewest = touching;
		}
	}
	const box = spotBox(best, text, size);
	const pad = size * 0.12;
	return { ...best, backing: { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 } };
}

/** Round a symbol, its usual spot first: over it lying flat, beside it standing up (symbolLabels.ts). */
function symbolSpots(markup: SymbolMarkup, usual: { x: number; y: number; size: number; anchor: 'middle' | 'start' }): Spot[] {
	const box = markupBounds(markup);
	const gap = usual.size * 0.4;
	const above = box.y - gap - usual.size / 2;
	const below = box.y + box.h + gap + usual.size / 2;
	const middle = box.x + box.w / 2;
	const over: Spot[] = [
		{ x: middle, y: above, anchor: 'middle' },
		{ x: middle, y: below, anchor: 'middle' },
		// Off to one side of a wire coming in at the top or bottom.
		{ x: middle + gap, y: above, anchor: 'start' },
		{ x: middle - gap, y: above, anchor: 'end' },
		{ x: middle + gap, y: below, anchor: 'start' },
		{ x: middle - gap, y: below, anchor: 'end' },
	];
	const beside = [box.y + box.h / 2, box.y + box.h * 0.2, box.y + box.h * 0.8].flatMap((y): Spot[] => [
		{ x: box.x + box.w + gap, y, anchor: 'start' },
		{ x: box.x - gap, y, anchor: 'end' },
	]);
	return usual.anchor === 'middle' ? [...over, ...beside] : [...beside, ...over];
}

/** A rail's label: over the top of it, else beside its top on the outside, where a feed coming down into it isn't. */
function railSpots(label: { side: 'left' | 'right'; x: number; y: number }, railTop: number, size: number): Spot[] {
	const over = label.y - size * 0.35;
	const out = label.side === 'left' ? -1 : 1;
	const beside = (y: number, way: number): Spot => ({ x: label.x + way * size * 0.5, y, anchor: way < 0 ? 'end' : 'start' });
	return [
		{ x: label.x, y: over, anchor: 'middle' },
		beside(over, out),
		beside(over, -out),
		beside(railTop + size * 0.7, out),
		beside(railTop + size * 0.7, -out),
		{ x: label.x, y: over - size * 1.1, anchor: 'middle' },
	];
}

/** A wire number's size: in step with the wire, readable on a hairline. */
export const wireNumberSize = (width: number): number => Math.max(6, width * 3.5);

/** Along a wire: over its longest level run, then under it, then further along, then beside its upright runs. */
function wireSpots(wire: WireMarkup, text: string, size: number): Spot[] {
	const runs: Array<{ x1: number; y1: number; x2: number; y2: number; length: number; level: boolean }> = [];
	const { points, width } = wire;
	for (let index = 0; index + 3 < points.length; index += 2) {
		const [x1, y1, x2, y2] = points.slice(index, index + 4);
		runs.push({ x1, y1, x2, y2, length: Math.hypot(x2 - x1, y2 - y1), level: Math.abs(y2 - y1) < 0.01 });
	}
	runs.sort((a, b) => Number(b.level) - Number(a.level) || b.length - a.length);
	const off = width + size * 0.65;
	const along = width + size * 0.3;
	const spots: Spot[] = [];
	// A number wider than its run looks like it belongs to something else; those runs come last.
	const textWidth = text.length * size * GLYPH_WIDTH;
	const roomy = runs.filter((run) => run.length >= (run.level ? textWidth : size) * 1.1);
	for (const run of [...roomy, ...runs.filter((run) => !roomy.includes(run))]) {
		for (const share of [0.5, 0.25, 0.75]) {
			const x = run.x1 + (run.x2 - run.x1) * share;
			const y = run.y1 + (run.y2 - run.y1) * share;
			if (run.level) spots.push({ x, y: y - off, anchor: 'middle' }, { x, y: y + off, anchor: 'middle' });
			else spots.push({ x: x + along, y, anchor: 'start' }, { x: x - along, y, anchor: 'end' });
		}
	}
	return spots;
}

/**
 * Every rail label, symbol label and wire number among `items` (one page's markup, the visible part of it),
 * placed. Rails first, then symbols, so those labels stay put and the wire numbers fit round them.
 */
export function pageLabels(items: readonly Markup[]): PageLabel[] {
	const symbols = items.filter((item): item is SymbolMarkup => item.kind === 'symbol' && Boolean(item.label));
	const wires = items.filter((item): item is WireMarkup => isWire(item) && Boolean(wireInfo(item)?.number));
	const rails = items.filter(isRailsMarkup);
	// Most pages have none of them, and this runs whenever a page's markup changes.
	if (symbols.length === 0 && wires.length === 0 && rails.length === 0) return NO_LABELS;
	const clutter = clutterOf(items);
	const labels: PageLabel[] = [];
	const place = (id: string, kind: PageLabel['kind'], text: string, size: number, color: string, spots: readonly Spot[]): void => {
		const spot = settle(id, spots, text, size, clutter);
		labels.push({ id, kind, text, size, color, ...spot });
		// The next ones keep off this one.
		clutter.boxes.push({ owner: null, box: spotBox(spot, text, size) });
	};
	for (const pair of rails) {
		const size = railsLabelSize(pair);
		for (const label of railsLabels(pair)) place(pair.id, 'rail', label.text, size, pair.color, railSpots(label, pair.y, size));
	}
	for (const symbol of symbols) {
		const usual = symbolLabelPlacement(symbol);
		if (usual) place(symbol.id, 'symbol', symbol.label as string, usual.size, symbol.color, symbolSpots(symbol, usual));
	}
	for (const wire of wires) {
		const number = wireInfo(wire)?.number as string;
		const size = wireNumberSize(wire.width);
		place(wire.id, 'wire', number, size, wire.color, wireSpots(wire, number, size));
	}
	return labels;
}
