// Markup lives in PDF page units: pdf.js's viewport at scale 1 (points, with the page's own
// rotation applied). Everything is drawn in those units and scaled with the page, so a cloud
// drawn at 300% sits on the same receptacle at 100%, on a phone or a 4K monitor. Stroke widths
// and font sizes are page units too, which is why ink and text grow as you zoom in, like paper.

import { symbolById, symbolHasBody } from './markupSymbols';

export type MarkupTool =
	| 'select'
	| 'pen'
	| 'highlighter'
	| 'eraser'
	| 'line'
	| 'arrow'
	| 'rect'
	| 'ellipse'
	/** Triangle, diamond, polygon or polyline: which one is a preference (MarkupPrefs.shapeKind). */
	| 'shape'
	| 'cloud'
	| 'callout'
	| 'move'
	| 'stamp'
	| 'symbol'
	| 'comment'
	| 'length'
	| 'path'
	| 'area'
	| 'calibrate'
	/** Not a drawing tool: drags a box and counts the circuit labels inside it (useCircuitCount.ts). */
	| 'count'
	/** Drawings only: tap a box or ellipse to fill it, or empty page to colour the page. */
	| 'bucket'
	/** Drag from a symbol's terminal to another, or onto a wire to tee off it (wires.ts). */
	| 'wire'
	| 'text';

type MarkupBase = {
	id: string;
	/** 1-based page number. */
	page: number;
	color: string;
	/** Stroke width in page units (unused by text). */
	width: number;
	createdAt: number;
	updatedAt: number;
	/**
	 * The layer it's on (markupLayers.ts). Absent means the base layer, which is also what every
	 * markup drawn before layers existed, or by an older version of the app, reads as. Deliberately
	 * NOT checked by isMarkup: a malformed layer id must never make a markup vanish, so layerOf()
	 * treats anything it doesn't recognise as base instead.
	 */
	layerId?: string;
	/**
	 * Where it sits in the stack on its layer: Bring to front / Send to back set it. Absent, it
	 * stacks by createdAt (newest on top), which is what every markup did before this existed and
	 * what older apps still do. Same scale as createdAt, so the two sort together.
	 */
	order?: number;
	/**
	 * Who saved it last, stamped by the markup store on every save. It's how a collaborator drawing
	 * on a layer you've hidden gets named in the notice that tells you so (hiddenLayerNotices.ts).
	 * Not checked by isMarkup, like layerId: apps from before it ignore it, and a markup without one
	 * (or with a mangled one) just reads as "someone".
	 */
	editedBy?: MarkupAuthor;
};

/** Who made a callout or stamp. The name is a snapshot, so it still reads right if they leave. */
export type MarkupAuthor = { id: string; name: string };

/**
 * A line's style other than solid. Absent is solid, and so is anything this app doesn't know:
 * like layerId it's deliberately NOT checked by isMarkup (read it through markupDash), so a bad
 * value can never make a markup vanish, and apps from before line styles simply draw it solid.
 */
export type LineStyle = 'dashed' | 'dotted';

export type InkMarkup = MarkupBase & {
	kind: 'ink';
	/** Flat [x0, y0, x1, y1, …] in page units. */
	points: number[];
	highlighter?: boolean;
	dash?: LineStyle;
	/**
	 * Drawn point to point in straight lines instead of smoothed: a polyline, or with `closed` a
	 * polygon (the Shapes tool). A pen stroke under the hood so an app from before shapes still draws
	 * it, smoothed and open, rather than dropping it.
	 */
	straight?: boolean;
	/** Straight only: joined back to the first point, which makes it a polygon and fillable. */
	closed?: boolean;
	/** A polygon's fill (#rrggbb), like a box's. Read it through markupFill. */
	fill?: string;
	/**
	 * A wire (wires.ts): always `straight`, so an app from before wires draws it as a polyline.
	 * Not checked by isMarkup; read it through wireInfo(), and a mangled one is plain straight ink.
	 */
	wire?: WireInfo;
};

/**
 * What a wire's end is attached to: a symbol's terminal (its index in symbolTerminals), or a point
 * a fraction of the way along another wire (a tee), or down a rail (`side` says which of a rail
 * pair's two, `along` from its top). The ids stay when the thing they name is
 * deleted, so Undo of the delete reconnects the wire by itself; until then that end is loose.
 */
export type WireAnchor = { id: string; terminal: number } | { id: string; along: number; side?: 'left' | 'right' };

