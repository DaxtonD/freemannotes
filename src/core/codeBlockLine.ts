import type { EditorState, Transaction } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';

// The toolbar's code button, by lines rather than by paragraph.
//
// A paragraph here can hold several lines joined by line breaks (pasted and imported text keeps its
// lines that way, and markdown's single newlines become them). The stock command turns the WHOLE
// paragraph into a code block, so the cursor on an empty line between two lines of text took the line
// under it along too. This splits the paragraph at the line breaks around the cursor (or around the
// selected lines) first, so only those lines become code. Turning a code block back into text is left
// to the stock command.

/**
 * Turns the cursor's line (or the selected lines) into a code block when they share a paragraph with
 * other lines. False when there's nothing of the sort to do (no line breaks in the paragraph, already
 * a code block, a selection across paragraphs, no code blocks in this editor): the caller then runs
 * the stock toggleCodeBlock.
 */
export function toggleCodeBlockOnLines(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
	const codeBlock = state.schema.nodes.codeBlock;
	const hardBreak = state.schema.nodes.hardBreak;
	if (!codeBlock || !hardBreak) return false;
	const { $from, $to } = state.selection;
	const parent = $from.parent;
	if (!$from.sameParent($to) || parent.type.name !== 'paragraph') return false;

	// Where the paragraph's line breaks are, as offsets inside it.
	const breaks: number[] = [];
	parent.forEach((child, offset) => {
		if (child.type === hardBreak) breaks.push(offset);
	});
	if (breaks.length === 0) return false;

	const lineStart = Math.max(0, ...breaks.filter((offset) => offset < $from.parentOffset).map((offset) => offset + 1));
	const after = breaks.filter((offset) => offset >= $to.parentOffset);
	const lineEnd = after.length > 0 ? Math.min(...after) : parent.content.size;
	if (!dispatch) return true;

	const contentStart = $from.start();
	const tr = state.tr;
	// The break after the line first, so the positions before it stay put.
	if (lineEnd < parent.content.size) {
		const at = contentStart + lineEnd;
		tr.delete(at, at + 1).split(at);
	}
	if (lineStart > 0) {
		const at = contentStart + lineStart - 1;
		tr.delete(at, at + 1).split(at);
	}
	// The line's own ends, each kept on its side of the splits: its end stays before the split after it,
	// and its start goes after the split before it (or stays put when it starts the paragraph). An empty
	// line is a single position sitting right on a split, and mapping it the default way carried it into
	// the line below, which then became the code block instead.
	const lineFrom = tr.mapping.map(contentStart + lineStart, lineStart > 0 ? 1 : -1);
	const lineTo = tr.mapping.map(contentStart + lineEnd, -1);
	const clamp = (pos: number) => Math.min(Math.max(pos, lineFrom), lineTo);
	const from = clamp(tr.mapping.map(state.selection.from));
	const to = clamp(tr.mapping.map(state.selection.to));
	const stepsBefore = tr.steps.length;
	tr.setBlockType(lineFrom, lineTo, codeBlock);
	// The cursor stays where it was: through the change of block, and anything a code block can't
	// hold (a mention chip, say) that setBlockType took out.
	const mapping = tr.mapping.slice(stepsBefore);
	tr.setSelection(TextSelection.create(tr.doc, mapping.map(from), mapping.map(to)));
	dispatch(tr.scrollIntoView());
	return true;
}
