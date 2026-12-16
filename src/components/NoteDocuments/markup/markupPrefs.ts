import React from 'react';
import {
	MARKUP_FILL_COLORS,
	MARKUP_HIGHLIGHTER_COLORS,
	MARKUP_HIGHLIGHTER_WIDTHS,
	MARKUP_PEN_COLORS,
	MARKUP_PEN_WIDTHS,
	MARKUP_STAMPS,
	MARKUP_TEXT_SIZES,
	SHAPE_KINDS,
	type LineStyle,
	type MarkupTool,
	type ShapeKind,
	type StampPreset,
} from './markupTypes';
import { SYMBOL_IDS } from './markupSymbols';
import { isMarkupColor } from './markupCustomColor';

/** How many recently used symbols the tool bar keeps within one tap. */
export const MAX_RECENT_SYMBOLS = 8;

// The last tool, colours, widths, text size, cloud shape and stamp, remembered per device. Pen,
// highlighter and text keep separate colours, so switching to the highlighter doesn't turn it red.
// Clouds and move markers draw with the pen's colour and width; callouts use the text settings.

export type CloudShape = 'rect' | 'freeform';

export type MarkupPrefs = {
	tool: MarkupTool;
	penColor: string;
	penWidth: number;
	highlighterColor: string;
	highlighterWidth: number;
	textColor: string;
	textSize: number;
	cloudShape: CloudShape;
	stampPreset: StampPreset;
	symbolId: string;
	/** Most recent first. */
	recentSymbols: string[];
	commentColor: string;
	/** What rectangles and ellipses are filled with; null for none (the outline only). */
	boxFill: string | null;
	/** What the fill bucket pours; null takes a fill away (and turns a page back to white). Its own
	 *  choice, not boxFill: picking a bucket colour mustn't start filling every new rectangle. */
	bucketFill: string | null;
	/** Line style for the pen, lines, arrows, rectangles and ellipses; null is solid. */
	lineDash: LineStyle | null;
	/** What the Shapes tool draws. */
	shapeKind: ShapeKind;
	/** New rectangles get rounded corners. */
	rectRounded: boolean;
	/** New wires: square (one bend, the default) or straight from end to end. */
	wireStraight: boolean;
};

/** PDF markup, or the drawing editor: each remembers its own tools and colours on this device. */
export type MarkupPrefsScope = 'documents' | 'drawings';
const STORAGE_KEYS: Record<MarkupPrefsScope, string> = {
	documents: 'freemannotes.markupPrefs.v1',
	drawings: 'freemannotes.drawingPrefs.v1',
};
const TOOLS: readonly MarkupTool[] = ['select', 'pen', 'highlighter', 'eraser', 'line', 'arrow', 'rect', 'ellipse', 'shape', 'text', 'cloud', 'callout', 'move', 'stamp', 'symbol', 'comment', 'length', 'path', 'area', 'bucket', 'wire'];
const CLOUD_SHAPES: readonly CloudShape[] = ['rect', 'freeform'];
const STAMP_PRESETS: readonly StampPreset[] = MARKUP_STAMPS.map((entry) => entry.preset);

const DOCUMENT_DEFAULT_PREFS: MarkupPrefs = {
	// Select, not a drawing tool: opening markup for the first time (or on a device that
	// hasn't saved a preference yet) should let you look around and pick things, not start
	// inking on your first tap.
	tool: 'select',
	penColor: MARKUP_PEN_COLORS[0],
	penWidth: MARKUP_PEN_WIDTHS[1],
	highlighterColor: MARKUP_HIGHLIGHTER_COLORS[0],
	highlighterWidth: MARKUP_HIGHLIGHTER_WIDTHS[1],
	textColor: MARKUP_PEN_COLORS[0],
	textSize: MARKUP_TEXT_SIZES[1],
	cloudShape: 'rect',
	stampPreset: 'rfi',
	symbolId: 'receptacleDuplex',
	recentSymbols: [],
	// Blue for notes, same as the palette's intent.
	commentColor: MARKUP_PEN_COLORS[1],
	// Outlines only until someone picks a fill: a filled box over a plan hides the plan.
	boxFill: null,
	bucketFill: MARKUP_FILL_COLORS[0],
	lineDash: null,
	shapeKind: 'triangle',
	rectRounded: false,
	wireStraight: false,
};

// A drawing opens with the pen out, in black ink: red is a markup colour, for writing on someone
// else's print, and a blank page is yours.
const DRAWING_DEFAULT_PREFS: MarkupPrefs = {
	...DOCUMENT_DEFAULT_PREFS,
	tool: 'pen',
	penColor: '#111827',
	textColor: '#111827',
};