/** How a wire end is drawn: a junction dot where it tees onto a wire, a hollow ring where it lost its symbol. */
export type WireEndMark = 'tee' | 'loose';

export type WireInfo = {
	from?: WireAnchor;
	to?: WireAnchor;
	/** 'h' or 'v': square, its first run going that way, one bend. 'straight': point to point. */
	route: 'h' | 'v' | 'straight';
	/**
	 * Routed with a step in it (two bends, not one) to keep off another wire or its own symbol
	 * (wireRouting.ts). Where the step is, is read from the points: the middle run of the three.
	 */
	jog?: true;
	/**
	 * Kept by the markup store in the same change that causes them (wires.ts followWires), so the
	 * page, the card thumbnail and the PDF export draw the ends without looking anything up.
	 */
	fromEnd?: WireEndMark;
	toEnd?: WireEndMark;
	/**
	 * Its wire number (wireNumbers.ts): the same on every wire of a connected net, given by the
	 * markup store on pages with rails, and kept once given. A string so "100A" or "X1" fit.
	 */
	number?: string;
};

/** Lines, arrows, and move markers (a dashed arrow from where a thing is to where it goes). */
export type SegmentMarkup = MarkupBase & { kind: 'line' | 'arrow' | 'move'; x1: number; y1: number; x2: number; y2: number; dash?: LineStyle };

export type BoxMarkup = MarkupBase & {
	kind: 'rect' | 'ellipse';
	x: number;
	y: number;
	w: number;
	h: number;
	/**
	 * Filled with this colour (#rrggbb) under the outline; absent, outline only. Apps from before
	 * fill ignore it and draw the outline, so nothing is lost on them, just not filled.
	 */
	fill?: string;
	/**
	 * Turned this many degrees clockwise about the centre of its box (x/y/w/h stay the unturned
	 * box, exactly like a symbol's). Absent is upright. Apps from before rotation draw it upright.
	 */
	rotation?: number;
	dash?: LineStyle;
	/**
	 * Rectangles only: a triangle (point up) or a diamond drawn inside the box instead of the box
	 * itself. A field rather than its own kind so it keeps everything a box has (fill, turning,
	 * resizing, line style), and so an app from before shapes draws a plain rectangle instead of
	 * dropping it. Read it through markupBoxShape.
	 */
	shape?: BoxShape;
	/** A plain rectangle only: rounded corners. Older apps draw them square. */
	rounded?: boolean;
	/**
	 * Rectangles only: a pair of ladder rails (rails.ts). The box's left and right edges are the
	 * rails, its top and bottom their ends, so moving and resizing the pair come with the box, and
	 * an app from before rails draws a plain rectangle where they are. Read it through railsInfo().
	 */
	rails?: RailsInfo;
};

/** A rail pair's details: the labels on top of each rail (wire numbers, usually) and whether a
 *  control transformer's secondary feeds them across the top. */
export type RailsInfo = { left: string; right: string; transformer?: boolean };

/** A rail pair (rails.ts). Checked here, by shape, so geometry code can leave rails out without importing rails.ts. */
export function isRailsMarkup(markup: Markup): markup is BoxMarkup & { kind: 'rect'; rails: RailsInfo } {
	if (markup.kind !== 'rect' || !markup.rails || typeof markup.rails !== 'object') return false;
	return typeof markup.rails.left === 'string' && typeof markup.rails.right === 'string';
}

/** A box drawn as something other than a rectangle (BoxMarkup.shape). */
export type BoxShape = 'triangle' | 'diamond';

/** The Shapes tool's choices: two drawn as a box is, two put down a point at a time. */
export type ShapeKind = BoxShape | 'polygon' | 'polyline';

export const SHAPE_KINDS: readonly ShapeKind[] = ['triangle', 'diamond', 'polygon', 'polyline'];

/** Polygon and polyline are put down a tap per point, like a measured path or area. */
export function isPointShape(kind: ShapeKind): kind is 'polygon' | 'polyline' {
	return kind === 'polygon' || kind === 'polyline';
}

/** A revision cloud: a closed outline (four corners for a rectangle cloud) drawn with scallops. */
export type CloudMarkup = MarkupBase & {
	kind: 'cloud';
	/** Flat [x0, y0, x1, y1, …] corners, closed back to the first. */
	points: number[];
	/** Length of one scallop in page units, fixed when it's drawn so it looks right at that zoom. */
	arc: number;
};

