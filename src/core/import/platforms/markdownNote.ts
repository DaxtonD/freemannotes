import { makeNoteId } from '../../noteModel';
import { frontMatterDate, frontMatterList, readFrontMatter } from '../../markdown/frontMatter';
import { markdownLineToJson, markdownToNoteJson, plainTextToNoteJson, type FromMarkdownOptions, type NoteLinkTarget } from '../../markdown/fromMarkdown';
import { NoteFiles, type FileIndex } from '../fileIndex';
import type { ImportedChecklistItem, ImportLeftovers, ParsedNote, RawFile } from '../ImportTypes';

// One Markdown file → one note. Every app that exports Markdown comes through here, and so do our own
// exports. What differs between them (names, folders, odd links) stays in their own files.

/** Finds notes by what other notes call them: a title, a file name, or a path. */
export class NoteIndex {
	private readonly notes = new Map<string, NoteLinkTarget>();

	add(names: readonly string[], target: NoteLinkTarget): void {
		// The first note with a name keeps it, the same way Obsidian picks one when two match.
		for (const name of names) {
			const key = NoteIndex.key(name);
			if (key && !this.notes.has(key)) this.notes.set(key, target);
		}
	}

	find(target: string): NoteLinkTarget | null {
		const key = NoteIndex.key(target);
		return this.notes.get(key) ?? this.notes.get(key.split('/').pop() ?? '') ?? null;
	}

	private static key(name: string): string {
		return name.trim().replace(/\\/g, '/').replace(/^(\.{0,2}\/)+/, '').replace(/#.*$/, '').replace(/\.(md|markdown)$/i, '').toLowerCase();
	}
}

const TASK_LINE = /^(\s*)[-*+]\s+\[([ xX])\](?:\s+(.*))?$/;

/**
 * A file that's nothing but task lines is a checklist here, not a text note with a list in it.
 * Returns null when it's anything else.
 */
export function readChecklist(body: string, options: FromMarkdownOptions = {}): ImportedChecklistItem[] | null {
	const items: ImportedChecklistItem[] = [];
	const parents: Array<{ indent: number; id: string }> = [];
	for (const line of body.split('\n')) {
		if (!line.trim()) continue;
		const task = TASK_LINE.exec(line);
		if (!task) return null;
		const indent = task[1].replace(/\t/g, '    ').length;
		while (parents.length > 0 && parents[parents.length - 1].indent >= indent) parents.pop();
		const richContent = markdownLineToJson(task[3] ?? '', options);
		const id = makeNoteId('item');
		items.push({ id, text: '', completed: task[2] !== ' ', parentId: parents[parents.length - 1]?.id ?? null, richContent });
		parents.push({ indent, id });
	}
	return items.length > 0 ? items : null;
}

export type MarkdownNoteSource = {
	file: RawFile;
	noteId: string;
	sourceKey: string;
	/** Used when the file doesn't say. */
	title: string;
	collectionPath: string[];
	files: FileIndex;
	notes: NoteIndex;
	leftovers: ImportLeftovers;
	/** A last look at the text before it's read, for habits only one app has. */
	prepare?: (body: string) => { body: string; labels?: string[] };
};

export async function readMarkdownNote(source: MarkdownNoteSource): Promise<ParsedNote> {
	const { file, leftovers } = source;
	const text = await file.text();
	const { meta, body: rawBody } = file.ext === 'txt' ? { meta: {}, body: text.replace(/\r\n?/g, '\n') } : readFrontMatter(text);
	const title = typeof meta.title === 'string' ? meta.title.trim() : source.title;
	// "# Shopping" at the top of Shopping.md is the title again, not part of the note.
	const heading = /^\s*#\s+(.*?)\s*#*\s*(?:\n|$)/.exec(rawBody);
	const plainHeading = heading?.[1].replace(/[\\*_`]/g, '').trim().toLowerCase();
	const withoutHeading = heading && [title, source.title].some((name) => name.replace(/[\\*_`]/g, '').trim().toLowerCase() === plainHeading)
		? rawBody.slice(heading[0].length)
		: rawBody;
	const prepared = source.prepare?.(withoutHeading) ?? { body: withoutHeading };
	const body = prepared.body.replace(/^\n+|\s+$/g, '');

	const files = new NoteFiles(source.files, file.path, leftovers);
	const options: FromMarkdownOptions = {
		resolveNoteLink: (target) => source.notes.find(target),
		// A picture on the web stays a link. Fetching whatever addresses a file names isn't our place.
		onFile: ({ target }) => (/^[a-z][a-z0-9+.-]*:/i.test(target) ? false : files.add(target)),
	};
	const items = meta.type !== 'text' && file.ext !== 'txt' ? readChecklist(body, options) : null;
	const created = frontMatterDate(meta.created ?? meta.date ?? meta['created time'] ?? meta.created_time);
	const updated = frontMatterDate(meta.updated ?? meta.modified ?? meta.updated_time ?? meta['last edited time']);
	return {
		noteId: source.noteId,
		sourceKey: source.sourceKey,
		title,
		type: items ? 'checklist' : 'text',
		...(items ? { items } : { richContent: file.ext === 'txt' ? plainTextToNoteJson(body) : markdownToNoteJson(body, options) }),
		createdAt: created ?? updated ?? file.modifiedAt,
		updatedAt: updated ?? created ?? file.modifiedAt,
		labels: [...new Set([...frontMatterList(meta.tags), ...frontMatterList(meta.labels), ...(prepared.labels ?? [])].map((label) => label.replace(/^#/, '').trim()).filter(Boolean))],
		collectionPath: source.collectionPath,
		colorToken: typeof meta.color === 'string' ? meta.color : null,
		pinned: meta.pinned === 'true',
		archived: meta.archived === 'true',
		webLinks: [],
		files: files.files,
	};
}
