import { isRailsMarkup, type Markup, type RailsInfo } from './markupTypes';
import { isWire, wireInfo, type WireMarkup } from './wires';

// Wire numbers (drawings release 4b): every wire in a connected net carries the same number, the
// way a ladder print numbers its conductors. His rule (2026-12-15): "if the left rail is numbered
// 100, anything attached to it gets the number 100. Anything unique gets a new number."
//
// A net is wires joined to each other (a tee), wires on the same terminal of a symbol, and wires on
// the same rail; a symbol between two wires separates them, as a device does. Numbers stick once
// given (adding a rung later doesn't renumber a panel that's already wired): a net keeps the number
// its wires had, two nets joined keep the lower, and a new net takes the next free number above the
// left rail's. Renumber starts over in reading order, when you want it tidy. Only pages with rails
// are numbered: a ladder is what has wire numbers.

export type WireNet = {
	wires: WireMarkup[];
	/** The rail label the net is on, when it's on a labelled rail. */
	rail: string | null;
	/** Its top-left, for reading order. */
	top: number;
	left: number;
};

type RailsOnPage = { id: string; rails: RailsInfo; createdAt: number };

function railsOn(items: readonly Markup[], page: number): RailsOnPage[] {
	const found: RailsOnPage[] = [];
	for (const item of items) if (item.page === page && isRailsMarkup(item)) found.push({ id: item.id, rails: item.rails, createdAt: item.createdAt });
	return found.sort((a, b) => a.createdAt - b.createdAt);
}

/** The connected nets of wires on a page, in reading order (top to bottom, then left to right). */
export function wireNets(items: readonly Markup[], page: number): WireNet[] {
	const wires = items.filter((item): item is WireMarkup => item.page === page && isWire(item));
	const rails = new Map(railsOn(items, page).map((entry) => [entry.id, entry.rails]));
	const wireIds = new Set(wires.map((wire) => wire.id));
	const parent = new Map<string, string>();
	const find = (key: string): string => {
		let root = key;
		while (parent.has(root) && parent.get(root) !== root) root = parent.get(root) as string;
		// Squash the path, so a long rung of tees stays quick.
		let step = key;
		while (step !== root) {
			const next = parent.get(step) as string;
			parent.set(step, root);
			step = next;
		}
		return root;
	};
	const union = (a: string, b: string): void => {
		if (!parent.has(a)) parent.set(a, a);
		if (!parent.has(b)) parent.set(b, b);
		const rootA = find(a);
		const rootB = find(b);
		if (rootA !== rootB) parent.set(rootB, rootA);
	};
	const railKeys: Array<{ key: string; label: string }> = [];
	for (const wire of wires) {
		if (!parent.has(wire.id)) parent.set(wire.id, wire.id);
		const info = wireInfo(wire);
		for (const anchor of [info?.from, info?.to]) {
			if (!anchor) continue;
			if ('terminal' in anchor) {
				union(wire.id, `terminal:${anchor.id}:${anchor.terminal}`);
			} else if (rails.has(anchor.id)) {
				const side = anchor.side ?? 'left';
				const key = `rail:${anchor.id}:${side}`;
				union(wire.id, key);
				const label = (rails.get(anchor.id) as RailsInfo)[side].trim();
				if (label) railKeys.push({ key, label });
			} else if (wireIds.has(anchor.id)) {
				union(wire.id, anchor.id);
			}
		}
	}
	const byRoot = new Map<string, WireNet>();
	for (const wire of wires) {
		const root = find(wire.id);
		let net = byRoot.get(root);
		if (!net) {
			net = { wires: [], rail: null, top: Infinity, left: Infinity };
			byRoot.set(root, net);
		}
		net.wires.push(wire);
		for (let index = 0; index + 1 < wire.points.length; index += 2) {
			net.top = Math.min(net.top, wire.points[index + 1]);
			net.left = Math.min(net.left, wire.points[index]);
		}
	}
	for (const { key, label } of railKeys) {
		const net = byRoot.get(find(key));
		if (net && net.rail === null) net.rail = label;
	}
	return Array.from(byRoot.values()).sort((a, b) => a.top - b.top || a.left - b.left);
}