export type TextMarkup = MarkupBase & {
	kind: 'text';
	x: number;
	y: number;
	/** Wrap width in page units. */
	w: number;
	/** Last measured height in page units, used for selecting and erasing. */
	h: number;
	text: string;
	fontSize: number;
	/** White backing so text stays readable over busy linework. On unless turned off. */
	background?: boolean;
	/** Circuit lines in it get phase colours (circuitColors.ts). Absent: plain text. */
	circuitColors?: CircuitColors;
	/** Drawn as a table, a row per line, the first a header (the Count card's tables). Older apps show plain text. */
	table?: boolean;
	/** Turned clockwise about the centre of its box, like a rectangle's (BoxMarkup.rotation). */
	rotation?: number;
};

export type CircuitColorScheme = 'ca' | 'us208' | 'us480' | 'iec';

/** The wire colour scheme and panel phases a text's circuit numbers were coloured with. */
export type CircuitColors = { scheme: CircuitColorScheme; phases: 1 | 3 };

/** A boxed note with a leader arrow pointing at the thing it's about. */
export type CalloutMarkup = MarkupBase & {
	kind: 'callout';
	/** Where the arrow points. */
	tipX: number;
	tipY: number;
	x: number;
	y: number;
	w: number;
	/** Last measured height of the box, author line included. */
	h: number;
	text: string;
	fontSize: number;
	author?: MarkupAuthor;
	/** Circuit lines in it get phase colours (circuitColors.ts). Absent: plain text. */
	circuitColors?: CircuitColors;
};

export type StampPreset =
	| 'rfi'
	| 'approved'
	| 'reviewed'
	| 'revise'
	| 'rejected'
	| 'hold'
	| 'void'
	| 'fieldVerify'
	| 'asBuilt'
	| 'notInContract'
	| 'custom';

export type StampMarkup = MarkupBase & {
	kind: 'stamp';
	x: number;
	y: number;
	w: number;
	h: number;
	stamp: StampPreset;
	/** The stamp's word, stored as placed so everyone sees the same thing whatever their language. */
	label: string;
	/** The typed part: the RFI number, or the whole wording of a custom stamp. */
	text: string;
	author?: MarkupAuthor;
};

/** A symbol from the library (markupSymbols.tsx), placed as a box and turned to any angle. */
export type SymbolMarkup = MarkupBase & {
	kind: 'symbol';
	/**
	 * The box is always the symbol's own unrotated footprint — rotation is applied as a transform
	 * around its centre at render, hit-test and resize time, never baked into x/y/w/h. (An earlier
	 * version pre-rotated the box and swapped w/h on each turn; decoupling it made drawing a
	 * selection rotate handle straightforward without touching every other quarter-turn case.)
	 */
	x: number;
	y: number;
	w: number;
	h: number;
	/** Library id. One this version doesn't know shows as a placeholder rather than vanishing. */
	symbol: string;
	/**
	 * Degrees clockwise. Space and the Rotate button still turn it in quarter steps; the rotate
	 * handle turns it to any angle. Apps from before free rotation only accept 0/90/180/270 and
	 * leave out a symbol at any other angle until they update (pre-beta, so that's fine).
	 */
	rotation: number;
	/**
	 * Schematic symbols: its name on the drawing (CR1, PB2, M1), shown upright beside it whichever
	 * way it's turned. Absent: no label. Apps from before labels ignore it.
	 */
	label?: string;
	/** A symbol with a body (a pilot lamp's lens): the colour it's painted (#rrggbb). Read it through markupFill. */
	fill?: string;
};

/** The longest label a symbol keeps: room for "CR12-3" with plenty to spare, never a paragraph. */
export const MAX_SYMBOL_LABEL = 24;

/**
 * A run of strut channel, dragged to length: a band `thickness` page units across, centred on the
 * line from (x1, y1) to (x2, y2). Any angle, and stretched by its two ends like a line, so the
 * thickness never changes when the length does (a symbol box scales both ways, which is wrong for
 * this). `width` is its outline, stored rather than derived so rendering and export just use it.
 */
export type StrutMarkup = MarkupBase & {
	kind: 'strut';
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	thickness: number;
	/** Library id (strut158Top…), for its name. One this version doesn't know still draws. */
	symbol: string;
};

/**
 * A comment pin. The pin keeps the same size on screen at any zoom, so only its point is stored.
 * Numbers come from a counter in the document and only ever go up, so "comment 4" never changes
 * meaning when comment 3 is deleted.
 */
