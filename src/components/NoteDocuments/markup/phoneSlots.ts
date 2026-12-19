import type { MarkupTool } from './markupTypes';

// The phone tool bar's spots (MarkupPhoneBar.tsx): which tools share one. With the Hand in front and the
// colour button at the end, seven of these is what fits a 360 px phone without scrolling.

export type SlotId = 'select' | 'draw' | 'shapes' | 'text' | 'symbol' | 'bucket' | 'more';
export type Slot = { id: SlotId; tools: readonly MarkupTool[] };

const SLOTS: readonly Slot[] = [
	{ id: 'select', tools: ['select'] },
	{ id: 'draw', tools: ['pen', 'highlighter', 'eraser'] },
	{ id: 'shapes', tools: ['line', 'arrow', 'rect', 'ellipse', 'shape', 'cloud', 'move'] },
	{ id: 'text', tools: ['text'] },
	{ id: 'symbol', tools: ['symbol', 'wire'] },
	{ id: 'more', tools: ['bucket', 'length', 'path', 'area'] },
];

/** The bar's tools for what's offered. Simple mode has no symbols, so the fill bucket gets that spot. */
export function phoneSlots(offered: readonly MarkupTool[]): Slot[] {
	const slots = SLOTS.map((slot) => ({ ...slot, tools: slot.tools.filter((tool) => offered.includes(tool)) }));
	const symbol = slots.findIndex((slot) => slot.id === 'symbol');
	if (slots[symbol].tools.length === 0 && offered.includes('bucket')) {
		slots[symbol] = { id: 'bucket', tools: ['bucket'] };
		const more = slots[slots.length - 1];
		slots[slots.length - 1] = { ...more, tools: more.tools.filter((tool) => tool !== 'bucket') };
	}
	// More is always there: dragging out a selection and Paste live in it too.
	return slots.filter((slot) => slot.tools.length > 0 || slot.id === 'more');
}
