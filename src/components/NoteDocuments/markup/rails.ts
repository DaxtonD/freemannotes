import { markupBounds, roundUnit } from './markupGeometry';
import { symbolById } from './markupSymbols';
import { isRailsMarkup, type Markup, type RailsInfo } from './markupTypes';
import type { RailsMarkup } from './railsShape';

// Ladder rails (drawings release 4b): one rail pair is one markup, a rectangle whose left and right
// edges are the rails (railsShape.ts draws it). This file is putting a new pair down: Add rails puts
// it in the biggest clear area of the page you're looking at, because the control rails often share
// a sheet with the power circuit and mustn't land on top of it (his ask, 2026-12-15).

export type Box = { x: number; y: number; w: number; h: number };

/** The labels a new pair starts with: the left rail 100, the right 200 (his pick). */
export const DEFAULT_RAILS: RailsInfo = { left: '100', right: '200' };

/** The finest the free-space grid gets, in page units, and the most cells it uses each way. */
const MIN_CELL = 6;
const MAX_CELLS = 120;

/**
 * The biggest rectangle inside `region` that none of `obstacles` (padded by `pad`) touches, on a
 * grid: occupied cells marked, then the largest all-clear rectangle (the histogram method, one
 * pass per row). Null when the whole region is taken.
 */
export function largestClearRect(region: Box, obstacles: readonly Box[], pad = 0): Box | null {
	if (region.w <= 0 || region.h <= 0) return null;
	const cell = Math.max(MIN_CELL, region.w / MAX_CELLS, region.h / MAX_CELLS);
	const cols = Math.max(1, Math.floor(region.w / cell));
	const rows = Math.max(1, Math.floor(region.h / cell));
	const taken: boolean[][] = Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
	for (const box of obstacles) {
		const left = Math.floor((box.x - pad - region.x) / cell);
		const right = Math.ceil((box.x + box.w + pad - region.x) / cell) - 1;
		const top = Math.floor((box.y - pad - region.y) / cell);
		const bottom = Math.ceil((box.y + box.h + pad - region.y) / cell) - 1;
		for (let row = Math.max(0, top); row <= Math.min(rows - 1, bottom); row += 1) {
			for (let col = Math.max(0, left); col <= Math.min(cols - 1, right); col += 1) taken[row][col] = true;
		}
	}
	const heights = new Array<number>(cols).fill(0);
	let best: { area: number; row: number; col: number; w: number; h: number } | null = null;
	for (let row = 0; row < rows; row += 1) {
		for (let col = 0; col < cols; col += 1) heights[col] = taken[row][col] ? 0 : heights[col] + 1;
		// The largest rectangle under this row's histogram, with a stack of rising bars.
		const stack: number[] = [];
		for (let col = 0; col <= cols; col += 1) {
			const height = col < cols ? heights[col] : 0;
			while (stack.length > 0 && heights[stack[stack.length - 1]] >= height) {
				const top = stack.pop() as number;
				const barHeight = heights[top];
				const start = stack.length > 0 ? stack[stack.length - 1] + 1 : 0;
				const width = col - start;
				const area = barHeight * width;
				if (barHeight > 0 && (!best || area > best.area)) best = { area, row: row - barHeight + 1, col: start, w: width, h: barHeight };
			}
			stack.push(col);
		}
	}
	if (!best) return null;
	return { x: region.x + best.col * cell, y: region.y + best.row * cell, w: best.w * cell, h: best.h * cell };
}

/**
 * Where a new rail pair goes: in the biggest clear area of `region` (the part of the page in view),
 * about half the page tall and half as wide, never bigger than the clear area or smaller than a
 * usable ladder. Centred across the clear area and at its top, since a ladder reads downward. With
 * no clear area worth the name, the middle of the view.
 */
export function railsPlacement(region: Box, items: readonly Markup[], page: { width: number; height: number }): Box {
	const wanted = { w: page.width * 0.5, h: page.height * 0.5 };
	const minimum = { w: Math.min(120, region.w * 0.6), h: Math.min(120, region.h * 0.6) };
	// Room for the rail labels over the top, and a margin all round.
	const margin = Math.max(MIN_CELL * 2, Math.min(region.w, region.h) * 0.04);
	const obstacles = items.map((item) => markupBounds(item));
	const clear = largestClearRect(region, obstacles, margin / 2);
	const room = clear && clear.w - margin * 2 >= minimum.w && clear.h - margin * 2 >= minimum.h ? clear : null;
	const area = room ?? region;
	const w = Math.max(minimum.w, Math.min(wanted.w, area.w - margin * 2));
	// Over the top go the labels, and the transformer's coil and core if it's turned on later
	// (railsShape.ts: the coil is about a quarter of the width in twelve half-bumps).
	const topRoom = Math.max(margin, w * 0.065 + 16);
	const h = Math.max(minimum.h, Math.min(wanted.h, area.h - margin - topRoom));
	const x = area.x + (area.w - w) / 2;
	const y = room ? area.y + topRoom : area.y + (area.h - h) / 2;
	return { x: roundUnit(x), y: roundUnit(y), w: roundUnit(w), h: roundUnit(h) };
}

/**
 * How heavy a new pair's lines are: the weight of the newest symbol on the page, at its size, so
 * the rails match the ladder they hold (wires match their symbols the same way). Else `fallback`.
 */
export function railsWeight(items: readonly Markup[], fallback: number): number {
	let newest: { createdAt: number; weight: number } | null = null;
	for (const item of items) {
		if (item.kind !== 'symbol') continue;
		const definition = symbolById(item.symbol);
		if (!definition || definition.w <= 0) continue;
		if (!newest || item.createdAt > newest.createdAt) newest = { createdAt: item.createdAt, weight: roundUnit(Math.max(0.5, definition.stroke * (item.w / definition.w))) };
	}
	return newest?.weight ?? fallback;
}

/** A new rail pair in that box. */
export function newRails(args: { id: string; page: number; box: Box; color: string; width: number; now: number }): RailsMarkup {
	return {
		id: args.id,
		kind: 'rect',
		page: args.page,
		color: args.color,
		width: args.width,
		...args.box,
		rails: { ...DEFAULT_RAILS },
		createdAt: args.now,
		updatedAt: args.now,
	};
}

/** A rail pair's details, cleaned up; null when it isn't one. */
export function railsInfo(markup: Markup): RailsInfo | null {
	if (!isRailsMarkup(markup)) return null;
	const info: RailsInfo = { left: markup.rails.left.slice(0, MAX_RAIL_LABEL), right: markup.rails.right.slice(0, MAX_RAIL_LABEL) };
	if (markup.rails.transformer === true) info.transformer = true;
	return info;
}

/** Long enough for "X1", "L1 120V" or "100"; short enough not to run into the next rail. */
export const MAX_RAIL_LABEL = 12;
