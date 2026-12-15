import { fromBoxFrame, markupBounds } from './markupGeometry';
import { symbolById, type SymbolDefinition } from './markupSymbols';
import { markupRotation, MAX_SYMBOL_LABEL, type Markup, type SymbolMarkup } from './markupTypes';

// Schematic symbol labels (CR1, PB2, M1): what a new one is called, and where its label sits.
//
// Numbering is by prefix through the whole drawing: the next coil after CR1 and CR4 is CR5, never
// a gap-filler, so renumbering one by hand can't make a new one land on a name already in use
// further down the page. A contact doesn't get a number of its own: it takes the label of the
// newest symbol in the group it belongs to (labelFrom), because a contact belongs to a coil.
//
// The label always reads left to right (his pick, option A of the mockups): above the symbol when
// it's lying flat, beside it when it's standing up.

/** A label's font size, in the symbol's own box units (its box is 100 wide). */
export const SYMBOL_LABEL_UNITS = 16;

function labelNumber(label: string, prefix: string): number | null {
	if (label.length <= prefix.length || label.slice(0, prefix.length).toUpperCase() !== prefix.toUpperCase()) return null;
	const digits = label.slice(prefix.length);
	return /^\d+$/.test(digits) ? Number(digits) : null;
}

/**
 * What a new symbol is labelled, or undefined for none. `items` is everything in the drawing (or
 * the document's markup), any page: CR numbers run through the whole set of sheets.
 */
export function newSymbolLabel(definition: SymbolDefinition, items: readonly Markup[]): string | undefined {
	if (definition.labelFrom) {
		let newest: SymbolMarkup | null = null;
		for (const item of items) {
			if (item.kind !== 'symbol' || !item.label) continue;
			if (symbolById(item.symbol)?.labelGroup !== definition.labelFrom) continue;
			if (!newest || item.createdAt > newest.createdAt) newest = item;
		}
		return newest?.label;
	}
	const prefix = definition.labelPrefix;
	if (!prefix) return undefined;
	let highest = 0;
	for (const item of items) {
		if (item.kind !== 'symbol' || !item.label) continue;
		const number = labelNumber(item.label, prefix);
		if (number !== null && number > highest) highest = number;
	}
	return `${prefix}${highest + 1}`.slice(0, MAX_SYMBOL_LABEL);
}

/** A typed label, tidied: trimmed and cut to length. Empty means no label. */
export function cleanSymbolLabel(value: string): string {
	return value.trim().slice(0, MAX_SYMBOL_LABEL);
}

/**
 * A placed symbol's terminals on the page: its definition's points, scaled to the box and turned
 * with it. Release 4's wires attach here; for now they're shown while the symbol is selected.
 */
export function symbolTerminalPoints(markup: SymbolMarkup): Array<{ x: number; y: number }> {
	const definition = symbolById(markup.symbol);
	if (!definition?.terminals) return [];
	const scaleX = markup.w / definition.w;
	const scaleY = markup.h / definition.h;
	return definition.terminals.map(([tx, ty]) => fromBoxFrame(markup, markup.x + tx * scaleX, markup.y + ty * scaleY));
}

export type SymbolLabelPlacement = {
	/** Page units. With anchor 'middle', x is the label's centre; with 'start', its left edge. */
	x: number;
	/** The label's vertical centre. */
	y: number;
	size: number;
	anchor: 'middle' | 'start';
};

/**
 * Where a symbol's label goes on the page. Lying flat (turned less than 45° either way from level,
 * or upside down), it's centred above the symbol's footprint; standing up, it's beside it on the
 * right. The footprint is the turned box (markupBounds), so the gap is the same at any angle.
 */
export function symbolLabelPlacement(markup: SymbolMarkup): SymbolLabelPlacement | null {
	if (!markup.label) return null;
	const definition = symbolById(markup.symbol);
	const scale = markup.w / (definition?.w ?? 100);
	const size = SYMBOL_LABEL_UNITS * scale;
	const gap = size * 0.4;
	const bounds = markupBounds(markup);
	const quarter = ((Math.round(markupRotation(markup) / 90) % 4) + 4) % 4;
	if (quarter % 2 === 0) {
		return { x: bounds.x + bounds.w / 2, y: bounds.y - gap - size / 2, size, anchor: 'middle' };
	}
	return { x: bounds.x + bounds.w + gap, y: bounds.y + bounds.h / 2, size, anchor: 'start' };
}