export type CommentMarkup = MarkupBase & {
	kind: 'comment';
	x: number;
	y: number;
	number: number;
	text: string;
	status: 'open' | 'resolved';
	resolvedAt?: number;
	resolvedBy?: MarkupAuthor;
	author?: MarkupAuthor;
};

/**
 * A reply to a comment. Stored in their own map rather than inside the comment, so two people
 * replying at once (Stage 4) both land instead of one overwriting the other.
 */
export type MarkupReply = {
	id: string;
	commentId: string;
	text: string;
	author?: MarkupAuthor;
	createdAt: number;
	updatedAt: number;
};

export type MeasureSystem = 'imperial' | 'metric';

/**
 * A page's scale, so measurements read in real units. Kept per page: a plan set mixes 1/4" floor
 * plans, 1-1/2" details and 1:100 site plans. Synced with the rest of the markup.
 */
export type PageScale = {
	page: number;
	system: MeasureSystem;
	/** Real inches (imperial) or real millimetres (metric) that one page unit (a PDF point) stands for. */
	realPerUnit: number;
	/** Metric only: show millimetres or metres. */
	metricUnit?: 'mm' | 'm';
	/** The standard scale it was picked from; absent when calibrated from a known dimension. */
	preset?: string;
	updatedAt: number;
};

/** A measurement: a length (two points), a path (a run of points) or an area (a closed outline). */
export type MeasureMarkup = MarkupBase & {
	kind: 'measure';
	mode: 'length' | 'path' | 'area';
	/** Flat [x0, y0, x1, y1, …] in page units. */
	points: number[];
};

export type Markup = InkMarkup | SegmentMarkup | BoxMarkup | CloudMarkup | TextMarkup | CalloutMarkup | StampMarkup | SymbolMarkup | StrutMarkup | CommentMarkup | MeasureMarkup;

/** Markups that are typed into after they're placed. */
export type TypedMarkup = TextMarkup | CalloutMarkup | StampMarkup;

// Strong colours that survive being printed or sent as a PDF: red for changes, blue for notes,
// green for approved, orange, purple, and black.
export const MARKUP_PEN_COLORS = ['#e02424', '#1c64f2', '#0e9f6e', '#ff8a00', '#9333ea', '#111827'] as const;
export const MARKUP_HIGHLIGHTER_COLORS = ['#facc15', '#4ade80', '#f472b6', '#60a5fa', '#fb923c'] as const;
/** Box fills: light, so a filled shape's outline and anything written on it still read. */
export const MARKUP_FILL_COLORS = ['#dcebd9', '#d6e4f7', '#f7e7c2'] as const;
export const MARKUP_PEN_WIDTHS = [1.5, 3, 6] as const;
export const MARKUP_HIGHLIGHTER_WIDTHS = [10, 18, 28] as const;
export const MARKUP_TEXT_SIZES = [10, 14, 20, 28] as const;
export const HIGHLIGHTER_OPACITY = 0.35;
/** Text box padding in page units, matched by the CSS (see .textItem). */
export const TEXT_PADDING_UNITS = 3;

/**
 * The stamp set. RFI numbers come from whatever system the team already uses, so the number is
 * typed, never generated. "Custom" is typed wording for everything this list doesn't cover.
 */
export const MARKUP_STAMPS: ReadonlyArray<{ preset: StampPreset; labelKey: string; color: string; input?: 'number' | 'label' }> = [
	{ preset: 'rfi', labelKey: 'documents.markupStampRfi', color: '#9333ea', input: 'number' },
	{ preset: 'approved', labelKey: 'documents.markupStampApproved', color: '#0e9f6e' },
	{ preset: 'reviewed', labelKey: 'documents.markupStampReviewed', color: '#1c64f2' },
	{ preset: 'revise', labelKey: 'documents.markupStampRevise', color: '#ff8a00' },
	{ preset: 'rejected', labelKey: 'documents.markupStampRejected', color: '#e02424' },
	{ preset: 'hold', labelKey: 'documents.markupStampHold', color: '#ff8a00' },
	{ preset: 'void', labelKey: 'documents.markupStampVoid', color: '#e02424' },
	{ preset: 'fieldVerify', labelKey: 'documents.markupStampFieldVerify', color: '#ff8a00' },
	{ preset: 'asBuilt', labelKey: 'documents.markupStampAsBuilt', color: '#1c64f2' },
	{ preset: 'notInContract', labelKey: 'documents.markupStampNotInContract', color: '#111827' },
	{ preset: 'custom', labelKey: 'documents.markupStampCustom', color: '#e02424', input: 'label' },
];

