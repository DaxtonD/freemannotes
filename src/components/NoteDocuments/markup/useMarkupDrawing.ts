import React from 'react';
import {
	calloutStrokeWidth,
	hitTestMarkup,
	markupFooterText,
	clampMoveToPage,
	markupBounds,
	markupHandles,
	markupIntersectsRect,
	markupsBounds,
	moveCalloutBox,
	normalizeBox,
	pickFillTarget,
	pickMarkup,
	rectCloudPoints,
	resizeMarkup,
	roundUnit,
	simplifyPoints,
	snapSegmentEnd,
	snapStrutEnd,
	squareBoxEnd,
	stampMainText,
	stampWidthFor,
	tidyCloudPoints,
	translateMarkup,
	type MarkupHandle,
	toBoxFrame,
} from './markupGeometry';
import { canTurnQuarter, turnSelectionQuarter } from './markupTurn';
import type { CloudShape } from './markupPrefs';
import type { MarkupDraftStore } from './markupStore';
import { BOX_STROKE_INCHES, pageUnitsPerRealInch, symbolById } from './markupSymbols';
import { newSymbolLabel } from './symbolLabels';
import { routeWires } from './wireRouting';
import { dragWireEnd, isWire, routeForDrag, snapWireEnd, wireRoutePoints, wireWidthFor, type WireSnap } from './wires';
import {
	compareMarkupStack,
	createMarkupId,
	isPointShape,
	isRailsMarkup,
	markupFill,
	stampDefinition,
	TEXT_PADDING_UNITS,
	type CalloutMarkup,
	type CommentMarkup,
	type Markup,
	type MarkupAuthor,
	type LineStyle,
	type MeasureMarkup,
	type MarkupTool,
	type PageScale,
	type ShapeKind,
	type StampMarkup,
	type StampPreset,
	type StrutMarkup,
	type SymbolMarkup,
	type TextMarkup,
	type TypedMarkup,
	type WireInfo,
} from './markupTypes';

// Turning pointer input into markup, without breaking the viewer's own navigation:
//
// - Touch: one finger draws. A second finger landing cancels the stroke and the viewer's pinch
//   handler takes over, so pinch-zoom and two-finger panning keep working mid-markup.
// - Stylus: once a pen has been used, the pen draws and a finger pans, so a palm or a finger
//   resting on the tablet never leaves stray ink.
// - Mouse: left button draws. Hold Space, or use the middle button, to drag the page instead
//   (that's handled by the viewer's grab-to-pan, which steps aside for the left button here).
// - Select: tap picks a markup, drag moves it, the round handles resize it, double-tap edits text.
//   Pressing empty page deselects and pans, so the select tool doubles as the "hand".
//   Dragging a callout's box moves just the box (the arrow keeps pointing at its spot); dragging
//   its arrow moves the whole callout.
// - Callout: press on the thing, drag out to where the note goes. A plain tap puts the note up
//   and to the right.
// - Stamp and text: tap where it goes.
//
// Shapes in progress (and markups being moved or resized) go to a tiny external store rather
// than React state, so dragging only re-renders one small layer, not the whole page stack.

const NO_IDS: ReadonlySet<string> = new Set();
// Pointer samples closer than this (in screen pixels) add nothing to a stroke.
const MIN_SAMPLE_PX = 0.75;
// Below this size (screen pixels) a line or box is a slip, not a markup.
const MIN_SHAPE_PX = 4;
const ERASER_RADIUS_PX = 10;
const INK_SIMPLIFY_PX = 0.35;
const SELECT_TOLERANCE_PX = 8;
// Fingers are bigger than cursors.
const HANDLE_HIT_MOUSE_PX = 10;
const HANDLE_HIT_TOUCH_PX = 20;
/**
 * A finger inside a selected box only grabs a handle it's right on top of. A fingertip is wide, and
 * eight handles with a 20 px reach each cover most of a small shape: a drag meant to move it kept
 * resizing it instead. Inside the box means move; the handles' generous reach is for the outside.
 */
const HANDLE_DIRECT_TOUCH_PX = 7;
/** How close (screen pixels) a wire end has to come to a terminal, or a wire's middle, to attach. A fingertip gets more. */
const WIRE_REACH_MOUSE_PX = 12;
const WIRE_REACH_TOUCH_PX = 24;

/** Is the point inside a box-shaped markup's own (unturned) box? False for anything without one. */
function insideOwnBox(markup: Markup, px: number, py: number): boolean {
	if (!('x' in markup) || !('y' in markup) || !('w' in markup) || !('h' in markup)) return false;
	// Between selected rails is the ladder's rungs, not something to grab the rails by.
	if (isRailsMarkup(markup)) return false;
	const local = toBoxFrame(markup, px, py);
	return local.x >= markup.x && local.x <= markup.x + markup.w && local.y >= markup.y && local.y <= markup.y + markup.h;
}
const boundsArea = (bounds: { w: number; h: number }): number => bounds.w * bounds.h;
// A press that moves less than this is a tap (select), not a drag (move).
const DRAG_SLOP_PX = 4;
const DOUBLE_TAP_MS = 350;
// A tap-to-place press that moves further than this isn't a tap, so it doesn't place anything.
const TAP_MOVE_PX = 10;
// Placed with a tap, so one finger is free to scroll the page with these (see PdfViewer.module.css).
const TAP_TOOLS: ReadonlySet<MarkupTool> = new Set<MarkupTool>(['text', 'stamp', 'symbol', 'comment', 'path', 'area', 'bucket']);
// Path, area, polygon and polyline: a tap this close (screen pixels) to the last point, or an
// area's or polygon's first, finishes it.
const POLY_CLOSE_PX = 14;
// Select-tool panning with a finger keeps gliding after the finger lifts, like native scrolling.
const VELOCITY_WINDOW_MS = 100;
const MOMENTUM_MIN_START_PX_PER_MS = 0.15;
const MOMENTUM_STOP_PX_PER_MS = 0.02;
const MOMENTUM_DECAY_PER_16MS = 0.95;
// How long after a touch release the phone's follow-up click is cancelled (see suppressGhostClick).
const GHOST_CLICK_MS = 600;
const DEFAULT_TEXT_WIDTH_UNITS = 220;
const MIN_NEW_TEXT_WIDTH_UNITS = 60;
// Scallops, stamps and the callout offset are sized on screen when they're made, so they look
// right at whatever zoom you're working at, on a letter page or a 36-inch sheet.
const CLOUD_ARC_PX = 16;
const STAMP_HEIGHT_PX = 44;
const CALLOUT_OFFSET_PX = 40;
// Shorter than this, a callout press was a tap: the box goes to a default spot.
const CALLOUT_DRAG_PX = 12;
const DEFAULT_CALLOUT_WIDTH_UNITS = 160;
// On-screen size of the first symbol on a document; after that each new one matches the last used.
const SYMBOL_SIZE_PX = 32;
/** A schematic symbol's box (100 units wide) on screen at the zoom it's first placed at. */
const SCHEMATIC_SIZE_PX = 72;
// A box or strut on a sheet with no scale has no true size to go by, so a 4" box comes out at the
// symbol size above and the rest in proportion to it: a 16x16 is still four times a 4x4.
const UNSCALED_REFERENCE_INCHES = 4;
// A strut run put down with a tap instead of a drag: two feet of it, level, to stretch from there.
const STRUT_TAP_LENGTH_INCHES = 24;

type PageSize = { width: number; height: number };

/** Built a tap at a time: measured paths and areas, and the Shapes tool's polygons and polylines. */
type PolyTool = 'path' | 'area' | 'polygon' | 'polyline';

/** Areas and polygons are closed, so they need three points and finish on a tap at the first. */
const closesOnFirst = (tool: PolyTool): boolean => tool === 'area' || tool === 'polygon';

export type PagePoint = { host: HTMLElement; page: number; size: PageSize; x: number; y: number; unitsPerPx: number };

type Stroke = {
	pointerId: number;
	tool: MarkupTool;
	host: HTMLElement;
	page: number;
	size: PageSize;
	color: string;
	width: number;
	/** Rectangles and ellipses: what they're filled with (null: outline only). */
	fill: string | null;
	/** Pen, line, arrow, rectangle and ellipse: dashed or dotted (null: solid). */
	dash: LineStyle | null;
	/** Rectangles: rounded corners. */
	rounded: boolean;
	/** The Shapes tool: what it's drawing (a triangle or diamond, when it's dragged). */
	shapeKind: ShapeKind;
	fontSize: number;
	cloudShape: CloudShape;
	startX: number;
	startY: number;
	lastX: number;
	lastY: number;
	points: number[];
	/** Page units per screen pixel at the moment the stroke started. */
	unitsPerPx: number;
	shift: boolean;
	erased: Set<string>;
	/** Set when the symbol tool is dragging out a strut run, sized when the press started. */
	strut?: { symbol: string; thickness: number; width: number; tapLength: number };
	/**
	 * The Wire tool: where the press landed (snapped onto a terminal or a wire, else free), what it
	 * can attach to (the visible layers' markup on this page, as it was when the press started), and
	 * how far a terminal or wire reaches out to catch an end.
	 */
	wire?: { start: WireSnap; items: readonly Markup[]; reach: number; straight: boolean };
};

type PageTarget = { host: HTMLElement; page: number; size: PageSize };

