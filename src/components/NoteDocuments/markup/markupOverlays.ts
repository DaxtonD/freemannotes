// Sheet overlays: another page of the same PDF laid over a sheet, see-through, lined up with it.
// The electrician's use: the mechanical sheet over the electrical one, so conduit and boxes can be
// planned around the ducts and pipes that are actually there (his old way was pasting sheets into
// Visio at 50% opacity).
//
// An overlay is shared, like the rest of the markup: where it sits and what colour it's tinted are
// the same for everyone. How faded it is, and whether it's shown at all, is personal (OverlayView),
// the same split as layers.
//
// Placement is an affine matrix from the overlay page's units to the sheet's units, in the
// canvas/SVG convention [a, b, c, d, e, f]: (x, y) -> (a*x + c*y + e, b*x + d*y + f).

export type OverlayMatrix = readonly [number, number, number, number, number, number];

export type SheetOverlay = {
	id: string;
	/** The markup page number of the sheet it lies over. */
	page: number;
	/** The PDF page drawn as the overlay (same document, so a real page number). */
	sourcePage: number;
	matrix: OverlayMatrix;
	/** Recolours the overlay's linework so it reads apart from the sheet's own. null: as printed. */
	tint: string | null;
	createdAt: number;
};

export type Point = { x: number; y: number };

/** Overlays at once on one sheet. Each is a whole extra page render; past three it's soup anyway. */
export const MAX_OVERLAYS_PER_SHEET = 3;
export const DEFAULT_OVERLAY_OPACITY = 0.55;
export const MIN_OVERLAY_OPACITY = 0.1;
/** Tints that stay readable multiplied over black-on-white linework. */
export const OVERLAY_TINTS = ['#1c64f2', '#e02424', '#0e9f6e', '#ff8a00', '#9333ea'] as const;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isOverlayMatrix(value: unknown): value is OverlayMatrix {
	if (!Array.isArray(value) || value.length !== 6 || !value.every(isNumber)) return false;
	// A matrix that squashes the page to a line (or nothing) can't be drawn or undone.
	return Math.abs(value[0] * value[3] - value[1] * value[2]) > 1e-9;
}

