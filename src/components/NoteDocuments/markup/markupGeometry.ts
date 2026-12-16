import { railsHit } from './railsShape';
import {
	isFillableMarkup,
	isPolygon,
	isRailsMarkup,
	isRotatable,
	isStraightInk,
	markupBoxShape,
	markupFill,
	markupRotation,
	markupRounded,
	normalizeRotation,
	type BoxMarkup,
	type BoxShape,
	type CalloutMarkup,
	type CloudMarkup,
	type FillableMarkup,
	type InkMarkup,
	type Markup,
	type MarkupAuthor,
	type RotatableMarkup,
	type StampMarkup,
	type StrutMarkup,
} from './markupTypes';

export type MarkupBounds = { x: number; y: number; w: number; h: number };
/** `v0`, `v1`…: a point of a measurement, dragged on its own. */
export type MarkupHandle = 'start' | 'end' | 'nw' | 'ne' | 'sw' | 'se' | 'w' | 'e' | 'tip' | 'rotate' | `v${number}`;

/** Narrowest a text box can be dragged, in page units. */
const MIN_TEXT_WIDTH = 24;
/** Smallest a stamp can be shrunk to (its height, in page units). */
const MIN_STAMP_HEIGHT = 8;
/** How far a scallop bulges out, as a share of its length (radius 0.6 × chord gives ~0.27). */
const CLOUD_BULGE = 0.27;
/** Screen distance from a box's top edge to its rotate handle, independent of zoom. */
const ROTATE_HANDLE_OFFSET_PX = 28;
/** The rotate handle sticks to upright, sideways and upside down within this many degrees. */
const ROTATE_SNAP_DEGREES = 5;
/** Shift on the rotate handle: turn in steps of this many degrees. */
const ROTATE_SHIFT_STEP = 15;

/**
 * (px, py) turned `degrees` clockwise about (cx, cy) — the same sense as the SVG `rotate()`
 * transform a symbol is drawn with, so a page-space point and a symbol's own unrotated box stay
 * on speaking terms in both directions: rotate a LOCAL (unrotated) point by +rotation to place it
 * on the page: rotate a PAGE-space point by -rotation to read it as if the symbol were unrotated.
 */