export function stampDefinition(preset: StampPreset): (typeof MARKUP_STAMPS)[number] {
	return MARKUP_STAMPS.find((entry) => entry.preset === preset) ?? MARKUP_STAMPS[0];
}

export function createMarkupId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const isNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);

function isAuthor(value: unknown): boolean {
	if (value === undefined) return true;
	const author = value as Partial<MarkupAuthor> | null;
	return Boolean(author && typeof author.id === 'string' && typeof author.name === 'string');
}

/** Anything read back from storage (and, later, from other devices) is checked before it's drawn. */
/** Where a markup sits in the stack: its order if it has a usable one, otherwise when it was made. */
export function markupStackKey(markup: Pick<Markup, 'order' | 'createdAt'>): number {
	return typeof markup.order === 'number' && Number.isFinite(markup.order) ? markup.order : markup.createdAt;
}

/**
 * Bottom first, the order everything draws and picks in (the page, thumbnails, the PDF export).
 * Ties fall back to the id, so every device stacks them the same way.
 */
export function compareMarkupStack(left: Markup, right: Markup): number {
	return markupStackKey(left) - markupStackKey(right) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
}

/**
 * New `order` values that move `ids` to the top (front) or bottom (back) of everything in `items`,
 * keeping their order among themselves. Only the moved markups change; returns id -> order.
 */
export function restackOrders(items: readonly Markup[], ids: ReadonlySet<string>, direction: 'front' | 'back'): Map<string, number> {
	const moving = items.filter((item) => ids.has(item.id)).sort(compareMarkupStack);
	const staying = items.filter((item) => !ids.has(item.id));
	const result = new Map<string, number>();
	if (moving.length === 0) return result;
	if (direction === 'front') {
		const top = staying.reduce((max, item) => Math.max(max, markupStackKey(item)), -Infinity);
		const start = Number.isFinite(top) ? top : markupStackKey(moving[0]);
		moving.forEach((item, index) => result.set(item.id, start + index + 1));
	} else {
		const bottom = staying.reduce((min, item) => Math.min(min, markupStackKey(item)), Infinity);
		const start = Number.isFinite(bottom) ? bottom : markupStackKey(moving[0]);
		moving.forEach((item, index) => result.set(item.id, start - moving.length + index));
	}
	return result;
}

/**
 * A box's fill, or null for none. Anything that isn't a plain #rrggbb (a newer app's idea of a
 * fill, or junk) draws as no fill rather than failing the markup: the outline still shows.
 */
/** Markup that turns about the centre of its own box: rectangles, ellipses, text and symbols. */
export type RotatableMarkup = BoxMarkup | TextMarkup | SymbolMarkup;

export function isRotatable(markup: Markup): markup is RotatableMarkup {
	// Rails stand upright: a ladder on its side is a different drawing.
	return (markup.kind === 'rect' && !isRailsMarkup(markup)) || markup.kind === 'ellipse' || markup.kind === 'text' || markup.kind === 'symbol';
}

/** An angle the way it's stored: degrees clockwise, from 0 up to (not including) 360, to a tenth. */
export function normalizeRotation(degrees: number): number {
	if (!Number.isFinite(degrees)) return 0;
	const tenths = Math.round(degrees * 10) % 3600;
	// `+ 0` turns a -0 into a plain 0, so "upright" never stores as something that isn't falsy.
	return (tenths < 0 ? tenths + 3600 : tenths) / 10 + 0;
}

/** How far it's turned, in degrees clockwise. 0 for anything that doesn't turn, or a value that makes no sense. */
export function markupRotation(markup: Markup): number {
	if (!isRotatable(markup)) return 0;
	return typeof markup.rotation === 'number' ? normalizeRotation(markup.rotation) : 0;
}

/** Markup that can hold a fill: boxes and ellipses (triangles and diamonds are boxes), and polygons. */
export type FillableMarkup = BoxMarkup | InkMarkup | SymbolMarkup;

export function isFillableMarkup(markup: Markup): markup is FillableMarkup {
	return (markup.kind === 'rect' && !isRailsMarkup(markup))
		|| markup.kind === 'ellipse'
		|| (markup.kind === 'ink' && isPolygon(markup))
		|| (markup.kind === 'symbol' && symbolHasBody(symbolById(markup.symbol)));
}

