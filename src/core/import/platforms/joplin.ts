import { makeNoteId } from '../../noteModel';
import { FileIndex, NoteFiles } from '../fileIndex';
import { markdownToNoteJson, type FromMarkdownOptions } from '../../markdown/fromMarkdown';
import { readChecklist } from './markdownNote';
import { noLeftovers, type ParsedImport, type ParsedNote, type RawFile } from '../ImportTypes';
import { breathe } from '../readFiles';

// Joplin's RAW export: one file per thing, and everything is a thing. Notes, notebooks, tags, photos
// and even "this note has this tag" are each a file named after an id. The details are at the END of
// the file, after the text, as "name: value" lines.

const TYPE = { note: 1, folder: 2, resource: 4, tag: 5, noteTag: 6 } as const;

type JoplinItem = { file: RawFile; id: string; title: string; body: string; meta: Record<string, string> };

/** Splits a file into its first line (the title), the text, and the details at the bottom. */
export function readJoplinItem(file: RawFile, text: string): JoplinItem | null {
	const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
	const meta: Record<string, string> = {};
	let end = lines.length;
	while (end > 0) {
		const pair = /^([a-z_]+):(?: (.*))?$/.exec(lines[end - 1]);
		if (!pair) break;
		meta[pair[1]] = pair[2] ?? '';
		end -= 1;
	}
	if (!meta.id || !meta.type_) return null;
	const content = lines.slice(0, end);
	return { file, id: meta.id, title: (content[0] ?? '').trim(), body: content.slice(1).join('\n').trim(), meta };
}

const dateOf = (item: JoplinItem, name: string): number | undefined => {
	const time = Date.parse(item.meta[`user_${name}`] || item.meta[name] || '');
	return Number.isFinite(time) && time > 0 ? time : undefined;
};

export async function parseJoplin(files: RawFile[]): Promise<ParsedImport> {
	const leftovers = noLeftovers();
	const items = new Map<string, JoplinItem>();
	for (const [position, file] of files.filter((candidate) => candidate.ext === 'md').entries()) {
		if (position % 50 === 49) await breathe();
		const item = readJoplinItem(file, await file.text());
		if (item) items.set(item.id, item);
		else leftovers.unreadable.push(file.name);
	}
	const ofType = (type: number): JoplinItem[] => [...items.values()].filter((item) => Number(item.meta.type_) === type);

	const folderPath = (id: string): string[] => {
		const path: string[] = [];
		const seen = new Set<string>();
		for (let folder = items.get(id); folder && !seen.has(folder.id); folder = items.get(folder.meta.parent_id)) {
			seen.add(folder.id);
			if (folder.title) path.unshift(folder.title);
		}
		return path;
	};
	const labels = new Map<string, string[]>();
	for (const link of ofType(TYPE.noteTag)) {
		const tag = items.get(link.meta.tag_id)?.title;
		if (tag) labels.set(link.meta.note_id, [...(labels.get(link.meta.note_id) ?? []), tag]);
	}
	const resources = new Map(ofType(TYPE.resource).map((item) => [item.id, item]));
	const index = new FileIndex(files);
	// A photo is saved as its id plus an extension, and the record usually says which. Not always:
	// Joplin leaves file_extension blank for some (an SVG in a real export did this), so go by the id.
	const savedById = new Map(files
		.filter((file) => /^[0-9a-f]{32}\.[^.]+$/i.test(file.name) && file.ext !== 'md')
		.map((file) => [file.name.slice(0, 32).toLowerCase(), file.name]));
	const noteIds = new Map(ofType(TYPE.note).map((item) => [item.id, makeNoteId('joplin')]));

	const notes: ParsedNote[] = ofType(TYPE.note).map((item) => {
		const noteFiles = new NoteFiles(index, item.file.path, leftovers);
		const isTodo = item.meta.is_todo === '1';
		const options: FromMarkdownOptions = {
			// Joplin points at notes and photos the same way: ":/" and an id.
			resolveNoteLink: (target) => {
				const id = target.replace(/^:\//, '');
				const noteId = noteIds.get(id);
				return noteId ? { id: noteId, label: items.get(id)?.title } : null;
			},
			onFile: ({ target }) => {
				if (!target.startsWith(':/')) return false;
				const resource = resources.get(target.slice(2).replace(/[?#].*$/, ''));
				if (!resource) { leftovers.missingFiles.push(target); return false; }
				const extension = resource.meta.file_extension ? `.${resource.meta.file_extension}` : '';
				const saved = savedById.get(resource.id.toLowerCase()) ?? `${resource.id}${extension}`;
				return noteFiles.add(saved, resource.title || resource.meta.filename || undefined);
			},
		};
		// A note that's nothing but checkboxes is a checklist, same as from any other app.
		const checklist = readChecklist(item.body, options);
		return {
			noteId: noteIds.get(item.id)!,
			sourceKey: `joplin:${item.id}`,
			title: item.title,
			type: checklist ? 'checklist' : 'text',
			...(checklist ? { items: checklist } : { richContent: markdownToNoteJson(item.body, options) }),
			createdAt: dateOf(item, 'created_time'),
			updatedAt: dateOf(item, 'updated_time'),
			labels: labels.get(item.id) ?? [],
			collectionPath: folderPath(item.meta.parent_id),
			colorToken: null,
			pinned: false,
			// A to-do that's ticked off is done with, which is what the archive is for.
			archived: isTodo && Number(item.meta.todo_completed) > 0,
			webLinks: [],
			files: noteFiles.files,
		};
	});
	notes.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
	return { platform: 'joplin', suggestedName: 'Joplin', notes, leftovers };
}