function rotatePoint(px: number, py: number, cx: number, cy: number, degrees: number): { x: number; y: number } {
	if (!degrees) return { x: px, y: py };
	const rad = (degrees * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);
	const dx = px - cx;
	const dy = py - cy;
	return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

/** A page point (px, py) read in a turned box's own unturned frame (unchanged for anything upright). */
export function toBoxFrame(markup: Markup, px: number, py: number): { x: number; y: number } {
	const turn = markupRotation(markup);
	if (!turn || !isRotatable(markup)) return { x: px, y: py };
	return rotatePoint(px, py, markup.x + markup.w / 2, markup.y + markup.h / 2, -turn);
}

/** The other way: a point in a turned box's own frame, placed on the page. */
export function fromBoxFrame(markup: Markup, x: number, y: number): { x: number; y: number } {
	const turn = markupRotation(markup);
	if (!turn || !isRotatable(markup)) return { x, y };
	return rotatePoint(x, y, markup.x + markup.w / 2, markup.y + markup.h / 2, turn);
}

/**
 * Where the rotate handle puts it: the angle the pointer makes round the centre. It sticks to the
 * four square angles near them, so upright is easy to hit with a finger, and Shift turns in 15°
 * steps. Free angles are whole degrees: nobody can drag finer than that.
 */
export function snapRotation(angle: number, shift: boolean): number {
	if (shift) return normalizeRotation(Math.round(angle / ROTATE_SHIFT_STEP) * ROTATE_SHIFT_STEP);
	const square = Math.round(angle / 90) * 90;
	return normalizeRotation(Math.abs(angle - square) <= ROTATE_SNAP_DEGREES ? square : Math.round(angle));
}

/** Degrees clockwise from north (straight up) to (px, py) as seen from (cx, cy) — 0-360. */
function angleFromCentre(cx: number, cy: number, px: number, py: number): number {
	const dx = px - cx;
	const dy = py - cy;
	if (dx === 0 && dy === 0) return 0;
	const degrees = (Math.atan2(dx, -dy) * 180) / Math.PI;
	return degrees < 0 ? degrees + 360 : degrees;
}

/** Two decimals of a PDF point is far finer than anyone can draw, and keeps stored markup small. */
export function roundUnit(value: number): number {
	// `+ 0`: a turn's sines leave a hair below zero, and that should store as 0, not -0.
	return Math.round(value * 100) / 100 + 0;
}

export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax;
	const dy = by - ay;
	const lengthSquared = dx * dx + dy * dy;
	let t = lengthSquared > 0 ? ((px - ax) * dx + (py - ay) * dy) / lengthSquared : 0;
	t = Math.max(0, Math.min(1, t));
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * A smooth path through freehand points: straight segments between raw pointer samples look
 * jagged, so each sample becomes a control point and the curve runs through the midpoints.
 */
export function inkPath(points: readonly number[]): string {
	const count = Math.floor(points.length / 2);
	if (count === 0) return '';
	const x = (index: number): number => points[index * 2];
	const y = (index: number): number => points[index * 2 + 1];
	// A tap is a dot: a tiny segment with round caps.
	if (count === 1) return `M${x(0)} ${y(0)}L${roundUnit(x(0) + 0.01)} ${y(0)}`;
	if (count === 2) return `M${x(0)} ${y(0)}L${x(1)} ${y(1)}`;
	let path = `M${x(0)} ${y(0)}`;
	for (let index = 1; index < count - 1; index += 1) {
		path += `Q${x(index)} ${y(index)} ${roundUnit((x(index) + x(index + 1)) / 2)} ${roundUnit((y(index) + y(index + 1)) / 2)}`;
	}
	return `${path}L${x(count - 1)} ${y(count - 1)}`;
}

/** Point to point in straight lines, closed back to the start if asked. */
function straightPath(points: readonly number[], closed: boolean): string {
	let path = '';
	for (let index = 0; index + 1 < points.length; index += 2) path += `${index === 0 ? 'M' : 'L'}${roundUnit(points[index])} ${roundUnit(points[index + 1])}`;
	return closed && path ? `${path}Z` : path;
}

/**
 * How a pen stroke is drawn: smoothed through its samples when it's freehand, point to point when
 * it's a polyline or polygon from the Shapes tool. The page, thumbnails and the PDF export all use it.
 */
export function inkMarkupPath(markup: InkMarkup): string {
	return isStraightInk(markup) ? straightPath(markup.points, isPolygon(markup)) : inkPath(markup.points);
}

/** A triangle's or a diamond's corners inside its unturned box. The triangle points up. */
export function boxShapePoints(box: MarkupBounds, shape: BoxShape): number[] {
	const { x, y, w, h } = box;
	const centreX = roundUnit(x + w / 2);
	const right = roundUnit(x + w);
	const bottom = roundUnit(y + h);
	if (shape === 'triangle') return [centreX, y, right, bottom, x, bottom];
	const centreY = roundUnit(y + h / 2);
	return [centreX, y, right, centreY, centreX, bottom, x, centreY];
}

/** A rounded rectangle's corner radius: a fifth of its shorter side, round at any size without ever becoming a pill. */
export function roundedCornerRadius(w: number, h: number): number {
	return roundUnit(Math.min(Math.abs(w), Math.abs(h)) * 0.2);
}

/**
 * The outline of a rectangle drawn as something else (a triangle, a diamond, rounded corners), in
 * its unturned box. Null for a plain rectangle, which is just a rectangle. One function for the
 * page, the thumbnails and the PDF export, so the three can't drift apart.
 */
export function boxShapePath(markup: BoxMarkup): string | null {
	const shape = markupBoxShape(markup);
	if (shape) return straightPath(boxShapePoints(markup, shape), true);
	if (!markupRounded(markup)) return null;
	const r = roundedCornerRadius(markup.w, markup.h);
	if (r <= 0) return null;
	const left = roundUnit(markup.x);
	const top = roundUnit(markup.y);
	const right = roundUnit(markup.x + markup.w);
	const bottom = roundUnit(markup.y + markup.h);
	const corner = (x: number, y: number): string => `A${r} ${r} 0 0 1 ${roundUnit(x)} ${roundUnit(y)}`;
	return `M${roundUnit(left + r)} ${top}L${roundUnit(right - r)} ${top}${corner(right, top + r)}`
		+ `L${right} ${roundUnit(bottom - r)}${corner(right - r, bottom)}`
		+ `L${roundUnit(left + r)} ${bottom}${corner(left, bottom - r)}`
		+ `L${left} ${roundUnit(top + r)}${corner(left + r, top)}Z`;
}

/** Ramer–Douglas–Peucker: drops points that don't change the stroke's shape by more than `tolerance`. */
export function simplifyPoints(points: readonly number[], tolerance: number): number[] {
	const count = Math.floor(points.length / 2);
	if (count <= 2 || tolerance <= 0) return points.slice(0, count * 2);
	const keep = new Uint8Array(count);
	keep[0] = 1;
	keep[count - 1] = 1;
	const stack: Array<[number, number]> = [[0, count - 1]];
	while (stack.length > 0) {
		const [start, end] = stack.pop() as [number, number];
		let furthest = -1;
		let furthestDistance = 0;
		for (let index = start + 1; index < end; index += 1) {
			const distance = distanceToSegment(
				points[index * 2], points[index * 2 + 1],
				points[start * 2], points[start * 2 + 1],
				points[end * 2], points[end * 2 + 1],
			);
			if (distance > furthestDistance) {
				furthestDistance = distance;
				furthest = index;
			}
		}
		if (furthest >= 0 && furthestDistance > tolerance) {
			keep[furthest] = 1;
			stack.push([start, furthest], [furthest, end]);
		}
	}
	const simplified: number[] = [];
	for (let index = 0; index < count; index += 1) {
		if (keep[index]) simplified.push(points[index * 2], points[index * 2 + 1]);
	}
	return simplified;
}

/** The filled head of an arrow, plus where to stop the shaft so its round cap hides inside the head. */
export function arrowGeometry(x1: number, y1: number, x2: number, y2: number, width: number): { head: string; shaftX: number; shaftY: number } {
	const length = Math.hypot(x2 - x1, y2 - y1) || 1;
	const ux = (x2 - x1) / length;
	const uy = (y2 - y1) / length;
	const headLength = Math.min(length, Math.max(width * 4.5, 9));
	const headHalfWidth = headLength * 0.42;
	const baseX = x2 - ux * headLength;
	const baseY = y2 - uy * headLength;
	const head = [
		`${roundUnit(x2)},${roundUnit(y2)}`,
		`${roundUnit(baseX - uy * headHalfWidth)},${roundUnit(baseY + ux * headHalfWidth)}`,
		`${roundUnit(baseX + uy * headHalfWidth)},${roundUnit(baseY - ux * headHalfWidth)}`,
	].join(' ');
	return { head, shaftX: roundUnit(x2 - ux * headLength * 0.6), shaftY: roundUnit(y2 - uy * headLength * 0.6) };
}

/** Radius of the ring at the start of a move marker (where the thing is now). */
export function moveMarkerRadius(width: number): number {
	return Math.max(width * 2.2, 4);
}

export function normalizeBox(ax: number, ay: number, bx: number, by: number): { x: number; y: number; w: number; h: number } {
	return {
		x: roundUnit(Math.min(ax, bx)),
		y: roundUnit(Math.min(ay, by)),
		w: roundUnit(Math.abs(bx - ax)),
		h: roundUnit(Math.abs(by - ay)),
	};
}

/** Shift while drawing a line or arrow: snap to the nearest 45°. */
export function snapSegmentEnd(ax: number, ay: number, bx: number, by: number): { x: number; y: number } {
	const length = Math.hypot(bx - ax, by - ay);
	const step = Math.PI / 4;
	const angle = Math.round(Math.atan2(by - ay, bx - ax) / step) * step;
	return { x: roundUnit(ax + Math.cos(angle) * length), y: roundUnit(ay + Math.sin(angle) * length) };
}

/**
 * A strut run's end while it's dragged: within this many degrees of level or plumb it snaps there.
 * Strut goes up square to the building almost every time, and a finger can't draw dead level.
 * Shift snaps to 45 degrees on top of that, like a line.
 */
const STRUT_SNAP_DEGREES = 4;

export function snapStrutEnd(ax: number, ay: number, bx: number, by: number, shift: boolean): { x: number; y: number } {
	if (shift) return snapSegmentEnd(ax, ay, bx, by);
	const angle = Math.atan2(by - ay, bx - ax);
	const quarter = Math.PI / 2;
	const nearest = Math.round(angle / quarter) * quarter;
	if (Math.abs(angle - nearest) > (STRUT_SNAP_DEGREES * Math.PI) / 180) return { x: roundUnit(bx), y: roundUnit(by) };
	const length = Math.hypot(bx - ax, by - ay);
	return { x: roundUnit(ax + Math.cos(nearest) * length), y: roundUnit(ay + Math.sin(nearest) * length) };
}

/** The four corners of a strut run's band, flat [x0, y0, …], going round. */
export function strutOutline(strut: Pick<StrutMarkup, 'x1' | 'y1' | 'x2' | 'y2' | 'thickness'>): number[] {
	const length = Math.hypot(strut.x2 - strut.x1, strut.y2 - strut.y1);
	// A zero-length run (mid-drag) still has a direction so it draws as a sliver, not NaN.
	const ux = length > 0 ? (strut.x2 - strut.x1) / length : 1;
	const uy = length > 0 ? (strut.y2 - strut.y1) / length : 0;
	const half = strut.thickness / 2;
	const nx = -uy * half;
	const ny = ux * half;
	return [
		strut.x1 + nx, strut.y1 + ny,
		strut.x2 + nx, strut.y2 + ny,
		strut.x2 - nx, strut.y2 - ny,
		strut.x1 - nx, strut.y1 - ny,
	].map(roundUnit);
}

/** Shift while drawing a rectangle or ellipse: keep it square / round. */
export function squareBoxEnd(ax: number, ay: number, bx: number, by: number): { x: number; y: number } {
	const size = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
	return { x: roundUnit(ax + Math.sign(bx - ax || 1) * size), y: roundUnit(ay + Math.sign(by - ay || 1) * size) };
}

// ── Revision clouds ─────────────────────────────────────────────────────────

export function rectCloudPoints(box: MarkupBounds): number[] {
	const right = roundUnit(box.x + box.w);
	const bottom = roundUnit(box.y + box.h);
	return [box.x, box.y, right, box.y, right, bottom, box.x, bottom];
}

/** Shoelace area. With y pointing down, positive means the corners go clockwise on screen. */
function signedArea(points: readonly number[]): number {
	const count = Math.floor(points.length / 2);
	let area = 0;
	for (let index = 0; index < count; index += 1) {
		const next = (index + 1) % count;
		area += points[index * 2] * points[next * 2 + 1] - points[next * 2] * points[index * 2 + 1];
	}
	return area / 2;
}

/**
 * A freehand loop tidied into cloud corners: small wobbles smoothed out, corners closer together
 * than about one scallop merged, and the end dropped if it came back onto the start.
 */
export function tidyCloudPoints(points: readonly number[], arc: number): number[] {
	const simplified = simplifyPoints(points, arc * 0.35);
	const minGap = arc * 0.6;
	const kept: number[] = [];
	for (let index = 0; index + 1 < simplified.length; index += 2) {
		const count = kept.length / 2;
		if (count > 0 && Math.hypot(simplified[index] - kept[kept.length - 2], simplified[index + 1] - kept[kept.length - 1]) < minGap) continue;
		kept.push(roundUnit(simplified[index]), roundUnit(simplified[index + 1]));
	}
	while (kept.length >= 8 && Math.hypot(kept[kept.length - 2] - kept[0], kept[kept.length - 1] - kept[1]) < minGap) {
		kept.splice(kept.length - 2, 2);
	}
	return kept;
}

/**
 * The scalloped outline: each edge is split into bumps of about `arc` length, each bump an arc
 * that bulges outwards whichever way round the outline was drawn.
 */
export function cloudPath(points: readonly number[], arc: number): string {
	const count = Math.floor(points.length / 2);
	if (count < 2 || arc <= 0) return '';
	const sweep = signedArea(points) >= 0 ? 1 : 0;
	let path = `M${points[0]} ${points[1]}`;
	for (let index = 0; index < count; index += 1) {
		const next = (index + 1) % count;
		const ax = points[index * 2];
		const ay = points[index * 2 + 1];
		const bx = points[next * 2];
		const by = points[next * 2 + 1];
		const length = Math.hypot(bx - ax, by - ay);
		if (length === 0) continue;
		const bumps = Math.max(1, Math.round(length / arc));
		const radius = roundUnit((length / bumps) * 0.6);
		for (let bump = 1; bump <= bumps; bump += 1) {
			path += `A${radius} ${radius} 0 0 ${sweep} ${roundUnit(ax + ((bx - ax) * bump) / bumps)} ${roundUnit(ay + ((by - ay) * bump) / bumps)}`;
		}
	}
	return `${path}Z`;
}

function pointInPolygon(points: readonly number[], px: number, py: number): boolean {
	const count = Math.floor(points.length / 2);
	let inside = false;
	for (let index = 0, previous = count - 1; index < count; previous = index, index += 1) {
		const xi = points[index * 2];
		const yi = points[index * 2 + 1];
		const xj = points[previous * 2];
		const yj = points[previous * 2 + 1];
		if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

// ── Callouts ────────────────────────────────────────────────────────────────

/** Where the leader leaves the box: the point on the box nearest the tip. Null when the tip is inside. */
export function calloutAnchor(callout: Pick<CalloutMarkup, 'tipX' | 'tipY' | 'x' | 'y' | 'w' | 'h'>): { x: number; y: number } | null {
	const x = Math.max(callout.x, Math.min(callout.tipX, callout.x + callout.w));
	const y = Math.max(callout.y, Math.min(callout.tipY, callout.y + callout.h));
	if (x === callout.tipX && y === callout.tipY) return null;
	return { x, y };
}

/** Line width of a callout's border and leader, in step with its text size. */
export function calloutStrokeWidth(fontSize: number): number {
	return roundUnit(Math.max(1, fontSize * 0.09));
}

export function moveCalloutBox(callout: CalloutMarkup, dx: number, dy: number): CalloutMarkup {
	return { ...callout, x: roundUnit(callout.x + dx), y: roundUnit(callout.y + dy) };
}

// ── Stamps ──────────────────────────────────────────────────────────────────

/** The big line of a stamp: "RFI #1234", the custom wording, or just the stamp's word. */
export function stampMainText(stamp: Pick<StampMarkup, 'stamp' | 'label' | 'text'>): string {
	const typed = stamp.text.trim();
	if (stamp.stamp === 'custom') return typed || stamp.label;
	if (stamp.stamp === 'rfi') return typed ? `${stamp.label} #${typed}` : stamp.label;
	return stamp.label;
}

/** Proportions of a stamp, all as shares of its height, so resizing scales it as one piece. */
export const STAMP_LAYOUT = {
	mainSize: 0.42,
	mainBaseline: 0.52,
	footerSize: 0.19,
	footerBaseline: 0.83,
	padX: 0.28,
	stroke: 0.055,
	radius: 0.12,
} as const;

// Rough glyph widths (as a share of font size) for bold capitals and the smaller mixed-case
// author line. Only used to size a new stamp's box; the SVG then fits the text to the box exactly.
const MAIN_GLYPH = 0.68;
const FOOTER_GLYPH = 0.54;

export function stampWidthFor(mainText: string, footerText: string, height: number): number {
	const main = Math.max(1, mainText.length) * MAIN_GLYPH * STAMP_LAYOUT.mainSize * height;
	const footer = footerText.length * FOOTER_GLYPH * STAMP_LAYOUT.footerSize * height;
	return roundUnit(Math.max(height * 1.6, Math.max(main, footer) + STAMP_LAYOUT.padX * 2 * height));
}

/** Which of the two lines sets the stamp's width (that one gets stretched to fit exactly). */
export function stampWidestLine(mainText: string, footerText: string): 'main' | 'footer' {
	const main = mainText.length * MAIN_GLYPH * STAMP_LAYOUT.mainSize;
	const footer = footerText.length * FOOTER_GLYPH * STAMP_LAYOUT.footerSize;
	return footer > main ? 'footer' : 'main';
}

/** A stamp resized to fit its wording, staying centred where it was. */
export function fitStampWidth(stamp: StampMarkup): StampMarkup {
	const w = stampWidthFor(stampMainText(stamp), markupFooterText(stamp.author, stamp.createdAt), stamp.h);
	return { ...stamp, x: roundUnit(stamp.x + (stamp.w - w) / 2), w };
}

/**
 * A quarter turn clockwise (Space, and the Rotate button). The box itself never moves; see
 * SymbolMarkup's own rotation comment. Something at 30° goes to 120°: it keeps its own angle.
 */
export function turnQuarter<T extends RotatableMarkup>(markup: T): T {
	return { ...markup, rotation: normalizeRotation(markupRotation(markup) + 90) };
}

// ── Author line (callouts and stamps) ───────────────────────────────────────

// Formatted in the reader's own locale when it's drawn, so a stamp reads "14 sept 2026" in Spain
// and "Sep 14, 2026" in the US.
const footerDateFormat = typeof Intl !== 'undefined'
	? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
	: null;

export function markupFooterText(author: MarkupAuthor | null | undefined, createdAt: number): string {
	const date = footerDateFormat && Number.isFinite(createdAt) ? footerDateFormat.format(new Date(createdAt)) : '';
	const name = author?.name.trim() ?? '';
	return name && date ? `${name} · ${date}` : name || date;
}

// ── Hit tests, bounds, moving and resizing ──────────────────────────────────

function polylineHit(points: readonly number[], closed: boolean, px: number, py: number, reach: number): boolean {
	const count = Math.floor(points.length / 2);
	if (count === 1) return Math.hypot(px - points[0], py - points[1]) <= reach;
	const edges = closed ? count : count - 1;
	for (let index = 0; index < edges; index += 1) {
		const next = (index + 1) % count;
		if (distanceToSegment(px, py, points[index * 2], points[index * 2 + 1], points[next * 2], points[next * 2 + 1]) <= reach) return true;
	}
	return false;
}

function insideBox(box: MarkupBounds, px: number, py: number, tolerance: number): boolean {
	return px >= box.x - tolerance && px <= box.x + box.w + tolerance && py >= box.y - tolerance && py <= box.y + box.h + tolerance;
}

/** Is (px, py) on this markup, within `tolerance` page units of its stroke? Used by the eraser. */
export function hitTestMarkup(markup: Markup, pageX: number, pageY: number, tolerance: number): boolean {
	const reach = tolerance + markup.width / 2;
	// A turned box is tested in its own frame, where every test below is the upright one it always was.
	const { x: px, y: py } = toBoxFrame(markup, pageX, pageY);
	switch (markup.kind) {
		case 'ink': {
			// A filled polygon is solid, like a filled box.
			const closed = isPolygon(markup);
			if (closed && markupFill(markup) && pointInPolygon(markup.points, px, py)) return true;
			return polylineHit(markup.points, closed, px, py, reach);
		}
		case 'line':
		case 'arrow':
		case 'move':
			return distanceToSegment(px, py, markup.x1, markup.y1, markup.x2, markup.y2) <= reach
				|| (markup.kind === 'move' && Math.hypot(px - markup.x1, py - markup.y1) <= moveMarkerRadius(markup.width) + reach);
		case 'strut':
			// Solid, like a stamp: anywhere on the band counts, it's often only a few units across.
			return distanceToSegment(px, py, markup.x1, markup.y1, markup.x2, markup.y2) <= reach + markup.thickness / 2;
		case 'rect': {
			// Rails are their two rails (and the transformer over them), not a box: a tap between them
			// reaches the rungs.
			if (isRailsMarkup(markup)) return railsHit(markup, px, py, reach);
			// A triangle or diamond is its own outline, not its box's. (Rounded corners stay on the
			// square test: the corner is at most a few units in, well inside an eraser's reach.)
			const shape = markupBoxShape(markup);
			if (shape) {
				const corners = boxShapePoints(markup, shape);
				if (markupFill(markup) && pointInPolygon(corners, px, py)) return true;
				return polylineHit(corners, true, px, py, reach);
			}
			const { x, y, w, h } = markup;
			// Filled, it's solid: anywhere inside counts, for picking it and for erasing it.
			if (markupFill(markup) && insideBox(markup, px, py, 0)) return true;
			return distanceToSegment(px, py, x, y, x + w, y) <= reach
				|| distanceToSegment(px, py, x + w, y, x + w, y + h) <= reach
				|| distanceToSegment(px, py, x + w, y + h, x, y + h) <= reach
				|| distanceToSegment(px, py, x, y + h, x, y) <= reach;
		}
		case 'ellipse': {
			const rx = markup.w / 2;
			const ry = markup.h / 2;
			const cx = markup.x + rx;
			const cy = markup.y + ry;
			if (rx <= 0 || ry <= 0) return distanceToSegment(px, py, markup.x, markup.y, markup.x + markup.w, markup.y + markup.h) <= reach;
			// Close enough for an eraser: how far off the unit circle the point is, scaled back up.
			const radial = Math.hypot((px - cx) / rx, (py - cy) / ry);
			if (radial <= 1 && markupFill(markup)) return true;
			return Math.abs(radial - 1) * Math.min(rx, ry) <= reach;
		}
		case 'cloud':
			// The scallops wander a little either side of the corner-to-corner edges.
			return polylineHit(markup.points, true, px, py, reach + markup.arc * CLOUD_BULGE);
		case 'measure':
			return polylineHit(markup.points, markup.mode === 'area', px, py, reach);
		case 'callout': {
			// The box is solid; the leader is a line.
			if (insideBox(markup, px, py, tolerance)) return true;
			const anchor = calloutAnchor(markup);
			return Boolean(anchor && distanceToSegment(px, py, anchor.x, anchor.y, markup.tipX, markup.tipY) <= reach);
		}
		case 'comment':
			// Pins are drawn at a fixed screen size; tolerance is already in screen-sized units, so a
			// couple of tolerances covers the pin.
			return Math.hypot(px - markup.x, py - markup.y) <= tolerance * 2;
		case 'text':
		case 'stamp':
		case 'symbol':
			// Solid: anywhere on the box counts.
			return insideBox(markup, px, py, tolerance);
		default:
			return false;
	}
}

function pointExtents(points: readonly number[]): MarkupBounds {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let index = 0; index + 1 < points.length; index += 2) {
		minX = Math.min(minX, points[index]);
		maxX = Math.max(maxX, points[index]);
		minY = Math.min(minY, points[index + 1]);
		maxY = Math.max(maxY, points[index + 1]);
	}
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function padBounds(box: MarkupBounds, pad: number): MarkupBounds {
	return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
}

/** The box a markup occupies, including its stroke. */
export function markupBounds(markup: Markup): MarkupBounds {
	switch (markup.kind) {
		case 'ink':
		case 'measure':
			return padBounds(pointExtents(markup.points), markup.width / 2);
		case 'line':
		case 'arrow':
		case 'move': {
			const box = normalizeBox(markup.x1, markup.y1, markup.x2, markup.y2);
			const pad = markup.kind === 'line'
				? markup.width / 2
				: Math.max(markup.width * 2.5, 5, markup.kind === 'move' ? moveMarkerRadius(markup.width) + markup.width : 0);
			return padBounds(box, pad);
		}
		case 'cloud':
			return padBounds(pointExtents(markup.points), markup.arc * CLOUD_BULGE + markup.width / 2);
		case 'strut':
			return padBounds(pointExtents(strutOutline(markup)), markup.width / 2);
		case 'comment':
			return { x: markup.x, y: markup.y, w: 0, h: 0 };
		case 'callout': {
			const left = Math.min(markup.x, markup.tipX);
			const top = Math.min(markup.y, markup.tipY);
			const right = Math.max(markup.x + markup.w, markup.tipX);
			const bottom = Math.max(markup.y + markup.h, markup.tipY);
			return { x: left, y: top, w: right - left, h: bottom - top };
		}
		default: {
			// Turned, it covers the page box round its four turned corners: what a move is kept on the
			// page by, a marquee catches, and a thumbnail is cropped to.
			if (!markupRotation(markup)) return { x: markup.x, y: markup.y, w: markup.w, h: markup.h };
			const { x, y, w, h } = markup;
			return pointExtents([[x, y], [x + w, y], [x + w, y + h], [x, y + h]].flatMap(([cornerX, cornerY]) => {
				const corner = fromBoxFrame(markup, cornerX, cornerY);
				return [corner.x, corner.y];
			}));
		}
	}
}

/** The unturned box a turned markup is drawn in, and its angle; null for markup that doesn't turn. */
export function turnedBox(markup: Markup): { box: MarkupBounds; rotation: number } | null {
	if (!isRotatable(markup)) return null;
	return { box: { x: markup.x, y: markup.y, w: markup.w, h: markup.h }, rotation: markupRotation(markup) };
}

/**
 * The markup under a tap, topmost first. Strokes and solid boxes (text, callouts, stamps) are
 * checked before the insides of outlines, so an arrow drawn inside a big cloud can still be
 * picked instead of the cloud.
 */
export function pickMarkup(items: readonly Markup[], px: number, py: number, tolerance: number): Markup | null {
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (!hitTestMarkup(item, px, py, tolerance)) continue;
		// A filled shape is hit anywhere inside it. A smaller shape drawn over it, whose middle
		// you're in, is still what you were reaching for (its own edge would have been hit first).
		const area = markupFill(item) ? enclosedAreaAt(item, px, py) : null;
		return area === null ? item : innermostAt(items, index + 1, px, py, area) ?? item;
	}
	// Nothing hit directly: the inside of an open shape. The smallest one you're in wins, so a small
	// box inside a big one picks the small one whichever was drawn first (his report: with the big
	// one picked, the small one inside it couldn't be).
	return innermostAt(items, 0, px, py, Infinity);
}

/**
 * How much page an enclosing shape covers (box, ellipse, triangle, diamond, polygon, cloud,
 * measured area), when (px, py) is inside it. Null when it isn't, or the markup encloses nothing.
 * Rails don't: between them is the ladder's rungs.
 */
function enclosedAreaAt(item: Markup, px: number, py: number): number | null {
	switch (item.kind) {
		case 'rect':
			if (isRailsMarkup(item) || !insideShape(item, px, py)) return null;
			return item.w * item.h * (markupBoxShape(item) ? 0.5 : 1);
		case 'ellipse': {
			// The ellipse's box, not the ellipse: grabbing near a corner of a round shape still works.
			const local = toBoxFrame(item, px, py);
			return insideBox(item, local.x, local.y, 0) ? item.w * item.h * (Math.PI / 4) : null;
		}
		case 'ink':
			return isPolygon(item) && pointInPolygon(item.points, px, py) ? Math.abs(signedArea(item.points)) : null;
		case 'cloud':
			return pointInPolygon(item.points, px, py) ? Math.abs(signedArea(item.points)) : null;
		case 'measure':
			return item.mode === 'area' && pointInPolygon(item.points, px, py) ? Math.abs(signedArea(item.points)) : null;
		default:
			return null;
	}
}

/**
 * Going down from the top of `items` to index `from`, the smallest enclosing shape (px, py) is
 * inside, if it's smaller than `than`. A filled one hides everything under it, so the look stops there.
 */
function innermostAt(items: readonly Markup[], from: number, px: number, py: number, than: number): Markup | null {
	let best: Markup | null = null;
	let bestArea = than;
	for (let index = items.length - 1; index >= from; index -= 1) {
		const item = items[index];
		const area = enclosedAreaAt(item, px, py);
		if (area === null) continue;
		if (area < bestArea) {
			best = item;
			bestArea = area;
		}
		if (markupFill(item)) break;
	}
	return best;
}

/** Is (px, py) inside this shape (box, ellipse, triangle, diamond, polygon), turned or not? Edges count as inside. */
function insideShape(item: FillableMarkup, px: number, py: number): boolean {
	if (item.kind === 'ink') return isPolygon(item) && pointInPolygon(item.points, px, py);
	const local = toBoxFrame(item, px, py);
	// A symbol with a body (a pilot lamp) fills from anywhere in its box: the lens is most of it.
	if (item.kind === 'symbol') return insideBox(item, local.x, local.y, 0);
	const shape = markupBoxShape(item);
	if (shape) return pointInPolygon(boxShapePoints(item, shape), local.x, local.y);
	if (item.kind === 'rect') return insideBox(item, local.x, local.y, 0);
	const rx = item.w / 2;
	const ry = item.h / 2;
	if (rx <= 0 || ry <= 0) return false;
	const dx = (local.x - (item.x + rx)) / rx;
	const dy = (local.y - (item.y + ry)) / ry;
	return dx * dx + dy * dy <= 1;
}

/**
 * The fill bucket's target at (px, py): the innermost fillable shape you can SEE there (a box,
 * ellipse, triangle, diamond or polygon; a polyline is open, so it holds nothing). `items` is one
 * page's markup, bottom first (compareMarkupStack). Going down from the top, a filled shape hides
 * everything under it, so the search stops at the first one; of the shapes above that point, the
 * smallest wins. So a small box inside a big one fills the small one whichever was drawn first,
 * and a box hidden under a filled one can't be reached. Null: the tap is on empty page.
 */
export function pickFillTarget(items: readonly Markup[], px: number, py: number): FillableMarkup | null {
	let best: FillableMarkup | null = null;
	let bestArea = Infinity;
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (!isFillableMarkup(item) || !insideShape(item, px, py)) continue;
		const area = item.kind === 'ink'
			? Math.abs(signedArea(item.points))
			: item.w * item.h * (item.kind === 'ellipse' ? Math.PI / 4 : markupBoxShape(item) ? 0.5 : 1);
		if (area < bestArea) {
			best = item;
			bestArea = area;
		}
		if (markupFill(item)) break;
	}
	return best;
}

const shiftPoints = (points: readonly number[], dx: number, dy: number): number[] => (
	points.map((value, index) => roundUnit(value + (index % 2 === 0 ? dx : dy)))
);

export function translateMarkup<T extends Markup>(markup: T, dx: number, dy: number): T {
	switch (markup.kind) {
		case 'ink':
		case 'cloud':
		case 'measure':
			return { ...markup, points: shiftPoints(markup.points, dx, dy) };
		case 'line':
		case 'arrow':
		case 'move':
		case 'strut':
			return { ...markup, x1: roundUnit(markup.x1 + dx), y1: roundUnit(markup.y1 + dy), x2: roundUnit(markup.x2 + dx), y2: roundUnit(markup.y2 + dy) };
		case 'callout':
			return { ...markup, tipX: roundUnit(markup.tipX + dx), tipY: roundUnit(markup.tipY + dy), x: roundUnit(markup.x + dx), y: roundUnit(markup.y + dy) };
		default:
			return { ...markup, x: roundUnit(markup.x + dx), y: roundUnit(markup.y + dy) };
	}
}

function cornerHandles(box: MarkupBounds): Array<{ handle: MarkupHandle; x: number; y: number }> {
	return [
		{ handle: 'nw', x: box.x, y: box.y },
		{ handle: 'ne', x: box.x + box.w, y: box.y },
		{ handle: 'sw', x: box.x, y: box.y + box.h },
		{ handle: 'se', x: box.x + box.w, y: box.y + box.h },
	];
}

/**
 * Where the drag handles sit for a selected markup, in page space. `unitsPerPx` sizes the
 * rotate handle's offset from the box so it sits a constant distance away on screen at any zoom
 * — the same reasoning MarkupSelectionLayer already applies to the handle circles themselves.
 */
/**
 * Trim a move so what's being moved stays on the page.
 *
 * Markup outside the page box is gone in every sense that matters: the SVG layer clips it, so it's
 * invisible; the page navigator can't show it; and exportMarkupPdf draws it outside the media box,
 * so it never prints. Dragging something off the left edge used to lose it with no way to know it
 * was ever there. Placement has always clamped new text, stamps, callouts and symbols into the
 * page — this is the same rule for moving them.
 *
 * Takes the bounding box of everything being moved, so a group is trimmed as a unit and keeps its
 * internal arrangement instead of every member piling up against the edge separately.
 *
 * A box BIGGER than the page in an axis can't sit inside it, so the rule inverts for that axis: it
 * may slide within its own overhang, but never far enough to uncover an edge of the page. That case
 * is real, not theoretical — markupBounds pads an ink stroke by half its width, so a thick
 * highlighter drawn margin to margin is already a hair wider than the sheet, and pinning it to the
 * left on every nudge would be its own bug report.
 */
export function clampMoveToPage(
	bounds: MarkupBounds,
	dx: number,
	dy: number,
	pageWidth: number,
	pageHeight: number,
): { dx: number; dy: number } {
	// When the box fits, these are (min, max) and the move is held inside the page. When it doesn't,
	// they come back swapped, and ordering them turns the same two numbers into "keep covering the
	// page" instead. Same arithmetic, both cases, no branch.
	const edgeDx = [-bounds.x, pageWidth - (bounds.x + bounds.w)];
	const edgeDy = [-bounds.y, pageHeight - (bounds.y + bounds.h)];
	const lowDx = Math.min(edgeDx[0], edgeDx[1]);
	const highDx = Math.max(edgeDx[0], edgeDx[1]);
	const lowDy = Math.min(edgeDy[0], edgeDy[1]);
	const highDy = Math.max(edgeDy[0], edgeDy[1]);
	return {
		dx: Math.max(lowDx, Math.min(highDx, dx)),
		dy: Math.max(lowDy, Math.min(highDy, dy)),
	};
}

/**
 * Does this markup fall inside a marquee? Tested against its bounding box, and touching counts —
 * you should not have to fully enclose a long diagonal arrow to catch it, and requiring full
 * containment makes selecting anything ink-shaped a game of patience.
 */
export function markupIntersectsRect(markup: Markup, rect: MarkupBounds): boolean {
	const bounds = markupBounds(markup);
	return bounds.x <= rect.x + rect.w
		&& bounds.x + bounds.w >= rect.x
		&& bounds.y <= rect.y + rect.h
		&& bounds.y + bounds.h >= rect.y;
}

/** The box enclosing several markups, for drawing one outline round a multi-selection. */
export function markupsBounds(markups: readonly Markup[]): MarkupBounds | null {
	if (markups.length === 0) return null;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const markup of markups) {
		const bounds = markupBounds(markup);
		minX = Math.min(minX, bounds.x);
		minY = Math.min(minY, bounds.y);
		maxX = Math.max(maxX, bounds.x + bounds.w);
		maxY = Math.max(maxY, bounds.y + bounds.h);
	}
	return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Where a turned box's rotate handle sits on its own stalk: above the middle of its top edge. */
export function rotateHandleStalk(markup: RotatableMarkup, unitsPerPx: number, gap = 0): { from: { x: number; y: number }; to: { x: number; y: number } } {
	const cx = markup.x + markup.w / 2;
	return {
		from: fromBoxFrame(markup, cx, markup.y - gap),
		to: fromBoxFrame(markup, cx, markup.y - ROTATE_HANDLE_OFFSET_PX * unitsPerPx),
	};
}

export function markupHandles(markup: Markup, unitsPerPx = 1): Array<{ handle: MarkupHandle; x: number; y: number }> {
	switch (markup.kind) {
		case 'rect':
		case 'ellipse':
		case 'symbol':
		case 'text': {
			// Laid out on the upright box, then turned with it: the handles always sit on its own corners
			// (a text box's own sides), and the rotate handle always points the way its top does.
			const { x, y, w, h } = markup;
			const local: Array<{ handle: MarkupHandle; x: number; y: number }> = markup.kind === 'text'
				? [
					{ handle: 'w', x, y: y + h / 2 },
					{ handle: 'e', x: x + w, y: y + h / 2 },
				]
				: [
					{ handle: 'nw', x, y },
					{ handle: 'ne', x: x + w, y },
					{ handle: 'sw', x, y: y + h },
					{ handle: 'se', x: x + w, y: y + h },
				];
			const turned = local.map((handle) => ({ handle: handle.handle, ...fromBoxFrame(markup, handle.x, handle.y) }));
			// Rails don't turn: just the corners, which lengthen and widen the pair.
			if (isRailsMarkup(markup)) return turned;
			return [...turned, { handle: 'rotate', ...rotateHandleStalk(markup, unitsPerPx).to }];
		}
		case 'line':
		case 'arrow':
		case 'move':
		case 'strut':
			return [
				{ handle: 'start', x: markup.x1, y: markup.y1 },
				{ handle: 'end', x: markup.x2, y: markup.y2 },
			];
		case 'callout':
			return [
				{ handle: 'tip', x: markup.tipX, y: markup.tipY },
				{ handle: 'w', x: markup.x, y: markup.y + markup.h / 2 },
				{ handle: 'e', x: markup.x + markup.w, y: markup.y + markup.h / 2 },
			];
		case 'ink':
			// A wire is edited by its two ends, which attach to terminals; its corners follow from them
			// (wires.ts). Checked by its field rather than through wires.ts, which imports this file.
			if (isStraightInk(markup) && markup.wire && markup.points.length >= 4) {
				const n = markup.points.length;
				return [
					{ handle: 'start', x: markup.points[0], y: markup.points[1] },
					{ handle: 'end', x: markup.points[n - 2], y: markup.points[n - 1] },
				];
			}
			// A polygon or polyline is edited a corner at a time; a freehand stroke is stretched as a whole.
			return isStraightInk(markup) ? vertexHandles(markup.points) : cornerHandles(pointExtents(markup.points));
		case 'cloud':
			return cornerHandles(pointExtents(markup.points));
		case 'measure':
			// Every point can be dragged, so a measurement can be nudged onto the exact corner.
			return vertexHandles(markup.points);
		case 'comment':
			// Pins are dragged, not resized.
			return [];
		default:
			return cornerHandles(markupBounds(markup));
	}
}

function vertexHandles(points: readonly number[]): Array<{ handle: MarkupHandle; x: number; y: number }> {
	const handles: Array<{ handle: MarkupHandle; x: number; y: number }> = [];
	for (let index = 0; index + 1 < points.length; index += 2) {
		handles.push({ handle: `v${index / 2}`, x: points[index], y: points[index + 1] });
	}
	return handles;
}

/**
 * The points with one of them (handle `v3` is the fourth) dragged to (px, py). Shift keeps it at a
 * 45° step from its neighbour. Null for a handle that isn't one of the points.
 */
function moveVertex(points: readonly number[], handle: MarkupHandle, px: number, py: number, shift: boolean): number[] | null {
	if (typeof handle !== 'string' || handle.charAt(0) !== 'v') return null;
	const index = Number(handle.slice(1));
	const count = points.length / 2;
	if (!Number.isInteger(index) || index < 0 || index >= count) return null;
	const neighbour = index > 0 ? index - 1 : 1;
	const point = shift && count > 1
		? snapSegmentEnd(points[neighbour * 2], points[neighbour * 2 + 1], px, py)
		: { x: roundUnit(px), y: roundUnit(py) };
	const next = points.slice();
	next[index * 2] = point.x;
	next[index * 2 + 1] = point.y;
	return next;
}

/** Stretch a set of points by dragging one corner of their extents, the opposite corner staying put. */
function scalePointsFromCorner(points: readonly number[], handle: MarkupHandle, px: number, py: number, uniform: boolean): number[] {
	const box = pointExtents(points);
	const left = handle === 'nw' || handle === 'sw';
	const top = handle === 'nw' || handle === 'ne';
	const anchorX = left ? box.x + box.w : box.x;
	const anchorY = top ? box.y + box.h : box.y;
	const cornerX = left ? box.x : box.x + box.w;
	const cornerY = top ? box.y : box.y + box.h;
	let scaleX = box.w > 0.5 ? (px - anchorX) / (cornerX - anchorX) : 1;
	let scaleY = box.h > 0.5 ? (py - anchorY) / (cornerY - anchorY) : 1;
	if (uniform) {
		const size = Math.max(Math.abs(scaleX), Math.abs(scaleY));
		scaleX = Math.sign(scaleX || 1) * size;
		scaleY = Math.sign(scaleY || 1) * size;
	}
	return points.map((value, index) => (index % 2 === 0
		? roundUnit(anchorX + (value - anchorX) * scaleX)
		: roundUnit(anchorY + (value - anchorY) * scaleY)));
}

/** Which sides of the box a handle is on: -1 left/top, 1 right/bottom, 0 the middle. */
const HANDLE_SIDES: Readonly<Record<string, readonly [number, number]>> = {
	nw: [-1, -1],
	ne: [1, -1],
	sw: [-1, 1],
	se: [1, 1],
	w: [-1, 0],
	e: [1, 0],
};

/**
 * A (possibly turned) box with one handle dragged to (px, py), the opposite corner or side staying
 * exactly where it is on the page.
 *
 * A turned box is drawn turned about its centre, and resizing moves the centre, so resizing the
 * stored box the upright way would swing the opposite corner round on every drag. Instead: find
 * that corner on the page (the anchor), read the drag along the box's own axes from there, and put
 * the new box back so its anchor lands on the same spot. Upright, this is the plain resize it
 * always was.
 *
 * `reach` turns the drag (dx, dy along the box's own axes, from the anchor) into how far the box
 * now reaches from its anchor, signed: negative means it flipped past it. A side handle (w, e)
 * leaves the height alone.
 */
function resizeBoxFromAnchor(
	markup: Markup & MarkupBounds,
	handle: MarkupHandle,
	px: number,
	py: number,
	reach: (dx: number, dy: number, sideX: number, sideY: number) => { x: number; y: number },
): MarkupBounds | null {
	const sides = HANDLE_SIDES[handle];
	if (!sides) return null;
	const [sideX, sideY] = sides;
	const turn = markupRotation(markup);
	const anchor = fromBoxFrame(markup, markup.x + markup.w / 2 - (sideX * markup.w) / 2, markup.y + markup.h / 2 - (sideY * markup.h) / 2);
	const along = rotatePoint(px, py, anchor.x, anchor.y, -turn);
	const next = reach(along.x - anchor.x, along.y - anchor.y, sideX, sideY);
	const w = sideX ? Math.abs(next.x) : markup.w;
	const h = sideY ? Math.abs(next.y) : markup.h;
	const centre = rotatePoint(anchor.x + (sideX ? next.x / 2 : 0), anchor.y + (sideY ? next.y / 2 : 0), anchor.x, anchor.y, turn);
	return { x: roundUnit(centre.x - w / 2), y: roundUnit(centre.y - h / 2), w: roundUnit(w), h: roundUnit(h) };
}

/**
 * A turned box given a new height with its top-left corner staying put on the page: a text box
 * re-measured after typing. Its editor grows downwards from that corner, so saving the new height
 * the plain way would nudge the whole box sideways the moment typing stops.
 */
export function withHeightKeepingTopLeft<T extends RotatableMarkup>(markup: T, h: number): T {
	if (!markupRotation(markup)) return { ...markup, h };
	const corner = fromBoxFrame(markup, markup.x, markup.y);
	const centre = rotatePoint(corner.x + markup.w / 2, corner.y + h / 2, corner.x, corner.y, markupRotation(markup));
	return { ...markup, x: roundUnit(centre.x - markup.w / 2), y: roundUnit(centre.y - h / 2), h };
}

function resizeTextWidth<T extends { x: number; w: number }>(original: T, handle: MarkupHandle, px: number): T {
	const right = original.x + original.w;
	if (handle === 'w') {
		const x = Math.min(px, right - MIN_TEXT_WIDTH);
		return { ...original, x: roundUnit(x), w: roundUnit(right - x) };
	}
	return { ...original, w: roundUnit(Math.max(MIN_TEXT_WIDTH, px - original.x)) };
}

/** A markup with one of its handles dragged to (px, py). Shift keeps angles at 45° and boxes square. */
export function resizeMarkup(original: Markup, handle: MarkupHandle, px: number, py: number, shift: boolean): Markup {
	if (handle === 'rotate') {
		// Drag it round like a clock hand: it points wherever the pointer is from the centre.
		if (!isRotatable(original)) return original;
		const angle = angleFromCentre(original.x + original.w / 2, original.y + original.h / 2, px, py);
		return { ...original, rotation: snapRotation(angle, shift) };
	}
	switch (original.kind) {
		case 'line':
		case 'arrow':
		case 'move': {
			if (handle === 'start') {
				const point = shift ? snapSegmentEnd(original.x2, original.y2, px, py) : { x: roundUnit(px), y: roundUnit(py) };
				return { ...original, x1: point.x, y1: point.y };
			}
			const point = shift ? snapSegmentEnd(original.x1, original.y1, px, py) : { x: roundUnit(px), y: roundUnit(py) };
			return { ...original, x2: point.x, y2: point.y };
		}
		case 'strut': {
			// Stretched by its ends, same as it was drawn: thickness stays, level and plumb still snap.
			if (handle === 'start') {
				const point = snapStrutEnd(original.x2, original.y2, px, py, shift);
				return { ...original, x1: point.x, y1: point.y };
			}
			const point = snapStrutEnd(original.x1, original.y1, px, py, shift);
			return { ...original, x2: point.x, y2: point.y };
		}
		case 'text': {
			// Wider or narrower along its own line; it never flips.
			const box = resizeBoxFromAnchor(original, handle, px, py, (dx, _dy, sideX) => ({ x: sideX * Math.max(MIN_TEXT_WIDTH, sideX * dx), y: 0 }));
			return box ? { ...original, ...box } : original;
		}
		case 'callout':
			if (handle === 'tip') return { ...original, tipX: roundUnit(px), tipY: roundUnit(py) };
			return resizeTextWidth(original, handle, px);
		case 'rect':
		case 'ellipse': {
			// Free to flip past the opposite corner; Shift keeps it square (round).
			const box = resizeBoxFromAnchor(original, handle, px, py, (dx, dy) => {
				if (!shift) return { x: dx, y: dy };
				const size = Math.max(Math.abs(dx), Math.abs(dy));
				return { x: Math.sign(dx || 1) * size, y: Math.sign(dy || 1) * size };
			});
			return box ? { ...original, ...box } : original;
		}
		case 'ink': {
			// A polygon or polyline moves the corner you dragged.
			if (isStraightInk(original)) {
				const points = moveVertex(original.points, handle, px, py, shift);
				return points ? { ...original, points } : original;
			}
			// Scale the stroke from the opposite corner, so a sketch can be stretched to fit.
			return { ...original, points: scalePointsFromCorner(original.points, handle, px, py, shift) };
		}
		case 'cloud':
			return { ...original, points: scalePointsFromCorner(original.points, handle, px, py, shift) } satisfies CloudMarkup;
		case 'measure': {
			const points = moveVertex(original.points, handle, px, py, shift);
			return points ? { ...original, points } : original;
		}
		case 'symbol':
		case 'stamp': {
			// Stamps and symbols keep their proportions: wording has to keep fitting, and a squashed
			// receptacle stops looking like one. They grow on the handle's side and never flip.
			const box = resizeBoxFromAnchor(original, handle, px, py, (dx, dy, sideX, sideY) => {
				const scale = Math.max(Math.abs(dx) / original.w, Math.abs(dy) / original.h, MIN_STAMP_HEIGHT / original.h);
				return { x: sideX * original.w * scale, y: sideY * original.h * scale };
			});
			return box ? { ...original, ...box } : original;
		}
		default:
			return original;
	}
}
