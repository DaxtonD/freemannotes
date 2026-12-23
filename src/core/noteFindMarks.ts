import { Extension, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findTextMatches } from './noteFind';

// Marks what a global search found, inside a rich-text editor (a note's body, or one checklist row).
// Decorations, not marks: they're drawn over the text and never written into the document, so
// nothing about the note changes, nothing syncs to anyone else, and undo never sees them. They're
// worked out again from the document after every edit, so a mark follows its word as you type
// around it, and goes if the word stops matching.
//
// The query and which match is "current" arrive as transaction meta (setNoteFind), so changing them
// never rebuilds the editor. The count goes back out through `onMatchCount`.

export type DocFindMatch = { from: number; to: number; blockIndex: number };

type FindState = {
	query: string;
	current: number | null;
	matches: DocFindMatch[];
	decorations: DecorationSet;
};

const EMPTY: FindState = { query: '', current: null, matches: [], decorations: DecorationSet.empty };

export const NOTE_FIND_PLUGIN_KEY = new PluginKey<FindState>('noteFindMarks');

/** Each textblock's text, with every character's document position, searched on its own. */
export function collectDocFindMatches(doc: ProseMirrorNode, query: string): DocFindMatch[] {
	const matches: DocFindMatch[] = [];
	if (!String(query ?? '').trim()) return matches;
	const scanTextblock = (node: ProseMirrorNode, pos: number, blockIndex: number): void => {
		let text = '';
		const positions: number[] = [];
		node.forEach((child, offset) => {
			const start = pos + 1 + offset;
			if (child.isText) {
				const value = child.text ?? '';
				for (let index = 0; index < value.length; index += 1) positions.push(start + index);
				text += value;
			} else {
				// An @mention, an image, a line break: one position, and a character no query contains.
				positions.push(start);
				text += '\uFFFC';
			}
		});
		for (const match of findTextMatches(text, query)) {
			matches.push({ from: positions[match.start], to: positions[match.end - 1] + 1, blockIndex });
		}
	};
	doc.forEach((block, blockOffset, blockIndex) => {
		if (block.isTextblock) {
			scanTextblock(block, blockOffset, blockIndex);
			return;
		}
		block.descendants((node, relativePos) => {
			if (!node.isTextblock) return true;
			scanTextblock(node, blockOffset + 1 + relativePos, blockIndex);
			return false;
		});
	});
	return matches;
}

function buildDecorations(doc: ProseMirrorNode, matches: readonly DocFindMatch[], current: number | null): DecorationSet {
	if (matches.length === 0) return DecorationSet.empty;
	return DecorationSet.create(doc, matches.map((match, index) => Decoration.inline(match.from, match.to, {
		class: index === current ? 'note-find-mark is-current' : 'note-find-mark',
	})));
}

/** Shows (or, with an empty query, clears) the marks in this editor. `current` is this editor's own index. */
export function setNoteFind(editor: Editor | null | undefined, query: string, current: number | null): void {
	if (!editor || editor.isDestroyed) return;
	const state = NOTE_FIND_PLUGIN_KEY.getState(editor.state);
	if (state && state.query === query && state.current === current) return;
	editor.view.dispatch(editor.state.tr.setMeta(NOTE_FIND_PLUGIN_KEY, { query, current }).setMeta('addToHistory', false));
}

export const NoteFindMarks = Extension.create<{ onMatchCount: ((count: number) => void) | null }>({
	name: 'noteFindMarks',

	addOptions() {
		return { onMatchCount: null };
	},

	addProseMirrorPlugins() {
		const report = (count: number): void => this.options.onMatchCount?.(count);
		return [
			new Plugin<FindState>({
				key: NOTE_FIND_PLUGIN_KEY,
				state: {
					init: () => EMPTY,
					apply(tr, previous, _oldState, newState) {
						const meta = tr.getMeta(NOTE_FIND_PLUGIN_KEY) as { query: string; current: number | null } | undefined;
						if (!meta && !tr.docChanged) return previous;
						const query = meta ? String(meta.query ?? '') : previous.query;
						const current = meta ? meta.current : previous.current;
						if (!query.trim()) return previous === EMPTY ? previous : EMPTY;
						const matches = !tr.docChanged && query === previous.query
							? previous.matches
							: collectDocFindMatches(newState.doc, query);
						return { query, current, matches, decorations: buildDecorations(newState.doc, matches, current) };
					},
				},
				props: {
					decorations(state) {
						return NOTE_FIND_PLUGIN_KEY.getState(state)?.decorations ?? null;
					},
				},
				view: () => ({
					update(view, previousState) {
						const before = NOTE_FIND_PLUGIN_KEY.getState(previousState);
						const after = NOTE_FIND_PLUGIN_KEY.getState(view.state);
						if (!after || before === after) return;
						if (before && before.matches.length === after.matches.length && before.query === after.query) return;
						report(after.matches.length);
					},
				}),
			}),
		];
	},
});