type EditDrag = {
	pointerId: number;
	host: HTMLElement;
	size: PageSize;
	original: Markup;
	/** null = moving the whole markup; 'box' = moving a callout's box without its arrow tip. */
	handle: MarkupHandle | 'box' | null;
	startX: number;
	startY: number;
	startClientX: number;
	startClientY: number;
	unitsPerPx: number;
	/** Where a whole-markup move would land: the page under the pointer (or the last one it crossed). */
	dropTarget: PageTarget;
	preview: Markup | null;
	/**
	 * Every markup being moved together, when the drag started on one of several selected items.
	 * A group move stays on its own page, unlike a single-item drag: dragging a dozen markups onto
	 * another sheet is what cut and paste is for, and half a group landing off the edge of a
	 * differently-sized page is worse than refusing to cross.
	 */
	group: readonly Markup[] | null;
	groupPreview: readonly Markup[] | null;
	/**
	 * Wires attached to what's being dragged, routed to follow it while it moves (wires.ts). Drawn
	 * by the group preview layer with their originals hidden, so they don't jump on the drop.
	 */
	followers: readonly Markup[];
};

/** A rubber-band selection being dragged out over blank page. */
type Marquee = {
	pointerId: number;
	host: HTMLElement;
	page: number;
	size: PageSize;
	startX: number;
	startY: number;
	x: number;
	y: number;
	startClientX: number;
	startClientY: number;
	/** Cleared the slop threshold, so this is a marquee rather than a click that missed. */
	moved: boolean;
	/** What the band caught last time, so an unchanged sweep doesn't re-render the page. */
	caught: readonly string[];
};

/** The marquee as the viewer draws it. */
export type MarqueeRect = { page: number; x: number; y: number; w: number; h: number };

/**
 * Dragging one end of the calibration line. The pointer keeps the offset it grabbed at, so a finger
 * beside the crosshair moves it without hiding the exact spot underneath.
 */
type CalibrationDrag = { pointerId: number; host: HTMLElement; size: PageSize; original: MeasureMarkup; end: 0 | 1; grabX: number; grabY: number };

/** A press with a tap-to-place tool, placed when it's released as a tap. */
type PlaceTap = { pointerId: number; tool: MarkupTool; point: PagePoint; clientX: number; clientY: number };

type Pan = {
	pointerId: number;
	pointerType: string;
	x: number;
	y: number;
	left: number;
	top: number;
	/** Recent pointer positions, for the fling speed on release. */
	samples: Array<{ time: number; x: number; y: number }>;
};

export type MarkupStampChoice = { preset: StampPreset; label: string; color: string };

/** A path or area being built tap by tap, from the viewer's buttons and keys. */
export type PolyControls = { finish: () => void; undoPoint: () => void; cancel: () => void; count: () => number };

type UseMarkupDrawingOptions = {
	scrollerRef: React.RefObject<HTMLDivElement | null>;
	/** null = markup mode off: nothing here listens. */
	tool: MarkupTool | null;
	/** fill: shapes that can hold one; rounded: rectangles (styleForTool). */
	style: { color: string; width: number; fill?: string | null; dash?: LineStyle | null; rounded?: boolean };
	/** The Shapes tool's choice: triangle and diamond are dragged out, polygon and polyline go down a tap per point. */
	shapeKind?: ShapeKind;
	/** The Wire tool: straight from end to end instead of square (one bend). */
	wireStraight?: boolean;
	textStyle: { color: string; fontSize: number };
	cloudShape: CloudShape;
	stamp: MarkupStampChoice;
	/** Library id of the symbol the Symbol tool places. */
	symbolId: string;
	/** Which way round the next symbol goes down (useSymbolPlacement: Space, or the tool bar's turn button). */
	symbolRotation?: SymbolMarkup['rotation'];
	/** Set here while a gesture is live: turns a shape, text or symbol being dragged 90°, true if there was one. */
	rotateDragRef?: React.MutableRefObject<(() => boolean) | null>;
	/** Each page's scale, so boxes and strut go down at their real size where there is one. */
	pageScales: ReadonlyMap<number, PageScale>;
	/** Fill bucket: what it pours. null takes a fill away. */
	bucketFill?: string | null;
	/** Fill bucket on empty page: colour the page. Left out, a tap that misses every shape does nothing. */
	onFillPage?: (color: string | null) => void;
	/** Signed on callouts and stamps. */
	author: MarkupAuthor | null;
	/** Each sheet's size by its markup page number (blank pages have big ones, see markupSheets.ts). */
	pageSizes: ReadonlyMap<number, PageSize>;
	items: readonly Markup[];
	selectedId: string | null;
	/**
	 * Everything selected. Holds exactly selectedId when one thing is picked, so the single-item
	 * paths below (handles, resize, double-tap to edit) are unchanged; more than one switches the
	 * gesture to a group move and hides the handles.
	 */
	selectedIds: ReadonlySet<string>;
	/**
	 * Touch only: a drag over blank page pulls out a marquee instead of scrolling. Off by default
	 * because scrolling a plan set with one finger is not negotiable — the toolbar turns it on for
	 * as long as you need it. Mouse and pen always marquee (space-drag still pans, as before).
	 */
	marqueeEnabled: boolean;
	/**
	 * Everything on a layer you can see, every layer, not just the active one. Only Ctrl+click
	 * (Cmd on a Mac) reads it: click a line and you're switched to whatever layer it's on, the way
	 * Photoshop's Ctrl+click picks a layer. Eight red lines on three red layers are otherwise
	 * impossible to tell apart.
	 */
	pickableItems: readonly Markup[];
	/** Ctrl+click found a markup: make its layer the active one. */
	onPickLayerOf: (markup: Markup) => void;
	editingText: boolean;
	draftStore: MarkupDraftStore;
	spaceHeldRef: React.MutableRefObject<boolean>;
	onCommit: (markup: Markup) => void;
	onEraseProgress: (ids: ReadonlySet<string>) => void;
	onEraseCommit: (ids: readonly string[]) => void;
	onSelect: (id: string | null) => void;
	/** A marquee finished, or a group was re-picked: the whole selection, replacing whatever was set. */
	onSelectMany: (ids: readonly string[]) => void;
	/** The marquee as it's dragged, for the viewer to draw. null clears it. */
	onMarquee: (rect: MarqueeRect | null) => void;
	/** The markup being dragged (hidden from its page while its preview follows the pointer), or null. */
	onPreview: (id: string | null) => void;
	/** Everything hidden mid-group-move, drawn instead as a preview. Empty array clears it. */
	onPreviewMany: (markups: readonly Markup[]) => void;
	onUpdate: (markup: Markup) => void;
	/** A finished group move: all of them at once, so it's one undo step. */
	onUpdateMany: (markups: readonly Markup[]) => void;
	onStartText: (markup: TypedMarkup, isNew: boolean) => void;
	onCommitText: () => void;
	/** Comment tool: where the new pin goes. The viewer opens the comment for writing. */
	onPlaceComment: (point: { page: number; x: number; y: number }) => void;
	/** A pin was tapped (not dragged) with the select tool. */
	onOpenComment: (comment: CommentMarkup) => void;
	/** Calibrate tool: the line over a known dimension. It stays up, ends draggable, until the scale is set. */
	calibrationStore: MarkupDraftStore;
	/** A calibration line was drawn on this page. */
	onCalibrate: (page: number) => void;
	/** Path and area in progress: how many points so far (0 when none). */
	onPolyChange: (points: number) => void;
	/** Lets the viewer finish, step back or cancel a path or area from its buttons and keys. */
	polyControlsRef: React.MutableRefObject<PolyControls | null>;
};

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

function withAuthor<T extends object>(markup: T, author: MarkupAuthor | null): T {
	// Left off entirely rather than stored as undefined when nobody is signed in.
	return author ? { ...markup, author } : markup;
}

/** Height of a one-line callout: text, author line, padding and border (see .calloutBox). */
function calloutBoxHeight(fontSize: number): number {
	return roundUnit(fontSize * 1.25 + fontSize * 0.66 * 1.25 + 2 + TEXT_PADDING_UNITS * 2 + calloutStrokeWidth(fontSize) * 2);
}

function placeCallout(stroke: Stroke, id: string, author: MarkupAuthor | null): CalloutMarkup {
	const offset = CALLOUT_OFFSET_PX * stroke.unitsPerPx;
	const dragged = Math.hypot(stroke.lastX - stroke.startX, stroke.lastY - stroke.startY) >= CALLOUT_DRAG_PX * stroke.unitsPerPx;
	const releaseX = dragged ? stroke.lastX : stroke.startX + offset;
	const releaseY = dragged ? stroke.lastY : stroke.startY - offset;
	const w = Math.min(DEFAULT_CALLOUT_WIDTH_UNITS, Math.max(40, stroke.size.width - 8));
	const h = calloutBoxHeight(stroke.fontSize);
	// The box grows away from the tip, whichever way it was dragged.
	let y = releaseY >= stroke.startY ? releaseY : releaseY - h;
	if (!dragged && y < 0) y = stroke.startY + offset;
	const x = releaseX >= stroke.startX ? releaseX : releaseX - w;
	const now = Date.now();
	return withAuthor<CalloutMarkup>({
		id,
		kind: 'callout',
		page: stroke.page,
		color: stroke.color,
		width: calloutStrokeWidth(stroke.fontSize),
		fontSize: stroke.fontSize,
		tipX: stroke.startX,
		tipY: stroke.startY,
		x: roundUnit(clamp(x, 0, Math.max(0, stroke.size.width - w))),
		y: roundUnit(clamp(y, 0, Math.max(0, stroke.size.height - h))),
		w: roundUnit(w),
		h,
		text: '',
		createdAt: now,
		updatedAt: now,
	}, author);
}