/** A schematic symbol, which can carry a label (CR1). Other symbols don't offer one. */
export function isLabelledSymbol(markup: Markup): markup is SymbolMarkup {
	return markup.kind === 'symbol' && symbolById(markup.symbol)?.category === 'schematic';
}

export function markupFill(markup: Markup): string | null {
	if (!isFillableMarkup(markup)) return null;
	return typeof markup.fill === 'string' && /^#[0-9a-f]{6}$/i.test(markup.fill) ? markup.fill : null;
}

/** A straight-edged pen stroke (the Shapes tool's polygon and polyline). */
// These guards narrow to an intersection, not the bare type: a freehand InkMarkup is still an
// InkMarkup, so `markup is InkMarkup` would wrongly rule pen strokes out of the `else` branch.
export function isStraightInk(markup: Markup): markup is InkMarkup & { straight: true } {
	return markup.kind === 'ink' && markup.straight === true && !markup.highlighter;
}

/** A polygon: straight edges joined back to the start (needs three points to enclose anything). */
export function isPolygon(markup: Markup): markup is InkMarkup & { straight: true; closed: true } {
	return isStraightInk(markup) && markup.closed === true && markup.points.length >= 6;
}

/** What a rectangle is drawn as: a triangle, a diamond, or null for the rectangle itself (and for anything else). */
export function markupBoxShape(markup: Markup): BoxShape | null {
	if (markup.kind !== 'rect') return null;
	return markup.shape === 'triangle' || markup.shape === 'diamond' ? markup.shape : null;
}

/** A plain rectangle, the only thing that takes rounded corners. */
export function isRoundable(markup: Markup): markup is BoxMarkup & { kind: 'rect' } {
	return markup.kind === 'rect' && markupBoxShape(markup) === null && !isRailsMarkup(markup);
}

export function markupRounded(markup: Markup): boolean {
	return isRoundable(markup) && markup.rounded === true;
}

/** The kinds a line style applies to: pen strokes, lines, arrows, rectangles and ellipses. */
export function isDashableKind(kind: string): kind is 'ink' | 'line' | 'arrow' | 'rect' | 'ellipse' {
	return kind === 'ink' || kind === 'line' || kind === 'arrow' || kind === 'rect' || kind === 'ellipse';
}

/** Its line style, or null for solid (and for anything that has none: highlighter, clouds, symbols…). */
export function markupDash(markup: Markup): LineStyle | null {
	if (!isDashableKind(markup.kind) || (markup.kind === 'ink' && markup.highlighter)) return null;
	const dash = (markup as { dash?: unknown }).dash;
	return dash === 'dashed' || dash === 'dotted' ? dash : null;
}

/**
 * The dash pattern for a line style at a stroke width, in page units, for the page, the thumbnail
 * and the PDF alike. Caps are round, which adds half a width to each end of every dash: dashed
 * reads as 4w on, 2w off, and dotted's zero-length dashes become round dots a width across.
 */
export function lineDashArray(style: LineStyle | null, width: number): number[] | null {
	if (style === 'dashed') return [width * 3, width * 3];
	if (style === 'dotted') return [0, width * 2.5];
	return null;
}