const isWhole = (value: string): boolean => /^\d+$/.test(value);

/** Lower first: as numbers when both are, else as text. */
function compareNumbers(a: string, b: string): number {
	if (isWhole(a) && isWhole(b)) return Number(a) - Number(b);
	return a.localeCompare(b);
}

/** Where new numbers start: one above the first rail pair's left label, when that's a number. */
function numberBase(rails: readonly RailsOnPage[]): number {
	const left = rails[0]?.rails.left.trim() ?? '';
	return isWhole(left) ? Number(left) : 0;
}

function withNumber(wire: WireMarkup, number: string, now: number): WireMarkup {
	return { ...wire, wire: { ...(wireInfo(wire) ?? wire.wire), number }, updatedAt: now };
}

function assign(items: readonly Markup[], page: number, now: number, keepExisting: boolean): Markup[] {
	const rails = railsOn(items, page);
	if (rails.length === 0) return [];
	const nets = wireNets(items, page);
	const used = new Set<string>();
	for (const pair of rails) {
		for (const label of [pair.rails.left.trim(), pair.rails.right.trim()]) if (label) used.add(label);
	}
	const chosen = new Map<WireNet, string>();
	// A rail's net is the rail's number, whatever it was before.
	for (const net of nets) if (net.rail) chosen.set(net, net.rail);
	if (keepExisting) {
		// Then, in reading order, each net keeps the lowest number its wires already carry, unless an
		// earlier net has it (a net that was split: the first part keeps it, the rest gets a new one).
		for (const net of nets) {
			if (chosen.has(net)) continue;
			const existing = net.wires
				.map((wire) => wireInfo(wire)?.number)
				.filter((number): number is string => Boolean(number) && !used.has(number as string))
				.sort(compareNumbers);
			if (existing.length > 0) {
				chosen.set(net, existing[0]);
				used.add(existing[0]);
			}
		}
	}
	let next = numberBase(rails) + 1;
	for (const net of nets) {
		if (chosen.has(net)) continue;
		while (used.has(String(next))) next += 1;
		chosen.set(net, String(next));
		used.add(String(next));
	}
	const changed: Markup[] = [];
	for (const net of nets) {
		const number = chosen.get(net) as string;
		for (const wire of net.wires) if (wireInfo(wire)?.number !== number) changed.push(withNumber(wire, number, now));
	}
	return changed;
}

/**
 * The wires on a page whose number has to change, numbered: every net one number, kept where it
 * already had one. Nothing on a page without rails. The markup store runs this after every save.
 */
export function numberWires(items: readonly Markup[], page: number, now: number): Markup[] {
	return assign(items, page, now, true);
}

/** Renumber: every net on the page numbered afresh in reading order (rails keep theirs). */
export function renumberWires(items: readonly Markup[], page: number, now: number): Markup[] {
	return assign(items, page, now, false);
}

/**
 * Where a wire's number goes: over the middle of its longest level run (a rung reads left to
 * right), or beside the middle of its longest run when it has no level one.
 */
export function wireNumberPlacement(points: readonly number[], width: number): { x: number; y: number; size: number; anchor: 'middle' | 'start' } {
	const size = Math.max(6, width * 3.5);
	let level: { length: number; x: number; y: number } | null = null;
	let longest: { length: number; x: number; y: number } | null = null;
	for (let index = 0; index + 3 < points.length; index += 2) {
		const x1 = points[index];
		const y1 = points[index + 1];
		const x2 = points[index + 2];
		const y2 = points[index + 3];
		const length = Math.hypot(x2 - x1, y2 - y1);
		const middle = { length, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
		if (Math.abs(y2 - y1) < 0.01 && (!level || length > level.length)) level = middle;
		if (!longest || length > longest.length) longest = middle;
	}
	if (level) return { x: level.x, y: level.y - width - size * 0.3, size, anchor: 'middle' };
	const at = longest ?? { x: points[0], y: points[1] };
	return { x: at.x + width + size * 0.3, y: at.y + size * 0.35, size, anchor: 'start' };
}