function buildMarkup(stroke: Stroke, id: string, final: boolean, author: MarkupAuthor | null): Markup {
	const now = Date.now();
	const base = { id, page: stroke.page, color: stroke.color, width: stroke.width, createdAt: now, updatedAt: now };
	// Solid is no field at all, the same as a line drawn before line styles existed.
	const dash = stroke.dash ? { dash: stroke.dash } : {};
	switch (stroke.tool) {
		case 'line':
		case 'arrow':
		case 'move': {
			const end = stroke.shift ? snapSegmentEnd(stroke.startX, stroke.startY, stroke.lastX, stroke.lastY) : { x: stroke.lastX, y: stroke.lastY };
			return { ...base, kind: stroke.tool, x1: stroke.startX, y1: stroke.startY, x2: end.x, y2: end.y, ...(stroke.tool === 'move' ? {} : dash) };
		}
		case 'rect':
		case 'ellipse':
		case 'shape': {
			const end = stroke.shift ? squareBoxEnd(stroke.startX, stroke.startY, stroke.lastX, stroke.lastY) : { x: stroke.lastX, y: stroke.lastY };
			const box = { ...base, ...normalizeBox(stroke.startX, stroke.startY, end.x, end.y), ...(stroke.fill ? { fill: stroke.fill } : {}), ...dash };
			// A triangle or diamond is a rectangle drawn as that shape (BoxMarkup.shape), so it keeps
			// everything a box has; square corners and a plain rectangle are no field at all.
			if (stroke.tool === 'shape') return { ...box, kind: 'rect', shape: stroke.shapeKind === 'diamond' ? 'diamond' : 'triangle' };
			if (stroke.tool === 'rect' && stroke.rounded) return { ...box, kind: 'rect', rounded: true };
			return { ...box, kind: stroke.tool };
		}
		case 'cloud': {
			const arc = roundUnit(Math.max(CLOUD_ARC_PX * stroke.unitsPerPx, stroke.width * 4));
			if (stroke.cloudShape === 'rect') {
				const end = stroke.shift ? squareBoxEnd(stroke.startX, stroke.startY, stroke.lastX, stroke.lastY) : { x: stroke.lastX, y: stroke.lastY };
				return { ...base, kind: 'cloud', points: rectCloudPoints(normalizeBox(stroke.startX, stroke.startY, end.x, end.y)), arc };
			}
			// While drawing a freehand cloud, show the plain line; it turns into scallops on release.
			if (!final) return { ...base, kind: 'ink', points: stroke.points.slice() };
			return { ...base, kind: 'cloud', points: tidyCloudPoints(stroke.points, arc), arc };
		}
		case 'length':
		case 'calibrate': {
			const end = stroke.shift ? snapSegmentEnd(stroke.startX, stroke.startY, stroke.lastX, stroke.lastY) : { x: stroke.lastX, y: stroke.lastY };
			return { ...base, kind: 'measure', mode: 'length', points: [stroke.startX, stroke.startY, end.x, end.y] };
		}
		case 'callout':
			return placeCallout(stroke, id, author);
		case 'symbol':
			if (stroke.strut) return buildStrut(stroke, stroke.strut, base, final);
			return { ...base, kind: 'ink', points: stroke.points.slice() };
		case 'wire': {
			if (!stroke.wire) return { ...base, kind: 'ink', points: stroke.points.slice() };
			const { start, items, reach, straight } = stroke.wire;
			const end = snapWireEnd(items, stroke.page, stroke.lastX, stroke.lastY, reach);
			const route = routeForDrag(straight, end.x - start.x, end.y - start.y);
			const info: WireInfo = { route };
			if (start.anchor) info.from = start.anchor;
			if (end.anchor) info.to = end.anchor;
			if (start.kind === 'tee') info.fromEnd = 'tee';
			if (end.kind === 'tee') info.toEnd = 'tee';
			const width = wireWidthFor([start, end], items) ?? base.width;
			return { ...base, width, kind: 'ink', straight: true, points: wireRoutePoints(start, end, route), wire: info };
		}
		default:
			// The highlighter is always solid (its style is its transparency).
			return { ...base, kind: 'ink', points: stroke.points.slice(), highlighter: stroke.tool === 'highlighter', ...(stroke.tool === 'pen' ? dash : {}) };
	}
}

/**
 * A strut run from where the press started to where the pointer is, snapped level or plumb when
 * it's nearly there. Let go without dragging and it's a tap: a two-foot run, level, centred on it.
 */
function buildStrut(
	stroke: Stroke,
	run: NonNullable<Stroke['strut']>,
	base: { id: string; page: number; color: string; width: number; createdAt: number; updatedAt: number },
	final: boolean,
): StrutMarkup {
	let x1 = stroke.startX;
	const y1 = stroke.startY;
	let { x: x2, y: y2 } = snapStrutEnd(stroke.startX, stroke.startY, stroke.lastX, stroke.lastY, stroke.shift);
	if (final && Math.hypot(x2 - x1, y2 - y1) < MIN_SHAPE_PX * stroke.unitsPerPx) {
		const length = Math.min(run.tapLength, stroke.size.width);
		x1 = roundUnit(clamp(stroke.startX - length / 2, 0, Math.max(0, stroke.size.width - length)));
		x2 = roundUnit(x1 + length);
		y2 = y1;
	}
	return { ...base, kind: 'strut', width: run.width, x1, y1, x2, y2, thickness: run.thickness, symbol: run.symbol };
}

function isWorthKeeping(markup: Markup, unitsPerPx: number): boolean {
	const minimum = MIN_SHAPE_PX * unitsPerPx;
	switch (markup.kind) {
		case 'line':
		case 'arrow':
		case 'move':
			return Math.hypot(markup.x2 - markup.x1, markup.y2 - markup.y1) >= minimum;
		case 'rect':
		case 'ellipse':
			return markup.w >= minimum && markup.h >= minimum;
		case 'cloud': {
			if (markup.points.length < 6) return false;
			const xs = markup.points.filter((_, index) => index % 2 === 0);
			const ys = markup.points.filter((_, index) => index % 2 === 1);
			return Math.max(...xs) - Math.min(...xs) >= minimum && Math.max(...ys) - Math.min(...ys) >= minimum;
		}
		case 'measure':
			return markup.points.length >= 4 && Math.hypot(markup.points[2] - markup.points[0], markup.points[3] - markup.points[1]) >= minimum;
		case 'ink':
			// A wire that goes nowhere is a slip (a tap on a terminal), not a wire.
			if (markup.wire) return Math.hypot(markup.points[markup.points.length - 2] - markup.points[0], markup.points[markup.points.length - 1] - markup.points[1]) >= minimum;
			// Even a single tap with the pen is a deliberate dot.
			return markup.points.length >= 2;
		default:
			return true;
	}
}

function newTextMarkup(point: PagePoint, style: { color: string; fontSize: number }): TextMarkup {
	const now = Date.now();
	const width = Math.max(MIN_NEW_TEXT_WIDTH_UNITS, Math.min(DEFAULT_TEXT_WIDTH_UNITS, point.size.width - point.x - 4));
	// Near the right edge there's no room to the right: start the box further left instead.
	const x = Math.max(0, Math.min(point.x, point.size.width - width - 4));
	return {
		id: createMarkupId(),
		kind: 'text',
		page: point.page,
		color: style.color,
		width: 0,
		fontSize: style.fontSize,
		// Put the first line where the finger was, not the top of the box.
		x: roundUnit(x),
		y: roundUnit(Math.max(0, point.y - style.fontSize * 0.75)),
		w: roundUnit(width),
		h: roundUnit(style.fontSize * 1.25 + TEXT_PADDING_UNITS * 2),
		text: '',
		background: true,
		createdAt: now,
		updatedAt: now,
	};
}

function newStamp(point: PagePoint, choice: MarkupStampChoice, author: MarkupAuthor | null): StampMarkup {
	const now = Date.now();
	const h = roundUnit(STAMP_HEIGHT_PX * point.unitsPerPx);
	const stamp = withAuthor<StampMarkup>({
		id: createMarkupId(),
		kind: 'stamp',
		page: point.page,
		color: choice.color,
		width: 0,
		stamp: choice.preset,
		label: choice.label,
		text: '',
		x: 0,
		y: 0,
		w: 0,
		h,
		createdAt: now,
		updatedAt: now,
	}, author);
	const w = stampWidthFor(stampMainText(stamp), markupFooterText(stamp.author, now), h);
	// Centred on the tap, kept on the page.
	return {
		...stamp,
		w,
		x: roundUnit(clamp(point.x - w / 2, 0, Math.max(0, point.size.width - w))),
		y: roundUnit(clamp(point.y - h / 2, 0, Math.max(0, point.size.height - h))),
	};
}

/**
 * Page units per real inch for a box or a strut run going on this page. A sheet with a scale says
 * exactly. One without can't, so: whatever the newest box or strut on this page was drawn at (resize
 * one and the next ones follow it), or failing that, a 4" box at the usual symbol size.
 */
