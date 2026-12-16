import type { MarkupTool } from './markupTypes';
import type { PolyControls } from './useMarkupDrawing';

// The keyboard while marking up: Escape peeling one thing at a time, undo and redo, the markup
// clipboard, Delete, arrow-key nudges and the one-letter tool shortcuts. Lifted out of
// PdfViewer.tsx's key handler as it was, so the drawing editor answers the same keys the same way.
// The caller decides what's on offer (its own tool shortcuts, what Escape closes before it gives
// up on markup mode); the order things are checked in lives here.

// Desktop tool shortcuts while marking up (shown in the tool tooltips).
export const MARKUP_TOOL_KEYS: Record<string, MarkupTool | undefined> = {
	v: 'select',
	u: 'count',
	p: 'pen',
	h: 'highlighter',
	e: 'eraser',
	l: 'line',
	a: 'arrow',
	r: 'rect',
	o: 'ellipse',
	x: 'shape',
	t: 'text',
	c: 'cloud',
	k: 'callout',
	m: 'move',
	s: 'stamp',
	y: 'symbol',
	n: 'comment',
	d: 'length',
	w: 'path',
	q: 'area',
	// J, as in join (wires.ts): W was already the measured path.
	j: 'wire',
};

const MARKUP_NUDGE: Record<string, [number, number] | undefined> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

/** What the keys can reach, read fresh for each key press. */
export type MarkupKeyContext = {
	/** The tool out (the caller only asks while one is). */
	tool: MarkupTool;
	/** A path or area in progress, if any. */
	poly: PolyControls | null;
	/** Escape while calibrating a scale: put the calibration away. */
	cancelCalibration: () => void;
	/** A note, callout or stamp is being typed. */
	typingNote: boolean;
	commitText: () => void;
	/** How many markups are picked, and whether exactly one is. */
	selectionSize: number;
	singleSelection: boolean;
	clearSelection: () => void;
	/** Escape with nothing typed or picked: close a panel if one is open, and say whether one was. */
	closePanel: () => boolean;
	/** Escape with nothing else left to put away. */
	leaveMarkup: () => void;
	undo: () => void;
	redo: () => void;
	selectAll: () => void;
	copy: () => void;
	cut: () => void;
	paste: () => void;
	deleteSelection: () => void;
	nudge: (dx: number, dy: number) => void;
	/** Bring to front / Send to back (Ctrl+Shift+] / Ctrl+Shift+[). */
	restack: (direction: 'front' | 'back') => void;
	selectTool: (tool: MarkupTool) => void;
	/** Letter -> tool, for the tools this surface offers. */
	toolKeys: Record<string, MarkupTool | undefined>;
};

/** Handles a key press while marking up. True when it was a markup key (the caller stops there). */
export function handleMarkupKeyDown(event: KeyboardEvent, ctx: MarkupKeyContext): boolean {
	const key = event.key.toLowerCase();
	const typing = event.target instanceof HTMLElement && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable);
	// A path or area in progress: Enter finishes it, Backspace takes back a point, Escape drops it.
	const poly = ctx.poly;
	if (poly && poly.count() > 0 && !typing) {
		if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'Backspace' || event.key === 'Delete') {
			event.preventDefault();
			if (event.key === 'Escape') poly.cancel();
			else if (event.key === 'Enter') poly.finish();
			else poly.undoPoint();
			return true;
		}
	}
	if (event.key === 'Escape' && ctx.tool === 'calibrate') {
		event.preventDefault();
		ctx.cancelCalibration();
		return true;
	}
	// Escape peels one layer at a time: finish the text being typed, then drop the
	// selection, then leave markup mode, all before it does anything else.
	if (event.key === 'Escape') {
		event.preventDefault();
		if (ctx.typingNote) ctx.commitText();
		else if (ctx.selectionSize > 0) ctx.clearSelection();
		else if (ctx.closePanel()) { /* a panel was open, and now it isn't */ }
		else ctx.leaveMarkup();
		return true;
	}
	if (!typing && (event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
		event.preventDefault();
		if (key === 'y' || event.shiftKey) ctx.redo();
		else ctx.undo();
		return true;
	}
	// By the physical key: Shift turns ] into } on a US keyboard, and into other things elsewhere.
	if (!typing && (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && ctx.selectionSize > 0
		&& (event.code === 'BracketRight' || event.code === 'BracketLeft')) {
		event.preventDefault();
		ctx.restack(event.code === 'BracketRight' ? 'front' : 'back');
		return true;
	}
	if (!typing && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
		// Cut/copy/paste only mean the markup clipboard while the select tool is active and
		// nothing is being typed — otherwise they stay the browser's, so copying text out of
		// a comment still works.
		if (key === 'a' && ctx.tool === 'select') {
			event.preventDefault();
			ctx.selectAll();
			return true;
		}
		if (key === 'c' && ctx.selectionSize > 0) {
			event.preventDefault();
			ctx.copy();
			return true;
		}
		if (key === 'x' && ctx.selectionSize > 0) {
			event.preventDefault();
			ctx.cut();
			return true;
		}
		if (key === 'v' && ctx.tool === 'select') {
			event.preventDefault();
			ctx.paste();
			return true;
		}
	}
	if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
		if ((event.key === 'Delete' || event.key === 'Backspace') && ctx.singleSelection) {
			event.preventDefault();
			ctx.deleteSelection();
			return true;
		}
		const nudge = MARKUP_NUDGE[event.key];
		if (nudge && ctx.singleSelection) {
			event.preventDefault();
			const step = event.shiftKey ? 10 : 1;
			ctx.nudge(nudge[0] * step, nudge[1] * step);
			return true;
		}
		const shortcutTool = ctx.toolKeys[key];
		if (shortcutTool) {
			event.preventDefault();
			ctx.selectTool(shortcutTool);
			return true;
		}
	}
	return false;
}
