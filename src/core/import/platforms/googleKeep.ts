import { makeNoteId } from '../../noteModel';
import type { NoteColorToken } from '../../noteColors';
import { plainTextToNoteJson } from '../../markdown/fromMarkdown';
import { FileIndex, NoteFiles } from '../fileIndex';
import { noLeftovers, type ParsedImport, type ParsedNote, type RawFile } from '../ImportTypes';
import { breathe } from '../readFiles';
import { keepHtmlToJson } from './keepHtml';

// Google Keep, from Google Takeout: one .json file per note, its photos beside it, and a copy of
// each note as a web page that we don't need.
//
// Keep's text is plain text. Someone who typed "*good*" meant the stars, so none of this goes
// through Markdown, and every line stays the line it was.

type KeepNote = {
	title?: string;
	textContent?: string;
	textContentHtml?: string;
	listContent?: Array<{ text?: string; textHtml?: string; isChecked?: boolean }>;
	labels?: Array<{ name?: string }>;
	color?: string;
	isTrashed?: boolean;
	isArchived?: boolean;
	isPinned?: boolean;
	createdTimestampUsec?: number;
	userEditedTimestampUsec?: number;
	attachments?: Array<{ filePath?: string; mimetype?: string }>;
	annotations?: Array<{ source?: string; url?: string }>;
};

// Keep has two blues. The one it calls BLUE is the pale one.
const COLORS: Record<string, NoteColorToken> = {
	RED: 'red', ORANGE: 'orange', YELLOW: 'yellow', GREEN: 'green', TEAL: 'teal', BLUE: 'sky', CERULEAN: 'blue',
	PURPLE: 'purple', PINK: 'pink', BROWN: 'brown', GRAY: 'gray',
};

/** Does this look like a Keep note, whatever folder it turned up in? */
export function isKeepNote(data: unknown): data is KeepNote {
	if (!data || typeof data !== 'object') return false;
	return 'userEditedTimestampUsec' in data || 'createdTimestampUsec' in data || ('isTrashed' in data && 'isArchived' in data);
}

const toMilliseconds = (usec: number | undefined): number | undefined => (Number(usec) > 0 ? Math.floor(Number(usec) / 1000) : undefined);

export async function parseGoogleKeep(files: RawFile[]): Promise<ParsedImport> {
	const leftovers = noLeftovers();
	const index = new FileIndex(files);
	const notes: ParsedNote[] = [];
	const keys = new Set<string>();
	const jsonFiles = files.filter((file) => file.ext === 'json');

	for (const [position, file] of jsonFiles.entries()) {
		if (position % 50 === 49) await breathe();
		let data: unknown;
		try {
			data = JSON.parse(await file.text());
		} catch {
			leftovers.unreadable.push(file.name);
			continue;
		}
		// A whole Takeout has other people's .json in it too.
		if (!isKeepNote(data)) continue;
		if (data.isTrashed) { leftovers.trashed += 1; continue; }

		const text = (data.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
		const list = data.listContent ?? [];
		const noteFiles = new NoteFiles(index, file.path, leftovers);
		for (const attachment of data.attachments ?? []) addAttachment(attachment.filePath ?? '', file, index, noteFiles, leftovers.missingFiles);
		const title = (data.title ?? '').trim();
		if (!title && !text.trim() && !list.some((item) => item.text?.trim()) && noteFiles.files.length === 0) { leftovers.empty += 1; continue; }

		// Keep has no ids in its export, and it renames a note's file when the title changes. The
		// moment it was made, down to the microsecond, is the one thing about a note that never moves.
		let sourceKey = `keep:${data.createdTimestampUsec || file.name}`;
		if (keys.has(sourceKey)) sourceKey += `:${file.name}`;
		keys.add(sourceKey);

		const createdAt = toMilliseconds(data.createdTimestampUsec);
		const updatedAt = toMilliseconds(data.userEditedTimestampUsec);
		notes.push({
			noteId: makeNoteId('keep'),
			sourceKey,
			title,
			...(list.length > 0
				? {
					type: 'checklist' as const,
					items: list.map((item) => ({
						id: makeNoteId('item'),
						text: item.text ?? '',
						completed: item.isChecked === true,
						parentId: null,
						richContent: lineContent(item.text ?? '', item.textHtml),
					})),
				}
				: { type: 'text' as const, richContent: keepHtmlToJson(data.textContentHtml, text) ?? plainTextToNoteJson(text) }),
			createdAt: createdAt ?? updatedAt,
			updatedAt: updatedAt ?? createdAt,
			labels: [...new Set((data.labels ?? []).map((label) => label.name?.trim() ?? '').filter(Boolean))],
			collectionPath: [],
			colorToken: COLORS[String(data.color ?? '').toUpperCase()] ?? null,
			pinned: data.isPinned === true,
			archived: data.isArchived === true,
			webLinks: [...new Set((data.annotations ?? []).filter((note) => note.source === 'WEBLINK').map((note) => note.url ?? '').filter((url) => /^https?:/i.test(url)))],
			files: noteFiles.files,
		});
	}

	// The way Keep shows them: last touched first.
	notes.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
	return { platform: 'keep', suggestedName: 'Google Keep', notes, leftovers };
}

/** Keep sometimes says "photo.jpg" for a file it saved as "photo.jpeg". */
function addAttachment(path: string, note: RawFile, index: FileIndex, noteFiles: NoteFiles, missing: string[]): void {
	const stem = path.replace(/\.[^.]+$/, '');
	for (const candidate of [path, `${stem}.jpg`, `${stem}.jpeg`, `${stem}.png`, `${stem}.gif`, `${stem}.webp`, `${stem}.3gp`, `${stem}.aac`]) {
		const file = candidate ? index.find(candidate, note.path) : null;
		if (file) { noteFiles.addFile(file); return; }
	}
	if (path) missing.push(path);
}

function lineContent(text: string, html: string | undefined) {
	const rich = keepHtmlToJson(html, text);
	// One line of a checklist has no room for a heading.
	const content = rich ? rich.content?.flatMap((block) => block.content ?? []) : plainTextToNoteJson(text.replace(/\s*\n\s*/g, ' ')).content?.[0]?.content;
	return { type: 'doc', content: [content && content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' }] };
}