function unitsPerRealInch(page: number, unitsPerPx: number, items: readonly Markup[], scale: PageScale | null): number {
	if (scale) return pageUnitsPerRealInch(scale);
	let newest = -Infinity;
	let found = 0;
	for (const item of items) {
		if (item.page !== page || item.updatedAt <= newest) continue;
		if (item.kind === 'symbol') {
			const real = symbolById(item.symbol)?.real;
			if (real && real.w > 0) {
				newest = item.updatedAt;
				found = item.w / real.w;
			}
		} else if (item.kind === 'strut') {
			const run = symbolById(item.symbol)?.run;
			if (run && run.thickness > 0) {
				newest = item.updatedAt;
				found = item.thickness / run.thickness;
			}
		}
	}
	return found > 0 ? found : (SYMBOL_SIZE_PX * unitsPerPx) / UNSCALED_REFERENCE_INCHES;
}

/** Also the preview under the mouse before it's placed (useSymbolPlacement.ts), so the two always match. */
export function newSymbol(point: PagePoint, symbolId: string, color: string, items: readonly Markup[], scale: PageScale | null, rotation: SymbolMarkup['rotation'] = 0): SymbolMarkup | null {
	const definition = symbolById(symbolId);
	if (!definition || definition.run) return null;
	let w: number;
	let h: number;
	if (definition.real) {
		// Boxes go down at their real size (see unitsPerRealInch for a sheet with no scale).
		const perInch = unitsPerRealInch(point.page, point.unitsPerPx, items, scale);
		w = roundUnit(definition.real.w * perInch);
		h = roundUnit(definition.real.h * perInch);
	} else if (definition.category === 'schematic') {
		// Schematic symbols share one scale (every box is 100 wide, terminals on the rung line), so
		// a coil after a contact keeps its leads level with the wire: the newest one's scale, or a
		// comfortable default. Their size is the scale, not the bigger side, or a tall 3-pole
		// breaker would come out smaller than the contact beside it.
		let scale = (SCHEMATIC_SIZE_PX * point.unitsPerPx) / 100;
		let newest = -Infinity;
		for (const item of items) {
			if (item.kind !== 'symbol' || item.updatedAt <= newest) continue;
			const other = symbolById(item.symbol);
			if (other?.category !== 'schematic') continue;
			newest = item.updatedAt;
			scale = item.w / other.w;
		}
		w = roundUnit(definition.w * scale);
		h = roundUnit(definition.h * scale);
	} else {
		// Same size as the symbol most recently placed or resized, so a row of receptacles matches.
		// Boxes don't count: a true-size 4x4 is a few units across and would shrink the next receptacle.
		let size = SYMBOL_SIZE_PX * point.unitsPerPx;
		let newest = -Infinity;
		for (const item of items) {
			if (item.kind === 'symbol' && item.updatedAt > newest && !symbolById(item.symbol)?.real) {
				newest = item.updatedAt;
				size = Math.max(item.w, item.h);
			}
		}
		const fit = size / Math.max(definition.w, definition.h);
		w = roundUnit(definition.w * fit);
		h = roundUnit(definition.h * fit);
	}
	const now = Date.now();
	// CR1, then CR2…; a contact takes its coil's (symbolLabels.ts).
	const label = newSymbolLabel(definition, items);
	return {
		id: createMarkupId(),
		kind: 'symbol',
		page: point.page,
		color,
		width: 0,
		symbol: definition.id,
		rotation,
		...(label ? { label } : {}),
		// Centred on the tap, kept on the page.
		x: roundUnit(clamp(point.x - w / 2, 0, Math.max(0, point.size.width - w))),
		y: roundUnit(clamp(point.y - h / 2, 0, Math.max(0, point.size.height - h))),
		w,
		h,
		createdAt: now,
		updatedAt: now,
	};
}

function isTypedMarkup(markup: Markup): markup is TypedMarkup {
	return markup.kind === 'text' || markup.kind === 'callout' || (markup.kind === 'stamp' && Boolean(stampDefinition(markup.stamp).input));
}