export function isMarkup(value: unknown): value is Markup {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<Markup>;
	if (typeof candidate.id !== 'string' || !isNumber(candidate.page) || typeof candidate.color !== 'string' || !isNumber(candidate.width)) {
		return false;
	}
	switch (candidate.kind) {
		case 'ink':
			return Array.isArray((candidate as InkMarkup).points) && (candidate as InkMarkup).points.length >= 2;
		case 'line':
		case 'arrow':
		case 'move': {
			const segment = candidate as SegmentMarkup;
			return [segment.x1, segment.y1, segment.x2, segment.y2].every(isNumber);
		}
		case 'rect':
		case 'ellipse': {
			const box = candidate as BoxMarkup;
			return [box.x, box.y, box.w, box.h].every(isNumber);
		}
		case 'cloud': {
			const cloud = candidate as CloudMarkup;
			return Array.isArray(cloud.points) && cloud.points.length >= 6 && cloud.points.every(isNumber) && isNumber(cloud.arc) && cloud.arc > 0;
		}
		case 'text': {
			const text = candidate as TextMarkup;
			return typeof text.text === 'string' && [text.x, text.y, text.w, text.h, text.fontSize].every(isNumber);
		}
		case 'callout': {
			const callout = candidate as CalloutMarkup;
			return typeof callout.text === 'string'
				&& [callout.tipX, callout.tipY, callout.x, callout.y, callout.w, callout.h, callout.fontSize].every(isNumber)
				&& isAuthor(callout.author);
		}
		case 'stamp': {
			const stamp = candidate as StampMarkup;
			return typeof stamp.label === 'string'
				&& typeof stamp.text === 'string'
				&& typeof stamp.stamp === 'string'
				&& [stamp.x, stamp.y, stamp.w, stamp.h].every(isNumber)
				&& stamp.w > 0
				&& stamp.h > 0
				&& isAuthor(stamp.author);
		}
		case 'symbol': {
			const symbol = candidate as SymbolMarkup;
			return typeof symbol.symbol === 'string'
				&& [symbol.x, symbol.y, symbol.w, symbol.h].every(isNumber)
				&& symbol.w > 0
				&& symbol.h > 0
				&& isNumber(symbol.rotation)
				&& (symbol.label === undefined || (typeof symbol.label === 'string' && symbol.label.length <= MAX_SYMBOL_LABEL));
		}
		case 'strut': {
			const strut = candidate as StrutMarkup;
			return typeof strut.symbol === 'string'
				&& [strut.x1, strut.y1, strut.x2, strut.y2, strut.thickness].every(isNumber)
				&& strut.thickness > 0;
		}
		case 'comment': {
			const comment = candidate as CommentMarkup;
			return typeof comment.text === 'string'
				&& [comment.x, comment.y, comment.number].every(isNumber)
				&& (comment.status === 'open' || comment.status === 'resolved')
				&& isAuthor(comment.author)
				&& isAuthor(comment.resolvedBy);
		}
		case 'measure': {
			const measure = candidate as MeasureMarkup;
			const minimum = measure.mode === 'area' ? 6 : 4;
			return (measure.mode === 'length' || measure.mode === 'path' || measure.mode === 'area')
				&& Array.isArray(measure.points)
				&& measure.points.length >= minimum
				&& measure.points.length % 2 === 0
				&& measure.points.every(isNumber);
		}
		default:
			return false;
	}
}

export function isPageScale(value: unknown): value is PageScale {
	if (!value || typeof value !== 'object') return false;
	const scale = value as Partial<PageScale>;
	return isNumber(scale.page)
		&& (scale.system === 'imperial' || scale.system === 'metric')
		&& isNumber(scale.realPerUnit)
		&& (scale.realPerUnit as number) > 0
		&& (scale.metricUnit === undefined || scale.metricUnit === 'mm' || scale.metricUnit === 'm');
}

export function isMarkupReply(value: unknown): value is MarkupReply {
	if (!value || typeof value !== 'object') return false;
	const reply = value as Partial<MarkupReply>;
	return typeof reply.id === 'string'
		&& typeof reply.commentId === 'string'
		&& typeof reply.text === 'string'
		&& isNumber(reply.createdAt)
		&& isAuthor(reply.author);
}

/**
 * Two people offline can both post "comment #5" (plan decision 1a). Once synced, every device sees
 * the same comments and the same counter, so every device reaches the same answer here: in each
 * clash the oldest comment (createdAt, then id) keeps its number and the others get the next free
 * numbers, clashes handled lowest number first. Devices applying it at the same time write the same
 * values, so they agree instead of fighting.
 *
 * @returns the comments to renumber and their new numbers (empty when there's no clash).
 */
export function planCommentRenumbering(comments: readonly CommentMarkup[], counter: number): Array<{ id: string; number: number }> {
	const byNumber = new Map<number, CommentMarkup[]>();
	let highest = Number.isFinite(counter) ? counter : 0;
	for (const comment of comments) {
		highest = Math.max(highest, comment.number);
		const group = byNumber.get(comment.number) ?? [];
		group.push(comment);
		byNumber.set(comment.number, group);
	}
	const changes: Array<{ id: string; number: number }> = [];
	for (const number of Array.from(byNumber.keys()).sort((left, right) => left - right)) {
		const group = byNumber.get(number) ?? [];
		if (group.length < 2) continue;
		group.sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
		for (const comment of group.slice(1)) {
			highest += 1;
			changes.push({ id: comment.id, number: highest });
		}
	}
	return changes;
}
