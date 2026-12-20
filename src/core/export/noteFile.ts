import type { JSONContent } from '@tiptap/core';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { getChecklistCountPrefix } from '../checklistCounts';
import { plainTextToNoteJson } from '../markdown/fromMarkdown';
import { writeFrontMatter } from '../markdown/frontMatter';
import { inlineToMarkdown, noteJsonToMarkdown, type ToMarkdownOptions } from '../markdown/toMarkdown';

// One note → one Markdown file. "Export note" and "Export workspace" both come through here, so a
// note reads the same whichever way it left.

export type NoteKind = 'text' | 'checklist' | 'drawing';

export function readNoteKind(doc: Y.Doc): NoteKind {
	const type = doc.getMap<unknown>('metadata').get('type');
	return type === 'checklist' || type === 'drawing' ? type : 'text';
}

export const readNoteTitle = (doc: Y.Doc): string => doc.getText('title').toString().replace(/\s+/g, ' ').trim();

function richJson(fragment: unknown): JSONContent | null {
	if (!(fragment instanceof Y.XmlFragment) || fragment.length === 0) return null;
	try { return yXmlFragmentToProsemirrorJSON(fragment) as JSONContent; } catch { return null; }
}

function checklistToMarkdown(doc: Y.Doc, options: ToMarkdownOptions): string {
	const rows = doc.getArray<Y.Map<unknown>>('checklist').toArray().map((row) => ({
		id: String(row.get('id') ?? ''),
		parentId: String(row.get('parentId') ?? ''),
		done: Boolean(row.get('completed')),
		row,
	}));
	const known = new Set(rows.map((row) => row.id));
	const childrenOf = new Map<string, typeof rows>();
	for (const row of rows) {
		// A row whose parent is gone stands on its own rather than vanishing with it.
		const parent = row.parentId && row.parentId !== row.id && known.has(row.parentId) ? row.parentId : '';
		childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), row]);
	}
	const lines: string[] = [];
	const written = new Set<string>();
	const write = (row: (typeof rows)[number], depth: number): void => {
		if (written.has(row.id)) return;
		written.add(row.id);
		const rich = richJson(row.row.get('contentRich'));
		const content = rich
			? (rich.content ?? []).flatMap((block, index) => (index > 0 ? [{ type: 'hardBreak' }, ...(block.content ?? [])] : block.content ?? []))
			: plainTextToNoteJson(String(row.row.get('text') ?? '').replace(/\s*\n\s*/g, ' ')).content?.[0]?.content ?? [];
		const text = inlineToMarkdown(content, options);
		lines.push(`${'  '.repeat(depth)}- [${row.done ? 'x' : ' '}] ${getChecklistCountPrefix({ countValue: row.row.get('countValue') })}${text}`.trimEnd());
		for (const child of childrenOf.get(row.id) ?? []) write(child, depth + 1);
	};
	for (const row of childrenOf.get('') ?? []) write(row, 0);
	// Two rows that each claim to be the other's parent are reachable from nowhere.
	for (const row of rows) write(row, 0);
	return lines.join('\n');
}

/** A note's content as Markdown, without its title. Empty for a drawing, which isn't text. */
export function noteBodyToMarkdown(doc: Y.Doc, options: ToMarkdownOptions = {}): string {
	const kind = readNoteKind(doc);
	if (kind === 'drawing') return '';
	if (kind === 'checklist') return checklistToMarkdown(doc, options);
	const json = richJson(doc.getXmlFragment('contentRich')) ?? plainTextToNoteJson(doc.getText('content').toString());
	return noteJsonToMarkdown(json, options);
}

export type NoteFileDetails = {
	labels: readonly string[];
	color: string | null;
	pinned: boolean;
	reminderAt: string | null;
};

/** The file for a workspace export: everything we know about the note that Markdown can't say goes on top. */
export function noteToMarkdownFile(doc: Y.Doc, details: NoteFileDetails, footer: readonly string[], options: ToMarkdownOptions = {}): string {
	const meta = doc.getMap<unknown>('metadata');
	const created = Number(meta.get('createdAt'));
	const updated = Number(meta.get('updatedAt') ?? created);
	const title = readNoteTitle(doc);
	const head = writeFrontMatter({
		// Written even when it's empty. The file has to be called something, and without this the
		// file's name would come back as a title nobody gave it.
		title,
		type: readNoteKind(doc) === 'checklist' ? 'checklist' : null,
		created: created > 0 ? new Date(created) : null,
		updated: updated > 0 ? new Date(updated) : null,
		tags: details.labels,
		color: details.color,
		pinned: details.pinned,
		archived: meta.get('archived') === true,
		reminder: details.reminderAt ? new Date(details.reminderAt) : null,
	});
	return [head, noteToMarkdown(doc, options), footer.length > 0 ? `${footer.join('\n')}\n` : ''].filter(Boolean).join('\n');
}

/** Title and content, nothing else: what you'd want to send somebody. */
export function noteToMarkdown(doc: Y.Doc, options: ToMarkdownOptions = {}): string {
	const title = readNoteTitle(doc);
	const heading = title ? noteJsonToMarkdown({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: title }] }] }) : '';
	const body = noteBodyToMarkdown(doc, options);
	return [heading, body].filter(Boolean).join('\n\n') + (heading || body ? '\n' : '');
}