export function useMarkupDrawing(options: UseMarkupDrawingOptions): void {
	const latest = React.useRef(options);
	latest.current = options;
	const penSeenRef = React.useRef(false);
	const { scrollerRef, tool, draftStore } = options;

	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || !tool) return;
		scroller.dataset.markupTool = tool;

		let stroke: Stroke | null = null;
		let edit: EditDrag | null = null;
		let marquee: Marquee | null = null;
		let pan: Pan | null = null;
		let placeTap: PlaceTap | null = null;
		let calibrationDrag: CalibrationDrag | null = null;
		// The calibration line from before a new one started, put back if the new one is only a slip.
		let calibrationBefore: Markup | null = null;
		let momentumFrame = 0;
		let lastTap: { id: string; time: number } | null = null;
		// A path or area being built tap by tap. Lives until it's finished or cancelled; changing tool finishes it.
		let poly: { tool: PolyTool; page: number; host: HTMLElement; size: PageSize; points: number[]; hover: { x: number; y: number } | null } | null = null;
		// After a touch release opens the comment panel, the phone still sends its own click (and the
		// mousedown before it) to whatever is now under the finger: the panel's text box, which popped
		// the keyboard, or the dimmed backdrop, which closed the panel straight away. Cancelling the
		// touchend stops those. Time-windowed, so it can never eat a later, real tap.
		let suppressTouchClickUntil = 0;
		const suppressGhostClick = (): void => {
			suppressTouchClickUntil = performance.now() + GHOST_CLICK_MS;
		};
		// Fingers on the glass, so a second one landing reads as a pinch. Forgotten when a finger
		// lifts ANYWHERE: once a pinch starts, the first finger's capture is let go (cancelGesture),
		// so a finger lifted over the tool bar sends its pointerup to the tool bar. Listening only on
		// the page missed it, the finger stayed "down" forever, and every later touch read as the
		// second finger of a pinch: no panning, no picking, until a tool change reset this (his report).
		const activeTouches = new Set<number>();
		const forgetTouch = (event: PointerEvent): void => {
			if (event.pointerType === 'touch') activeTouches.delete(event.pointerId);
		};
		let frame = 0;

		const toPage = (host: HTMLElement, size: PageSize, clientX: number, clientY: number): { x: number; y: number; unitsPerPx: number } => {
			const rect = host.getBoundingClientRect();
			const unitsPerPx = rect.width > 0 ? size.width / rect.width : 1;
			return {
				x: roundUnit((clientX - rect.left) * unitsPerPx),
				y: roundUnit((clientY - rect.top) * (rect.height > 0 ? size.height / rect.height : 1)),
				unitsPerPx,
			};
		};

		const publishDraft = (): void => {
			frame = 0;
			if (stroke && stroke.tool === 'calibrate') latest.current.calibrationStore.set(buildMarkup(stroke, 'calibration', false, null));
			else if (stroke && stroke.tool !== 'eraser') draftStore.set(buildMarkup(stroke, 'draft', false, latest.current.author));
			else if (edit?.preview) draftStore.set(edit.preview);
			else if (poly) draftStore.set(polyDraft());
		};
		const scheduleDraft = (): void => {
			if (frame) return;
			frame = window.requestAnimationFrame(publishDraft);
		};

		/**
		 * The wires that would follow `moved` (markups mid-drag, as they'd be dropped), routed to
		 * where they'd go: what the store will save on the drop, shown now. Nothing to do (no wires
		 * in sight, most PDFs) is one look through the list.
		 */
		const followersOf = (moved: readonly Markup[]): Markup[] => {
			const items = latest.current.pickableItems;
			if (!items.some(isWire)) return [];
			const movedById = new Map(moved.map((item) => [item.id, item]));
			const current = items.map((item) => movedById.get(item.id) ?? item);
			return routeWires(movedById.keys(), current, Date.now()).filter((item) => !movedById.has(item.id));
		};
		const clearDraft = (): void => {
			if (frame) window.cancelAnimationFrame(frame);
			frame = 0;
			draftStore.set(null);
		};

		const release = (pointerId: number): void => {
			if (scroller.hasPointerCapture(pointerId)) scroller.releasePointerCapture(pointerId);
		};

		const eraseAlong = (fromX: number, fromY: number, toX: number, toY: number): void => {
			if (!stroke) return;
			const radius = ERASER_RADIUS_PX * stroke.unitsPerPx;
			// A quick swipe moves further than the eraser's radius between samples; check along the way.
			const steps = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toY - fromY) / radius));
			let changed = false;
			for (const item of latest.current.items) {
				// Comments carry conversations; a stray eraser swipe shouldn't wipe one out. Delete them on purpose.
				if (item.page !== stroke.page || item.kind === 'comment' || stroke.erased.has(item.id)) continue;
				for (let step = 0; step <= steps; step += 1) {
					const x = fromX + ((toX - fromX) * step) / steps;
					const y = fromY + ((toY - fromY) * step) / steps;
					if (hitTestMarkup(item, x, y, radius)) {
						stroke.erased.add(item.id);
						changed = true;
						break;
					}
				}
			}
			if (changed) latest.current.onEraseProgress(new Set(stroke.erased));
		};

		const cancelGesture = (): void => {
			if (stroke) {
				if (stroke.tool === 'eraser' && stroke.erased.size > 0) latest.current.onEraseProgress(NO_IDS);
				if (stroke.tool === 'calibrate') latest.current.calibrationStore.set(calibrationBefore);
				release(stroke.pointerId);
				stroke = null;
			}
			if (edit) {
				release(edit.pointerId);
				if (edit.preview) latest.current.onPreview(null);
				if (edit.groupPreview || edit.followers.length > 0) latest.current.onPreviewMany([]);
				edit = null;
			}
			if (marquee) {
				release(marquee.pointerId);
				marquee = null;
				latest.current.onMarquee(null);
			}
			if (pan) {
				release(pan.pointerId);
				pan = null;
				delete scroller.dataset.dragging;
			}
			if (placeTap) {
				release(placeTap.pointerId);
				placeTap = null;
			}
			if (calibrationDrag) {
				release(calibrationDrag.pointerId);
				latest.current.calibrationStore.set(calibrationDrag.original);
				calibrationDrag = null;
			}
			clearDraft();
		};

		const stopMomentum = (): void => {
			if (momentumFrame) window.cancelAnimationFrame(momentumFrame);
			momentumFrame = 0;
		};

		/** Keeps scrolling after a flick, slowing down each frame. Velocities are finger movement in px/ms. */
		const startMomentum = (velocityX: number, velocityY: number): void => {
			stopMomentum();
			let vx = velocityX;
			let vy = velocityY;
			let last = performance.now();
			const step = (now: number): void => {
				const elapsed = Math.min(48, now - last);
				last = now;
				scroller.scrollLeft -= vx * elapsed;
				scroller.scrollTop -= vy * elapsed;
				const decay = Math.pow(MOMENTUM_DECAY_PER_16MS, elapsed / 16);
				vx *= decay;
				vy *= decay;
				momentumFrame = Math.hypot(vx, vy) > MOMENTUM_STOP_PX_PER_MS ? window.requestAnimationFrame(step) : 0;
			};
			momentumFrame = window.requestAnimationFrame(step);
		};

		// ── Path and area, one tap per point ──
		const polyDraft = (): Markup | null => {
			if (!poly) return null;
			// On desktop the next segment follows the cursor until the next click.
			const points = poly.hover ? [...poly.points, poly.hover.x, poly.hover.y] : poly.points.slice();
			return polyMarkup(poly.tool, poly.page, points, 'draft', 0);
		};
		/** What a path, area, polygon or polyline with these points looks like, in the current style. */
		const polyMarkup = (polyTool: PolyTool, page: number, points: number[], id: string, now: number): Markup => {
			const { style } = latest.current;
			const base = { id, page, color: style.color, width: style.width, points, createdAt: now, updatedAt: now };
			if (polyTool === 'path' || polyTool === 'area') return { ...base, kind: 'measure', mode: polyTool } satisfies MeasureMarkup;
			// A polygon or polyline is a pen stroke drawn point to point (InkMarkup.straight).
			const closed = polyTool === 'polygon';
			return {
				...base,
				kind: 'ink',
				straight: true,
				...(closed ? { closed: true } : {}),
				...(closed && style.fill ? { fill: style.fill } : {}),
				...(style.dash ? { dash: style.dash } : {}),
			};
		};
		const notifyPoly = (): void => latest.current.onPolyChange(poly ? poly.points.length / 2 : 0);
		const finishPoly = (): void => {
			const done = poly;
			poly = null;
			clearDraft();
			notifyPoly();
			if (!done || done.points.length / 2 < (closesOnFirst(done.tool) ? 3 : 2)) return;
			latest.current.onCommit(polyMarkup(done.tool, done.page, done.points.slice(), createMarkupId(), Date.now()));
		};
		const cancelPoly = (): void => {
			poly = null;
			clearDraft();
			notifyPoly();
		};
		const undoPolyPoint = (): void => {
			if (!poly) return;
			poly.points.splice(-2, 2);
			if (poly.points.length === 0) {
				cancelPoly();
				return;
			}
			notifyPoly();
			scheduleDraft();
		};
		const addPolyPoint = (polyTool: PolyTool, point: PagePoint): void => {
			// A path or area stays on the page it was started on.
			if (poly && poly.page !== point.page) return;
			if (!poly || poly.tool !== polyTool) poly = { tool: polyTool, page: point.page, host: point.host, size: point.size, points: [], hover: null };
			const count = poly.points.length / 2;
			const reach = POLY_CLOSE_PX * point.unitsPerPx;
			const lastX = poly.points[poly.points.length - 2];
			const lastY = poly.points[poly.points.length - 1];
			// Tapping the last point again (a double-tap or double-click), or an area's or polygon's first point, finishes it.
			if (count >= 2 && Math.hypot(point.x - lastX, point.y - lastY) <= reach) {
				finishPoly();
				return;
			}
			if (closesOnFirst(polyTool) && count >= 3 && Math.hypot(point.x - poly.points[0], point.y - poly.points[1]) <= reach) {
				finishPoly();
				return;
			}
			poly.points.push(point.x, point.y);
			notifyPoly();
			scheduleDraft();
		};
		latest.current.polyControlsRef.current = {
			finish: finishPoly,
			undoPoint: undoPolyPoint,
			cancel: cancelPoly,
			count: () => (poly ? poly.points.length / 2 : 0),
		};

		/** Puts down the thing a tap-to-place tool makes, where the tap was. */
		const placeAt = (placeTool: MarkupTool, point: PagePoint): void => {
			const current = latest.current;
			switch (placeTool) {
				case 'text': {
					const pageItems = current.items.filter((item) => item.page === point.page);
					const existing = [...pageItems].reverse().find((item): item is TextMarkup => item.kind === 'text' && hitTestMarkup(item, point.x, point.y, 2 * point.unitsPerPx));
					if (existing) current.onStartText(existing, false);
					else current.onStartText(newTextMarkup(point, current.textStyle), true);
					return;
				}
				case 'stamp': {
					const stamp = newStamp(point, current.stamp, current.author);
					// RFI and custom stamps open for typing straight away; the rest are done in one tap.
					if (stampDefinition(stamp.stamp).input) current.onStartText(stamp, true);
					else current.onCommit(stamp);
					return;
				}
				case 'symbol': {
					// One tap, one symbol; the tool stays on for the next one.
					const symbol = newSymbol(point, current.symbolId, current.style.color, current.items, current.pageScales.get(point.page) ?? null, current.symbolRotation ?? 0);
					if (symbol) current.onCommit(symbol);
					return;
				}
				case 'comment':
					current.onPlaceComment({ page: point.page, x: point.x, y: point.y });
					return;
				case 'bucket': {
					const fill = current.bucketFill ?? null;
					const pageItems = current.items.filter((item) => item.page === point.page).sort(compareMarkupStack);
					const target = pickFillTarget(pageItems, point.x, point.y);
					if (!target) {
						current.onFillPage?.(fill);
						return;
					}
					if ((markupFill(target) ?? null) === fill) return;
					// No fill is no field at all, the same as a box drawn before fill existed.
					const { fill: _previous, ...outline } = target;
					current.onUpdate(fill ? { ...outline, fill, updatedAt: Date.now() } : { ...outline, updatedAt: Date.now() });
					return;
				}
				case 'path':
				case 'area':
					addPolyPoint(placeTool, point);
					return;
				case 'shape': {
					const kind = current.shapeKind ?? 'triangle';
					if (isPointShape(kind)) addPolyPoint(kind, point);
					return;
				}
				default:
			}
		};

		const pageAt = (clientX: number, clientY: number): PageTarget | null => {
			const element = document.elementFromPoint(clientX, clientY);
			const host = (element ? element.closest('[data-pdf-page]') : null) as HTMLElement | null;
			if (!host || !scroller.contains(host)) return null;
			const page = Number(host.dataset.pdfPage);
			const size = latest.current.pageSizes.get(page);
			return size ? { host, page, size } : null;
		};

		const startPan = (event: PointerEvent): void => {
			pan = {
				pointerId: event.pointerId,
				pointerType: event.pointerType,
				x: event.clientX,
				y: event.clientY,
				left: scroller.scrollLeft,
				top: scroller.scrollTop,
				samples: [{ time: performance.now(), x: event.clientX, y: event.clientY }],
			};
			scroller.setPointerCapture(event.pointerId);
			if (event.pointerType === 'mouse') scroller.dataset.dragging = 'true';
		};

		const locate = (event: PointerEvent): PagePoint | null => {
			const host = (event.target instanceof Element ? event.target.closest('[data-pdf-page]') : null) as HTMLElement | null;
			if (!host || !scroller.contains(host)) return null;
			const page = Number(host.dataset.pdfPage);
			const size = latest.current.pageSizes.get(page);
			if (!size) return null;
			return { host, page, size, ...toPage(host, size, event.clientX, event.clientY) };
		};

		/** Blank page with the select tool: rubber-band a selection, or scroll. */
		const startMarqueeOrPan = (event: PointerEvent, point: PagePoint | null): void => {
			const canMarquee = point !== null
				&& (event.pointerType !== 'touch' || latest.current.marqueeEnabled);
			if (!canMarquee) {
				startPan(event);
				return;
			}
			event.preventDefault();
			scroller.setPointerCapture(event.pointerId);
			marquee = {
				pointerId: event.pointerId,
				host: point.host,
				page: point.page,
				size: point.size,
				startX: point.x,
				startY: point.y,
				x: point.x,
				y: point.y,
				startClientX: event.clientX,
				startClientY: event.clientY,
				moved: false,
				caught: [],
			};
		};

		const onSelectPointerDown = (event: PointerEvent, point: PagePoint | null): void => {
			if (!point) {
				latest.current.onSelectMany([]);
				startPan(event);
				return;
			}
			const { items, selectedId, selectedIds } = latest.current;
			const pageItems = items.filter((item) => item.page === point.page);
			const selected = selectedId ? pageItems.find((item) => item.id === selectedId) : undefined;
			// Handles belong to a single pick. With several selected there is no one box to resize,
			// so a press either grabs the group to move it or starts a fresh marquee.
			if (selectedIds.size > 1) {
				const grabbed = pickMarkup(pageItems, point.x, point.y, SELECT_TOLERANCE_PX * point.unitsPerPx);
				if (grabbed && selectedIds.has(grabbed.id)) {
					event.preventDefault();
					scroller.setPointerCapture(event.pointerId);
					const group = pageItems.filter((item) => selectedIds.has(item.id));
					edit = {
						pointerId: event.pointerId,
						host: point.host,
						size: point.size,
						original: grabbed,
						handle: null,
						startX: point.x,
						startY: point.y,
						startClientX: event.clientX,
						startClientY: event.clientY,
						unitsPerPx: point.unitsPerPx,
						dropTarget: { host: point.host, page: point.page, size: point.size },
						preview: null,
						group,
						groupPreview: null, followers: [],
					};
					return;
				}
				// Pressing anywhere else drops the group and starts over, which is what every other
				// canvas does and what people expect from a stray click.
				latest.current.onSelectMany([]);
				startMarqueeOrPan(event, point);
				return;
			}
			// A finger inside the selected box moves it (insideOwnBox), even an unfilled one whose
			// middle wouldn't pick on its own; only a handle it lands right on resizes from in there.
			const touchInsideSelected = Boolean(selected && event.pointerType === 'touch' && insideOwnBox(selected, point.x, point.y));
			const picked = pickMarkup(pageItems, point.x, point.y, SELECT_TOLERANCE_PX * point.unitsPerPx);
			// ...unless something smaller is under the finger: a box drawn inside the selected one is
			// picked, not dragged past (his report). Zoomed in on a big selected box, its box is the
			// whole screen, so without this nothing else on screen could be picked at all. A long line
			// crossing a small selected symbol is bigger, so the symbol still moves.
			const smallerUnderFinger = Boolean(touchInsideSelected && selected && picked && picked.id !== selected.id
				&& boundsArea(markupBounds(picked)) < boundsArea(markupBounds(selected)));
			if (selected) {
				const reach = (touchInsideSelected ? HANDLE_DIRECT_TOUCH_PX : event.pointerType === 'mouse' ? HANDLE_HIT_MOUSE_PX : HANDLE_HIT_TOUCH_PX) * point.unitsPerPx;
				const handle = markupHandles(selected, point.unitsPerPx).find((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) <= reach);
				if (handle) {
					event.preventDefault();
					scroller.setPointerCapture(event.pointerId);
					edit = {
						pointerId: event.pointerId,
						host: point.host,
						size: point.size,
						original: selected,
						handle: handle.handle,
						startX: point.x,
						startY: point.y,
						startClientX: event.clientX,
						startClientY: event.clientY,
						unitsPerPx: point.unitsPerPx,
						dropTarget: { host: point.host, page: point.page, size: point.size },
						preview: null,
						group: null,
						groupPreview: null, followers: [],
					};
					return;
				}
			}
			const target = touchInsideSelected && selected && !smallerUnderFinger ? selected : picked;
			if (!target) {
				latest.current.onSelectMany([]);
				startMarqueeOrPan(event, point);
				return;
			}
			const now = performance.now();
			if (isTypedMarkup(target) && lastTap && lastTap.id === target.id && now - lastTap.time < DOUBLE_TAP_MS) {
				event.preventDefault();
				lastTap = null;
				latest.current.onStartText(target, false);
				return;
			}
			lastTap = { id: target.id, time: now };
			latest.current.onSelect(target.id);
			// A finger landing on an item that wasn't already selected almost always means "I'm
			// scrolling through the page, which happens to have markup on it" rather than "grab this."
			// Select it (so it's visibly picked and its handles are ready) but let the gesture pan like
			// it would over blank page — only a drag that starts on an ALREADY-selected item moves it,
			// the same "select first" step its resize handles already require above. Mouse and pen have
			// no such ambiguity (nothing else a mouse-drag on a shape could mean), so they still grab
			// and move on the very first press. Comment pins are excluded: they're small, rarely grazed
			// by accident, and a single tap has to open one straight away — gating that behind a
			// second touch (this fix's whole point for everything else) would make replying slower for
			// no real benefit.
			if (event.pointerType === 'touch' && target.id !== selectedId && target.kind !== 'comment') {
				startPan(event);
				return;
			}
			event.preventDefault();
			scroller.setPointerCapture(event.pointerId);
			const onCalloutBox = target.kind === 'callout'
				&& point.x >= target.x && point.x <= target.x + target.w && point.y >= target.y && point.y <= target.y + target.h;
			edit = {
				pointerId: event.pointerId,
				host: point.host,
				size: point.size,
				original: target,
				handle: onCalloutBox ? 'box' : null,
				startX: point.x,
				startY: point.y,
				startClientX: event.clientX,
				startClientY: event.clientY,
				unitsPerPx: point.unitsPerPx,
				dropTarget: { host: point.host, page: point.page, size: point.size },
				preview: null,
				group: null,
				groupPreview: null, followers: [],
			};
		};

		const onPointerDown = (event: PointerEvent): void => {
			// Any new press stops a glide in progress, like touching a flung list.
			stopMomentum();
			// Clicks inside the text box being typed in belong to the text box.
			if (event.target instanceof Element && event.target.closest('[data-markup-text-editor]')) return;
			if (event.pointerType === 'mouse' && (event.button !== 0 || latest.current.spaceHeldRef.current)) return;
			if (event.pointerType === 'pen') penSeenRef.current = true;
			if (event.pointerType === 'touch') {
				activeTouches.add(event.pointerId);
				if (activeTouches.size > 1) {
					// Second finger: this was the start of a pinch, not a stroke or a drag.
					cancelGesture();
					return;
				}
			}
			if (latest.current.editingText) {
				// Tapping away from a text note finishes it; that tap doesn't also start something new.
				event.preventDefault();
				latest.current.onCommitText();
				return;
			}
			const point = locate(event);
			// Ctrl+click (Cmd+click on a Mac) jumps to the clicked markup's layer, whatever tool is
			// out, and with the select tool also picks it. A miss falls through to the tool as usual.
			// Mouse only: a phone has no Ctrl key, and the layer menu covers it there.
			if (point && event.pointerType === 'mouse' && (event.ctrlKey || event.metaKey)) {
				const onPage = latest.current.pickableItems.filter((item) => item.page === point.page && item.kind !== 'comment');
				const hit = pickMarkup(onPage, point.x, point.y, SELECT_TOLERANCE_PX * point.unitsPerPx);
				if (hit) {
					event.preventDefault();
					latest.current.onPickLayerOf(hit);
					if (tool === 'select') latest.current.onSelect(hit.id);
					return;
				}
			}
			if (tool === 'select') {
				onSelectPointerDown(event, point);
				return;
			}
			if (event.pointerType === 'touch' && penSeenRef.current) {
				startPan(event);
				return;
			}
			if (!point) return;
			// Strut is in the symbol library but dragged to length, so it draws like a line, not a tap.
			const runDefinition = tool === 'symbol' ? symbolById(latest.current.symbolId) : null;
			const strut = runDefinition?.run
				? (() => {
					const perInch = unitsPerRealInch(point.page, point.unitsPerPx, latest.current.items, latest.current.pageScales.get(point.page) ?? null);
					return {
						symbol: runDefinition.id,
						thickness: roundUnit(runDefinition.run.thickness * perInch),
						width: roundUnit(BOX_STROKE_INCHES * perInch),
						tapLength: STRUT_TAP_LENGTH_INCHES * perInch,
					};
				})()
				: undefined;
			// A polygon or polyline goes down a tap per point, like a measured path.
			const placesPoint = tool === 'shape' && isPointShape(latest.current.shapeKind ?? 'triangle');
			if ((TAP_TOOLS.has(tool) || placesPoint) && !strut) {
				// Text, stamps, symbols and comments go down on release, as a tap. A press that turns into
				// a swipe is a scroll instead (the browser takes it over and cancels this pointer), so one
				// finger still flicks through the pages with these tools. Placing on release also stops a
				// panel or text box that opens from catching the lifting finger as a tap on itself.
				if (event.pointerType === 'mouse') event.preventDefault();
				scroller.setPointerCapture(event.pointerId);
				placeTap = { pointerId: event.pointerId, tool, point, clientX: event.clientX, clientY: event.clientY };
				return;
			}
			if (tool === 'calibrate') {
				// Grabbing an end of the line already drawn fine-tunes it; pressing anywhere else draws a new one.
				const line = latest.current.calibrationStore.get();
				if (line && line.kind === 'measure' && line.page === point.page && line.points.length >= 4) {
					const reach = (event.pointerType === 'mouse' ? HANDLE_HIT_MOUSE_PX : HANDLE_HIT_TOUCH_PX) * point.unitsPerPx;
					const toStart = Math.hypot(point.x - line.points[0], point.y - line.points[1]);
					const toEnd = Math.hypot(point.x - line.points[2], point.y - line.points[3]);
					if (Math.min(toStart, toEnd) <= reach) {
						event.preventDefault();
						scroller.setPointerCapture(event.pointerId);
						const end = toStart <= toEnd ? 0 : 1;
						calibrationDrag = {
							pointerId: event.pointerId,
							host: point.host,
							size: point.size,
							original: line,
							end,
							grabX: line.points[end * 2] - point.x,
							grabY: line.points[end * 2 + 1] - point.y,
						};
						return;
					}
				}
				calibrationBefore = line;
			}
			event.preventDefault();
			scroller.setPointerCapture(event.pointerId);
			const { style, textStyle } = latest.current;
			// A wire starts on the terminal or wire under the press (snapped), or right where it landed.
			// What it can attach to is everything you can see on this page, every visible layer: a wire
			// on a "Wiring" layer still joins symbols on a "Devices" layer.
			const wire = tool === 'wire'
				? (() => {
					const items = latest.current.pickableItems.filter((item) => item.page === point.page);
					const reach = (event.pointerType === 'mouse' ? WIRE_REACH_MOUSE_PX : WIRE_REACH_TOUCH_PX) * point.unitsPerPx;
					return { start: snapWireEnd(items, point.page, point.x, point.y, reach), items, reach, straight: latest.current.wireStraight === true };
				})()
				: undefined;
			stroke = {
				pointerId: event.pointerId,
				tool,
				host: point.host,
				page: point.page,
				size: point.size,
				color: tool === 'callout' ? textStyle.color : style.color,
				width: style.width,
				fill: style.fill ?? null,
				dash: style.dash ?? null,
				rounded: style.rounded === true,
				shapeKind: latest.current.shapeKind ?? 'triangle',
				fontSize: textStyle.fontSize,
				cloudShape: latest.current.cloudShape,
				startX: wire ? wire.start.x : point.x,
				startY: wire ? wire.start.y : point.y,
				lastX: point.x,
				lastY: point.y,
				points: [point.x, point.y],
				unitsPerPx: point.unitsPerPx,
				shift: event.shiftKey,
				erased: new Set(),
				strut,
				wire,
			};
			if (tool === 'eraser') eraseAlong(point.x, point.y, point.x, point.y);
			else scheduleDraft();
		};

		const onPointerMove = (event: PointerEvent): void => {
			if (marquee && event.pointerId === marquee.pointerId) {
				const band = marquee;
				if (!band.moved && Math.hypot(event.clientX - band.startClientX, event.clientY - band.startClientY) < DRAG_SLOP_PX) return;
				band.moved = true;
				const point = toPage(band.host, band.size, event.clientX, event.clientY);
				band.x = point.x;
				band.y = point.y;
				const rect = {
					page: band.page,
					x: Math.min(band.startX, band.x),
					y: Math.min(band.startY, band.y),
					w: Math.abs(band.x - band.startX),
					h: Math.abs(band.y - band.startY),
				};
				latest.current.onMarquee(rect);
				// Selection updates live rather than on release, so you can see what you're catching
				// and adjust before letting go. Only when it actually changed, though: a plan sheet can
				// carry hundreds of markups and re-selecting the same twelve on every pointermove would
				// rebuild a Set and re-render the page for nothing.
				const caught = latest.current.items
					.filter((item) => item.page === band.page && item.kind !== 'comment' && markupIntersectsRect(item, rect))
					.map((item) => item.id);
				const unchanged = caught.length === band.caught.length && caught.every((id, index) => id === band.caught[index]);
				if (!unchanged) {
					band.caught = caught;
					latest.current.onSelectMany(caught);
				}
				return;
			}
			if (pan && event.pointerId === pan.pointerId) {
				scroller.scrollLeft = pan.left - (event.clientX - pan.x);
				scroller.scrollTop = pan.top - (event.clientY - pan.y);
				const now = performance.now();
				pan.samples.push({ time: now, x: event.clientX, y: event.clientY });
				while (pan.samples.length > 2 && now - pan.samples[0].time > VELOCITY_WINDOW_MS) pan.samples.shift();
				return;
			}
			if (calibrationDrag && event.pointerId === calibrationDrag.pointerId) {
				const drag = calibrationDrag;
				const point = toPage(drag.host, drag.size, event.clientX, event.clientY);
				const other = drag.end === 0 ? 1 : 0;
				const target = { x: roundUnit(point.x + drag.grabX), y: roundUnit(point.y + drag.grabY) };
				// Shift keeps the line level, plumb or at 45°, like drawing it.
				const moved = event.shiftKey ? snapSegmentEnd(drag.original.points[other * 2], drag.original.points[other * 2 + 1], target.x, target.y) : target;
				const points = drag.original.points.slice();
				points[drag.end * 2] = moved.x;
				points[drag.end * 2 + 1] = moved.y;
				latest.current.calibrationStore.set({ ...drag.original, points });
				return;
			}
			if (edit && event.pointerId === edit.pointerId) {
				const moving = edit.handle === null || edit.handle === 'box';
				if (!edit.preview && !edit.groupPreview && moving && Math.hypot(event.clientX - edit.startClientX, event.clientY - edit.startClientY) < DRAG_SLOP_PX) return;
				if (edit.group) {
					// Group move: one delta, applied to every member, all on their own page. The whole
					// group is hidden and redrawn as a preview so it follows the pointer together.
					const group = edit.group;
					const point = toPage(edit.host, edit.size, event.clientX, event.clientY);
					const box = markupsBounds(group);
					const moved = clampMoveToPage(
						box ?? { x: 0, y: 0, w: 0, h: 0 },
						point.x - edit.startX,
						point.y - edit.startY,
						edit.size.width,
						edit.size.height,
					);
					edit.groupPreview = group.map((item) => translateMarkup(item, moved.dx, moved.dy));
					edit.followers = followersOf(edit.groupPreview);
					latest.current.onPreviewMany(edit.followers.length > 0 ? [...edit.groupPreview, ...edit.followers] : edit.groupPreview);
					return;
				}
				if (!edit.preview) latest.current.onPreview(edit.original.id);
				if (edit.handle === null) {
					// A whole markup can move onto another page: it follows whichever page is under the
					// pointer, and keeps the last one while the pointer crosses the gap between two. Page
					// units are PDF points on every page, so the grab offset carries straight across.
					edit.dropTarget = pageAt(event.clientX, event.clientY) ?? edit.dropTarget;
					const point = toPage(edit.dropTarget.host, edit.dropTarget.size, event.clientX, event.clientY);
					// Clamped against the page it's landing on, not the one it started from: pages in a
					// set aren't all the same size, and the whole point of following the pointer across a
					// boundary is that it ends up somewhere visible on the new sheet.
					const moved = clampMoveToPage(
						markupBounds(edit.original),
						point.x - edit.startX,
						point.y - edit.startY,
						edit.dropTarget.size.width,
						edit.dropTarget.size.height,
					);
					edit.preview = { ...translateMarkup(edit.original, moved.dx, moved.dy), page: edit.dropTarget.page };
				} else {
					// Resizing, and moving a callout's box, stay on the markup's own page.
					const point = toPage(edit.host, edit.size, event.clientX, event.clientY);
					if (edit.handle === 'box') {
						const moved = clampMoveToPage(markupBounds(edit.original), point.x - edit.startX, point.y - edit.startY, edit.size.width, edit.size.height);
						edit.preview = edit.original.kind === 'callout'
							? moveCalloutBox(edit.original, moved.dx, moved.dy)
							: translateMarkup(edit.original, moved.dx, moved.dy);
					} else if (isWire(edit.original) && (edit.handle === 'start' || edit.handle === 'end')) {
						// A wire's end attaches to the terminal or wire it's dropped near, or lets go on empty page.
						const wirePage = edit.original.page;
						const items = latest.current.pickableItems.filter((item) => item.page === wirePage);
						const reach = (event.pointerType === 'mouse' ? WIRE_REACH_MOUSE_PX : WIRE_REACH_TOUCH_PX) * edit.unitsPerPx;
						edit.preview = dragWireEnd(edit.original, edit.handle, point.x, point.y, items, reach);
					} else {
						edit.preview = resizeMarkup(edit.original, edit.handle, point.x, point.y, event.shiftKey);
					}
				}
				// Its wires come along while it moves, not in a jump when it's dropped.
				if (edit.preview) {
					const followers = followersOf([edit.preview]);
					if (followers.length > 0 || edit.followers.length > 0) {
						edit.followers = followers;
						latest.current.onPreviewMany(followers);
					}
				}
				scheduleDraft();
				return;
			}
			if (poly && !stroke && event.pointerType === 'mouse') {
				const point = toPage(poly.host, poly.size, event.clientX, event.clientY);
				poly.hover = { x: point.x, y: point.y };
				scheduleDraft();
				return;
			}
			if (!stroke || event.pointerId !== stroke.pointerId) return;
			const coalesced = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
			const samples = coalesced.length > 0 ? coalesced : [event];
			const collectsPoints = stroke.tool === 'pen' || stroke.tool === 'highlighter' || (stroke.tool === 'cloud' && stroke.cloudShape === 'freeform');
			for (const sample of samples) {
				const point = toPage(stroke.host, stroke.size, sample.clientX, sample.clientY);
				if (stroke.tool === 'eraser') {
					eraseAlong(stroke.lastX, stroke.lastY, point.x, point.y);
				} else if (collectsPoints) {
					if (Math.hypot(point.x - stroke.lastX, point.y - stroke.lastY) < MIN_SAMPLE_PX * stroke.unitsPerPx) continue;
					stroke.points.push(point.x, point.y);
				}
				stroke.lastX = point.x;
				stroke.lastY = point.y;
			}
			stroke.shift = event.shiftKey;
			if (stroke.tool !== 'eraser') scheduleDraft();
		};

		const onPointerUp = (event: PointerEvent): void => {
			if (pan && event.pointerId === pan.pointerId) {
				const finished = pan;
				release(event.pointerId);
				pan = null;
				delete scroller.dataset.dragging;
				// Mouse drags stop where they're let go; a finger or pen flick keeps gliding. Only movement
				// in the last moment counts, so pausing before lifting doesn't fling.
				if (finished.pointerType !== 'mouse') {
					const now = performance.now();
					const recent = finished.samples.filter((sample) => now - sample.time <= VELOCITY_WINDOW_MS);
					if (recent.length >= 2) {
						const first = recent[0];
						const last = recent[recent.length - 1];
						const span = Math.max(1, last.time - first.time);
						const velocityX = (last.x - first.x) / span;
						const velocityY = (last.y - first.y) / span;
						if (Math.hypot(velocityX, velocityY) > MOMENTUM_MIN_START_PX_PER_MS) startMomentum(velocityX, velocityY);
					}
				}
				return;
			}
			if (calibrationDrag && event.pointerId === calibrationDrag.pointerId) {
				// The line stays where it was let go; the scale panel reads its length from the store.
				calibrationDrag = null;
				release(event.pointerId);
				return;
			}
			if (placeTap && event.pointerId === placeTap.pointerId) {
				const tap = placeTap;
				placeTap = null;
				release(event.pointerId);
				if (Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY) > TAP_MOVE_PX) return;
				if (event.pointerType === 'touch') suppressGhostClick();
				placeAt(tap.tool, tap.point);
				return;
			}
			if (marquee && event.pointerId === marquee.pointerId) {
				const band = marquee;
				marquee = null;
				release(event.pointerId);
				latest.current.onMarquee(null);
				// A press that never travelled is a click on blank page: clear the selection rather
				// than leaving whatever a zero-size marquee happened to graze.
				if (!band.moved) latest.current.onSelectMany([]);
				else if (event.pointerType === 'touch') suppressGhostClick();
				return;
			}
			if (edit && event.pointerId === edit.pointerId) {
				const finished = edit;
				edit = null;
				release(event.pointerId);
				clearDraft();
				if (finished.group) {
					if (finished.groupPreview) {
						const moved = Date.now();
						latest.current.onUpdateMany(finished.groupPreview.map((item) => ({ ...item, updatedAt: moved })));
					}
					latest.current.onPreviewMany([]);
					return;
				}
				if (finished.preview) {
					// The store routes the wires again as it saves (the same routeWires), in the same Undo step.
					latest.current.onUpdate({ ...finished.preview, updatedAt: Date.now() });
					latest.current.onPreview(null);
					if (finished.followers.length > 0) latest.current.onPreviewMany([]);
				} else if (finished.handle === null && finished.original.kind === 'comment') {
					// A tap on a pin opens it; a drag only moves it.
					if (event.pointerType === 'touch') suppressGhostClick();
					latest.current.onOpenComment(finished.original);
				}
				return;
			}
			if (!stroke || event.pointerId !== stroke.pointerId) return;
			const finished = stroke;
			stroke = null;
			clearDraft();
			release(event.pointerId);
			if (finished.tool === 'eraser') {
				if (finished.erased.size > 0) latest.current.onEraseCommit(Array.from(finished.erased));
				return;
			}
			if (finished.tool === 'calibrate') {
				// Nothing is saved as markup: the line stays up for fine-tuning while the viewer asks how
				// long it really is. A slip keeps whatever line was there before.
				const line = buildMarkup(finished, 'calibration', true, null);
				if (isWorthKeeping(line, finished.unitsPerPx)) {
					latest.current.calibrationStore.set(line);
					latest.current.onCalibrate(finished.page);
				} else {
					latest.current.calibrationStore.set(calibrationBefore);
				}
				return;
			}
			if (finished.tool === 'callout') {
				// Placed, then straight into typing; an empty callout isn't kept.
				latest.current.onStartText(placeCallout(finished, createMarkupId(), latest.current.author), true);
				return;
			}
			const markup = buildMarkup(finished, createMarkupId(), true, latest.current.author);
			if (!isWorthKeeping(markup, finished.unitsPerPx)) return;
			// A wire's corners are exact: simplifying could only knock them off square.
			if (markup.kind === 'ink' && !markup.wire) markup.points = simplifyPoints(markup.points, INK_SIMPLIFY_PX * finished.unitsPerPx);
			latest.current.onCommit(markup);
		};

		const onPointerCancel = (event: PointerEvent): void => {
			const owns = (stroke && stroke.pointerId === event.pointerId)
				|| (edit && edit.pointerId === event.pointerId)
				|| (pan && pan.pointerId === event.pointerId)
				|| (placeTap && placeTap.pointerId === event.pointerId)
				|| (marquee && marquee.pointerId === event.pointerId)
				|| (calibrationDrag && calibrationDrag.pointerId === event.pointerId);
			if (owns) cancelGesture();
		};

		// Pointer events come before touch events, so this runs right after the pointerup that opened
		// the panel. Cancelling touchend stops the click the phone would otherwise send.
		const onTouchEnd = (event: TouchEvent): void => {
			if (performance.now() > suppressTouchClickUntil) return;
			suppressTouchClickUntil = 0;
			if (event.cancelable) event.preventDefault();
		};

		const isTyping = (target: EventTarget | null): boolean => {
			const element = target as HTMLElement | null;
			return Boolean(element && (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.isContentEditable));
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.code !== 'Space' || isTyping(event.target)) return;
			event.preventDefault();
			if (!latest.current.spaceHeldRef.current) {
				latest.current.spaceHeldRef.current = true;
				scroller.dataset.spacePan = 'true';
			}
		};
		const onKeyUp = (event: KeyboardEvent): void => {
			if (event.code !== 'Space') return;
			latest.current.spaceHeldRef.current = false;
			delete scroller.dataset.spacePan;
		};

		// "Pick it up, turn it, put it down": a Space tap while dragging something (markupTurn.ts)
		// turns it 90° (useSymbolPlacement decides it was a tap and calls this). A press that hasn't
		// moved yet still counts: the turned copy becomes the preview, and letting go saves it.
		const rotateDrag = (): boolean => {
			if (!edit || edit.group || edit.handle !== null || !canTurnQuarter([edit.original])) return false;
			edit.original = turnSelectionQuarter([edit.original])[0];
			if (edit.preview) {
				edit.preview = turnSelectionQuarter([edit.preview])[0];
			} else {
				latest.current.onPreview(edit.original.id);
				edit.preview = edit.original;
			}
			scheduleDraft();
			return true;
		};
		const rotateDragRef = latest.current.rotateDragRef;
		if (rotateDragRef) rotateDragRef.current = rotateDrag;

		scroller.addEventListener('pointerdown', onPointerDown);
		window.addEventListener('pointerup', forgetTouch, true);
		window.addEventListener('pointercancel', forgetTouch, true);
		scroller.addEventListener('pointermove', onPointerMove);
		scroller.addEventListener('pointerup', onPointerUp);
		scroller.addEventListener('pointercancel', onPointerCancel);
		scroller.addEventListener('touchend', onTouchEnd, { passive: false });
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);
		return () => {
			scroller.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointerup', forgetTouch, true);
			window.removeEventListener('pointercancel', forgetTouch, true);
			scroller.removeEventListener('pointermove', onPointerMove);
			scroller.removeEventListener('pointerup', onPointerUp);
			scroller.removeEventListener('pointercancel', onPointerCancel);
			scroller.removeEventListener('touchend', onTouchEnd);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			stopMomentum();
			// Switching tool (or closing) keeps a path or area that's far enough along.
			finishPoly();
			latest.current.polyControlsRef.current = null;
			if (rotateDragRef?.current === rotateDrag) rotateDragRef.current = null;
			cancelGesture();
			latest.current.spaceHeldRef.current = false;
			delete scroller.dataset.markupTool;
			delete scroller.dataset.spacePan;
		};
	}, [draftStore, scrollerRef, tool]);

	// The symbol tool is a tap tool, so one finger scrolls the page with it (PdfViewer.module.css).
	// Not while a strut is picked: that's dragged out, so the finger has to draw. Runs after the
	// effect above, which sets the plain tool name.
	const drawsRun = tool === 'symbol' && Boolean(symbolById(options.symbolId)?.run);
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || tool !== 'symbol') return;
		scroller.dataset.markupTool = drawsRun ? 'strut' : 'symbol';
	}, [drawsRun, scrollerRef, tool]);

	// The same for the Shapes tool: a polygon or polyline is put down a tap at a time, so one finger
	// scrolls; a triangle or diamond is dragged out, so the finger draws.
	const placesPoints = tool === 'shape' && isPointShape(options.shapeKind ?? 'triangle');
	React.useEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller || tool !== 'shape') return;
		scroller.dataset.markupTool = placesPoints ? 'shapePoints' : 'shape';
	}, [placesPoints, scrollerRef, tool]);

	// Picking a different shape mid-polygon finishes the one in progress, the way changing tool does,
	// rather than quietly starting a new one on the next tap and losing it.
	const shapeKind = options.shapeKind;
	const polyControlsRef = options.polyControlsRef;
	React.useEffect(() => () => polyControlsRef.current?.finish(), [polyControlsRef, shapeKind]);
}