function readPrefs(scope: MarkupPrefsScope): MarkupPrefs {
	const DEFAULT_PREFS = scope === 'drawings' ? DRAWING_DEFAULT_PREFS : DOCUMENT_DEFAULT_PREFS;
	try {
		const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEYS[scope]) || 'null') as Partial<MarkupPrefs> | null;
		if (!parsed || typeof parsed !== 'object') return DEFAULT_PREFS;
		const pick = <T,>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
		// Colours aren't held to the palettes any more: each row has a custom slot (markupCustomColor.ts).
		const pickColor = (value: unknown, fallback: string): string => (isMarkupColor(value) ? value : fallback);
		return {
			tool: pick(parsed.tool, TOOLS, DEFAULT_PREFS.tool),
			penColor: pickColor(parsed.penColor, DEFAULT_PREFS.penColor),
			penWidth: pick(parsed.penWidth, MARKUP_PEN_WIDTHS, DEFAULT_PREFS.penWidth),
			highlighterColor: pickColor(parsed.highlighterColor, DEFAULT_PREFS.highlighterColor),
			highlighterWidth: pick(parsed.highlighterWidth, MARKUP_HIGHLIGHTER_WIDTHS, DEFAULT_PREFS.highlighterWidth),
			textColor: pickColor(parsed.textColor, DEFAULT_PREFS.textColor),
			textSize: pick(parsed.textSize, MARKUP_TEXT_SIZES, DEFAULT_PREFS.textSize),
			cloudShape: pick(parsed.cloudShape, CLOUD_SHAPES, DEFAULT_PREFS.cloudShape),
			stampPreset: pick(parsed.stampPreset, STAMP_PRESETS, DEFAULT_PREFS.stampPreset),
			symbolId: pick(parsed.symbolId, SYMBOL_IDS, DEFAULT_PREFS.symbolId),
			recentSymbols: Array.isArray(parsed.recentSymbols)
				? parsed.recentSymbols.filter((id): id is string => SYMBOL_IDS.includes(id as string)).slice(0, MAX_RECENT_SYMBOLS)
				: [],
			commentColor: pickColor(parsed.commentColor, DEFAULT_PREFS.commentColor),
			// Anything but a colour is no fill (null, the default, is itself the "no fill" choice).
			boxFill: isMarkupColor(parsed.boxFill) ? parsed.boxFill : DEFAULT_PREFS.boxFill,
			// Saved null is a real choice ("no fill"); missing (an older save) is the default colour.
			bucketFill: parsed.bucketFill === null ? null : isMarkupColor(parsed.bucketFill) ? parsed.bucketFill : DEFAULT_PREFS.bucketFill,
			lineDash: parsed.lineDash === 'dashed' || parsed.lineDash === 'dotted' ? parsed.lineDash : null,
			shapeKind: pick(parsed.shapeKind, SHAPE_KINDS, DEFAULT_PREFS.shapeKind),
			rectRounded: parsed.rectRounded === true,
			wireStraight: parsed.wireStraight === true,
		};
	} catch {
		return DEFAULT_PREFS;
	}
}

export function useMarkupPrefs(scope: MarkupPrefsScope = 'documents'): [MarkupPrefs, (patch: Partial<MarkupPrefs>) => void] {
	const [prefs, setPrefs] = React.useState<MarkupPrefs>(() => readPrefs(scope));
	const update = React.useCallback((patch: Partial<MarkupPrefs>): void => {
		setPrefs((current) => {
			const next = { ...current, ...patch };
			try {
				window.localStorage.setItem(STORAGE_KEYS[scope], JSON.stringify(next));
			} catch {
				// Storage blocked: the choice still holds for this session.
			}
			return next;
		});
	}, [scope]);
	return [prefs, update];
}

/** The tools whose lines take a line style (markupTypes.isDashableKind is the markup side of it). */
export function isDashableTool(tool: MarkupTool | null): boolean {
	return tool === 'pen' || tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse' || tool === 'shape';
}

/**
 * A tool's ink, fill, line style and corners. `fill` is there only for tools that draw something
 * that can hold one (a polyline is open, so it can't); `rounded` only for rectangles.
 */
export function styleForTool(prefs: MarkupPrefs, tool: MarkupTool | null): { color: string; width: number; fill?: string | null; dash?: LineStyle | null; rounded?: boolean } {
	if (tool === 'highlighter') return { color: prefs.highlighterColor, width: prefs.highlighterWidth };
	if (tool === 'rect') return { color: prefs.penColor, width: prefs.penWidth, fill: prefs.boxFill, dash: prefs.lineDash, rounded: prefs.rectRounded };
	if (tool === 'ellipse' || (tool === 'shape' && prefs.shapeKind !== 'polyline')) {
		return { color: prefs.penColor, width: prefs.penWidth, fill: prefs.boxFill, dash: prefs.lineDash };
	}
	if (isDashableTool(tool)) return { color: prefs.penColor, width: prefs.penWidth, dash: prefs.lineDash };
	return { color: prefs.penColor, width: prefs.penWidth };
}
