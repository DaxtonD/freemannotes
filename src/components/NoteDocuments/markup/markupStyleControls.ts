import { calloutStrokeWidth, roundUnit } from './markupGeometry';
import { styleForTool, type MarkupPrefs } from './markupPrefs';
import type { MarkupStyleControls, MarkupStylePatch } from './MarkupToolbar';
import { MAX_RAIL_LABEL } from './rails';
import {
	isDashableKind,
	isFillableMarkup,
	isLabelledSymbol,
	isRailsMarkup,
	type RailsInfo,
	isRoundable,
	markupDash,
	markupFill,
	markupRounded,
	type LineStyle,
	type Markup,
	type MarkupTool,
	type TypedMarkup,
} from './markupTypes';
import { cleanSymbolLabel } from './symbolLabels';

// The toolbar's colour and size controls: what they show, and what changing them changes. The
// selected markup when using Select, the note or callout being typed when using Text or Callout,
// otherwise the current tool's defaults (saved as this device's preferences). Lifted out of
// PdfViewer.tsx as it was, so the drawing editor's toolbar behaves the same.

type TextEditState = { markup: TypedMarkup; isNew: boolean };

/** What the colour and size controls act on right now, or null for a tool that has none. */
export function markupStyleControls(args: {
	tool: MarkupTool | null;
	selectedMarkup: Markup | null;
	textEdit: TextEditState | null;
	prefs: MarkupPrefs;
	/** The colour of a comment being placed, if one is. */
	pendingCommentColor: string | null;
}): MarkupStyleControls | null {
	const { tool: markupTool, selectedMarkup, textEdit, prefs: markupPrefs } = args;
	let styleControls: MarkupStyleControls | null = null;
	if (markupTool === 'select') {
		if (selectedMarkup) {
			if (selectedMarkup.kind === 'text' || selectedMarkup.kind === 'callout') {
				styleControls = { family: 'text', color: selectedMarkup.color, size: selectedMarkup.fontSize };
			} else if (selectedMarkup.kind === 'symbol') {
				// A pilot lamp's lens takes a fill; a schematic symbol has a label to edit.
				styleControls = {
					family: 'colors',
					color: selectedMarkup.color,
					size: 0,
					...(isFillableMarkup(selectedMarkup) ? { fill: markupFill(selectedMarkup) } : {}),
					...(isLabelledSymbol(selectedMarkup) ? { label: selectedMarkup.label ?? '' } : {}),
				};
			} else if (isRailsMarkup(selectedMarkup)) {
				// Rails: colour and weight, each rail's label, and the transformer on or off.
				styleControls = {
					family: 'pen',
					color: selectedMarkup.color,
					size: selectedMarkup.width,
					rails: { left: selectedMarkup.rails.left, right: selectedMarkup.rails.right, transformer: selectedMarkup.rails.transformer === true },
				};
			} else if (selectedMarkup.kind === 'stamp' || selectedMarkup.kind === 'strut' || selectedMarkup.kind === 'comment') {
				styleControls = { family: 'colors', color: selectedMarkup.color, size: 0 };
			} else {
				const isHighlight = selectedMarkup.kind === 'ink' && selectedMarkup.highlighter;
				styleControls = {
					family: isHighlight ? 'highlighter' : 'pen',
					color: selectedMarkup.color,
					size: selectedMarkup.width,
					...(isFillableMarkup(selectedMarkup) ? { fill: markupFill(selectedMarkup) } : {}),
					...(isDashableKind(selectedMarkup.kind) && !isHighlight ? { dash: markupDash(selectedMarkup) } : {}),
					...(isRoundable(selectedMarkup) ? { rounded: markupRounded(selectedMarkup) } : {}),
				};
			}
		}
	} else if (markupTool === 'text' || markupTool === 'callout') {
		const typing = textEdit && textEdit.markup.kind !== 'stamp' ? textEdit.markup : null;
		styleControls = { family: 'text', color: typing?.color ?? markupPrefs.textColor, size: typing?.fontSize ?? markupPrefs.textSize };
	} else if (markupTool === 'comment') {
		styleControls = { family: 'colors', color: args.pendingCommentColor ?? markupPrefs.commentColor, size: 0 };
	} else if (markupTool === 'symbol' || markupTool === 'wire') {
		// Symbols are placed in the pen colour. So are wires, whose weight matches the symbols they're
		// on (wires.ts wireWidthFor), so there's no width to pick until one is selected.
		styleControls = { family: 'colors', color: markupPrefs.penColor, size: 0 };
	} else if (markupTool === 'bucket') {
		// The bucket has no ink of its own: just the Fill row.
		styleControls = { family: 'bucket', color: '', size: 0, fill: markupPrefs.bucketFill };
	} else if (markupTool && markupTool !== 'eraser' && markupTool !== 'stamp' && markupTool !== 'calibrate') {
		const toolStyle = styleForTool(markupPrefs, markupTool);
		styleControls = {
			family: markupTool === 'highlighter' ? 'highlighter' : 'pen',
			color: toolStyle.color,
			size: toolStyle.width,
			...(toolStyle.fill !== undefined ? { fill: toolStyle.fill } : {}),
			...(toolStyle.dash !== undefined ? { dash: toolStyle.dash } : {}),
			...(toolStyle.rounded !== undefined ? { rounded: toolStyle.rounded } : {}),
		};
	}
	return styleControls;
}

