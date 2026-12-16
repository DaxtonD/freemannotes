import type { BoxMarkup, RailsInfo } from './markupTypes';

// A rail pair's shape (rails.ts has the rest): two upright rails, the box's left and right edges,
// and with `transformer` a control transformer's secondary across the top joining them, coil in
// the middle with the core lines over it (Dax's sketch, 2026-12-15). Pure geometry on purpose, with
// nothing but types imported, so the hit testing in markupGeometry.ts can use it too.

export type RailsMarkup = BoxMarkup & { kind: 'rect'; rails: RailsInfo };

export type RailSide = 'left' | 'right';

type Coil = { x1: number; x2: number; y: number; radius: number; bumps: number; coreGap: number };

const COIL_BUMPS = 6;

/** The transformer's secondary coil on the top line, or null when it has none. */
export function railsCoil(markup: RailsMarkup): Coil | null {
	if (markup.rails.transformer !== true) return null;
	// About a quarter of the span between the rails, and never so wide its leads disappear.
	const width = Math.min(markup.w * 0.28, Math.max(markup.w - 24, 12));
	const radius = width / (COIL_BUMPS * 2);
	const centre = markup.x + markup.w / 2;
	return { x1: centre - width / 2, x2: centre + width / 2, y: markup.y, radius, bumps: COIL_BUMPS, coreGap: Math.max(radius * 0.7, markup.width * 1.5) };
}

/** The rails as one path: both rails, and with a transformer the leads and coil across the top. */
export function railsPath(markup: RailsMarkup): string {
	const { x, y, w, h } = markup;
	const coil = railsCoil(markup);
	if (!coil) return `M${x} ${y}V${y + h}M${x + w} ${y}V${y + h}`;
	let d = `M${x} ${y + h}V${y}H${coil.x1}`;
	for (let bump = 0; bump < coil.bumps; bump += 1) {
		// Arches over the line (sweep 1 with y down goes up and over), one after another.
		d += `A${coil.radius} ${coil.radius} 0 0 1 ${coil.x1 + coil.radius * 2 * (bump + 1)} ${y}`;
	}
	return `${d}H${x + w}V${y + h}`;
}

/** The two core lines over the coil (the iron), or [] without a transformer. */
export function railsCoreLines(markup: RailsMarkup): Array<{ x1: number; x2: number; y: number }> {
	const coil = railsCoil(markup);
	if (!coil) return [];
	const top = coil.y - coil.radius - coil.coreGap;
	return [
		{ x1: coil.x1, x2: coil.x2, y: top },
		{ x1: coil.x1, x2: coil.x2, y: top - coil.coreGap },
	];
}

/** How big the rail labels are: in step with the line, readable on a hairline. */
export function railsLabelSize(markup: RailsMarkup): number {
	return Math.max(7, markup.width * 5);
}

/** Where each rail's label goes: centred over the top of its rail. */
export function railsLabels(markup: RailsMarkup): Array<{ side: RailSide; text: string; x: number; y: number }> {
	const size = railsLabelSize(markup);
	const y = markup.y - size * 0.45;
	return [
		{ side: 'left' as const, text: markup.rails.left, x: markup.x, y },
		{ side: 'right' as const, text: markup.rails.right, x: markup.x + markup.w, y },
	].filter((label) => label.text.trim().length > 0);
}

/** A point on a rail, `along` (0 at the top, 1 at the bottom) of the way down. */
export function railPoint(markup: BoxMarkup, side: RailSide, along: number): { x: number; y: number } {
	return { x: side === 'left' ? markup.x : markup.x + markup.w, y: markup.y + markup.h * Math.min(1, Math.max(0, along)) };
}

/** The nearest point on either rail to (px, py). */
export function nearestOnRails(markup: BoxMarkup, px: number, py: number): { side: RailSide; along: number; x: number; y: number; distance: number } {
	const along = markup.h > 0 ? Math.min(1, Math.max(0, (py - markup.y) / markup.h)) : 0;
	const y = markup.y + markup.h * along;
	const left = Math.hypot(px - markup.x, py - y);
	const right = Math.hypot(px - (markup.x + markup.w), py - y);
	return left <= right
		? { side: 'left', along, x: markup.x, y, distance: left }
		: { side: 'right', along, x: markup.x + markup.w, y, distance: right };
}

/** Is (px, py) on the rails (or the transformer across their top), within `reach`? */
export function railsHit(markup: RailsMarkup, px: number, py: number, reach: number): boolean {
	if (nearestOnRails(markup, px, py).distance <= reach) return true;
	const coil = railsCoil(markup);
	if (!coil) return false;
	// The leads and coil run along the top; the core lines sit just over it.
	const above = coil.radius + coil.coreGap * 2;
	return px >= markup.x - reach && px <= markup.x + markup.w + reach && py >= markup.y - above - reach && py <= markup.y + reach;
}