export function isSheetOverlay(value: unknown): value is SheetOverlay {
	if (!value || typeof value !== 'object') return false;
	const overlay = value as Partial<SheetOverlay>;
	return typeof overlay.id === 'string'
		&& isNumber(overlay.page)
		&& isNumber(overlay.sourcePage)
		&& Number.isInteger(overlay.sourcePage)
		&& overlay.sourcePage >= 1
		&& isOverlayMatrix(overlay.matrix)
		&& (overlay.tint === null || (typeof overlay.tint === 'string' && /^#[0-9a-f]{6}$/i.test(overlay.tint)))
		&& isNumber(overlay.createdAt);
}

export const IDENTITY: OverlayMatrix = [1, 0, 0, 1, 0, 0];

export function applyMatrix(matrix: OverlayMatrix, point: Point): Point {
	const [a, b, c, d, e, f] = matrix;
	return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f };
}

/** left then right: the result does `right` first, then `left`. */
export function multiply(left: OverlayMatrix, right: OverlayMatrix): OverlayMatrix {
	const [a1, b1, c1, d1, e1, f1] = left;
	const [a2, b2, c2, d2, e2, f2] = right;
	return [
		a1 * a2 + c1 * b2,
		b1 * a2 + d1 * b2,
		a1 * c2 + c1 * d2,
		b1 * c2 + d1 * d2,
		a1 * e2 + c1 * f2 + e1,
		b1 * e2 + d1 * f2 + f1,
	];
}

export function invert(matrix: OverlayMatrix): OverlayMatrix {
	const [a, b, c, d, e, f] = matrix;
	const det = a * d - b * c;
	return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/**
 * Where an overlay starts: the whole source page fitted over the sheet, centred. Same-sized sheets
 * in a set land exactly on top of each other, which is usually most of the way there already.
 */
export function fitMatrix(source: { width: number; height: number }, target: { width: number; height: number }): OverlayMatrix {
	const scale = Math.min(target.width / source.width, target.height / source.height);
	return [scale, 0, 0, scale, (target.width - source.width * scale) / 2, (target.height - source.height * scale) / 2];
}

/**
 * Two-point alignment: the one placement (scale, turn and shift, no skew) that puts overlay point
 * `fromA` on sheet point `toA` and `fromB` on `toB`. Pick two things both drawings show, a column
 * grid line crossing and a corner say, and the sheets line up. Null when the two picked points are
 * the same spot, which says nothing about scale or angle.
 */
export function alignByTwoPoints(fromA: Point, fromB: Point, toA: Point, toB: Point): OverlayMatrix | null {
	const vx = fromB.x - fromA.x;
	const vy = fromB.y - fromA.y;
	const wx = toB.x - toA.x;
	const wy = toB.y - toA.y;
	const sourceLength = Math.hypot(vx, vy);
	const targetLength = Math.hypot(wx, wy);
	if (sourceLength < 1e-6 || targetLength < 1e-6) return null;
	const scale = targetLength / sourceLength;
	const angle = Math.atan2(wy, wx) - Math.atan2(vy, vx);
	const k = scale * Math.cos(angle);
	const m = scale * Math.sin(angle);
	return [k, m, -m, k, toA.x - (k * fromA.x - m * fromA.y), toA.y - (m * fromA.x + k * fromA.y)];
}

/** Shift it on the sheet, in sheet units. */
export function nudge(matrix: OverlayMatrix, dx: number, dy: number): OverlayMatrix {
	return multiply([1, 0, 0, 1, dx, dy], matrix);
}

/** Stretch it across and/or down about a point on the sheet (1 = unchanged). */
export function stretch(matrix: OverlayMatrix, sx: number, sy: number, about: Point): OverlayMatrix {
	return multiply([sx, 0, 0, sy, about.x - sx * about.x, about.y - sy * about.y], matrix);
}

/** Turn it about a point on the sheet, degrees clockwise (y runs down the page). */
export function rotate(matrix: OverlayMatrix, degrees: number, about: Point): OverlayMatrix {
	const radians = (degrees * Math.PI) / 180;
	const cos = Math.cos(radians);
	const sin = Math.sin(radians);
	return multiply([cos, sin, -sin, cos, about.x - cos * about.x + sin * about.y, about.y - sin * about.x - cos * about.y], matrix);
}

// ── Personal view: how faded, whether shown ──

export type OverlayView = { hidden: ReadonlySet<string>; opacity: ReadonlyMap<string, number> };

export const DEFAULT_OVERLAY_VIEW: OverlayView = { hidden: new Set(), opacity: new Map() };

export function overlayOpacity(view: OverlayView, id: string): number {
	const value = view.opacity.get(id);
	return isNumber(value) ? Math.min(1, Math.max(MIN_OVERLAY_OPACITY, value)) : DEFAULT_OVERLAY_OPACITY;
}

/** For storage: plain JSON. */
export function serializeOverlayView(view: OverlayView): string {
	return JSON.stringify({ hidden: Array.from(view.hidden), opacity: Object.fromEntries(view.opacity) });
}

/** Anything unreadable is the default view rather than an error: it's a preference, not data. */
export function parseOverlayView(raw: string | null): OverlayView {
	if (!raw) return DEFAULT_OVERLAY_VIEW;
	try {
		const parsed = JSON.parse(raw) as { hidden?: unknown; opacity?: unknown } | null;
		const hidden = new Set(Array.isArray(parsed?.hidden) ? parsed.hidden.filter((id): id is string => typeof id === 'string') : []);
		const opacity = new Map<string, number>();
		if (parsed?.opacity && typeof parsed.opacity === 'object') {
			for (const [id, value] of Object.entries(parsed.opacity as Record<string, unknown>)) {
				if (isNumber(value)) opacity.set(id, Math.min(1, Math.max(MIN_OVERLAY_OPACITY, value)));
			}
		}
		return { hidden, opacity };
	} catch {
		return DEFAULT_OVERLAY_VIEW;
	}
}