/** Applies a change from the colour or size controls to whatever they're showing. */
export function changeMarkupStyle(patch: MarkupStylePatch, args: {
	tool: MarkupTool | null;
	selectedMarkup: Markup | null;
	putMarkup: (markup: Markup) => void;
	updatePrefs: (patch: Partial<MarkupPrefs>) => void;
	textEditRef: { current: TextEditState | null };
	setTextEdit: (next: TextEditState | null) => void;
	/** A comment being placed takes the new colour too. */
	onCommentColor?: (color: string) => void;
}): void {
	const { tool: markupTool, selectedMarkup, putMarkup, updatePrefs: updateMarkupPrefs, textEditRef, setTextEdit } = args;
	if (markupTool === 'select' && selectedMarkup) {
		const next = { ...selectedMarkup, updatedAt: Date.now() } as Markup;
		if (patch.color) next.color = patch.color;
		if (patch.fill !== undefined && isFillableMarkup(next)) {
			// No fill is no field at all, the same as a box drawn before fill existed.
			if (patch.fill) next.fill = patch.fill;
			else delete next.fill;
		}
		if (isRailsMarkup(next) && (patch.railsLeft !== undefined || patch.railsRight !== undefined || patch.railsTransformer !== undefined)) {
			// Each rail's label (empty: none shown), and the transformer across the top, on or off.
			const rails: RailsInfo = { ...next.rails };
			if (patch.railsLeft !== undefined) rails.left = patch.railsLeft.trim().slice(0, MAX_RAIL_LABEL);
			if (patch.railsRight !== undefined) rails.right = patch.railsRight.trim().slice(0, MAX_RAIL_LABEL);
			if (patch.railsTransformer === true) rails.transformer = true;
			else if (patch.railsTransformer === false) delete rails.transformer;
			next.rails = rails;
		}
		if (patch.label !== undefined && isLabelledSymbol(next)) {
			// No label is no field at all, like a symbol placed before labels existed.
			const label = cleanSymbolLabel(patch.label);
			if (label) next.label = label;
			else delete next.label;
		}
		if (patch.rounded !== undefined && isRoundable(next)) {
			// Square is no field at all, like a rectangle drawn before rounded corners.
			if (patch.rounded) next.rounded = true;
			else delete next.rounded;
		}
		if (patch.dash !== undefined && isDashableKind(next.kind) && markupDash(selectedMarkup) !== patch.dash) {
			// Solid is no field at all, like a line drawn before line styles.
			const styled = next as Markup & { dash?: LineStyle };
			if (patch.dash) styled.dash = patch.dash;
			else delete styled.dash;
		}
		if (patch.size !== undefined) {
			if ((next.kind === 'text' || next.kind === 'callout') && (selectedMarkup.kind === 'text' || selectedMarkup.kind === 'callout')) {
				next.fontSize = patch.size;
				// Keep the stored height roughly right until it's next edited and re-measured.
				next.h = roundUnit((selectedMarkup.h * patch.size) / selectedMarkup.fontSize);
				if (next.kind === 'callout') next.width = calloutStrokeWidth(patch.size);
			} else if (next.kind !== 'text' && next.kind !== 'callout' && next.kind !== 'stamp' && next.kind !== 'symbol' && next.kind !== 'strut' && next.kind !== 'comment') {
				next.width = patch.size;
			}
		}
		putMarkup(next);
		return;
	}
	if (markupTool === 'text' || markupTool === 'callout') {
		updateMarkupPrefs({
			...(patch.color ? { textColor: patch.color } : {}),
			...(patch.size !== undefined ? { textSize: patch.size } : {}),
		});
		const current = textEditRef.current;
		if (current && current.markup.kind !== 'stamp') {
			const edited: TypedMarkup = current.markup.kind === 'callout'
				? {
					...current.markup,
					...(patch.color ? { color: patch.color } : {}),
					...(patch.size !== undefined ? { fontSize: patch.size, width: calloutStrokeWidth(patch.size) } : {}),
				}
				: {
					...current.markup,
					...(patch.color ? { color: patch.color } : {}),
					...(patch.size !== undefined ? { fontSize: patch.size } : {}),
				};
			const next = { ...current, markup: edited };
			textEditRef.current = next;
			setTextEdit(next);
		}
		return;
	}
	if (markupTool === 'comment') {
		const color = patch.color;
		if (color) {
			updateMarkupPrefs({ commentColor: color });
			args.onCommentColor?.(color);
		}
		return;
	}
	if (markupTool === 'bucket') {
		if (patch.fill !== undefined) updateMarkupPrefs({ bucketFill: patch.fill });
		return;
	}
	if (markupTool === 'highlighter') {
		updateMarkupPrefs({
			...(patch.color ? { highlighterColor: patch.color } : {}),
			...(patch.size !== undefined ? { highlighterWidth: patch.size } : {}),
		});
		return;
	}
	updateMarkupPrefs({
		...(patch.color ? { penColor: patch.color } : {}),
		...(patch.size !== undefined ? { penWidth: patch.size } : {}),
		...(patch.fill !== undefined ? { boxFill: patch.fill } : {}),
		...(patch.dash !== undefined ? { lineDash: patch.dash } : {}),
		...(patch.rounded !== undefined ? { rectRounded: patch.rounded } : {}),
	});
}
