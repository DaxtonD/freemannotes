import { makeNoteId } from '../../noteModel';
import { FileIndex } from '../fileIndex';
import { foldersOf, sharedRoot } from '../folders';
import { noLeftovers, type ImportPlatform, type ParsedImport, type ParsedNote, type RawFile } from '../ImportTypes';
import { breathe } from '../readFiles';
import { NoteIndex, readMarkdownNote, type MarkdownNoteSource } from './markdownNote';

// A folder of Markdown and text files: an Obsidian vault, an Apple Notes or Bear export, one of our
// own exports, or just somebody's notes. Folders become collections.

const NOTE_EXTENSIONS = new Set(['md', 'markdown', 'txt']);

export type MarkdownFolderOptions = {
	platform: ImportPlatform;
	/** What the workspace is called when there's no folder to name it after. */
	fallbackName: string;
	titleOf?: (file: RawFile) => string;
	folderName?: (name: string) => string;
	prepare?: MarkdownNoteSource['prepare'];
};

export const fileTitle = (file: RawFile): string => file.name.replace(/\.(md|markdown|txt)$/i, '');

/**
 * Bear (and a few other apps) export each note as a TextBundle: a folder named after the note,
 * holding text.md and an assets folder. The note's name is the folder's, not "text", and the
 * folder is the note itself rather than a collection it was in.
 */
const TEXTBUNDLE = /\.textbundle$/i;
function bundleTitle(file: RawFile): string | null {
	const parts = file.path.split('/');
	const parent = parts[parts.length - 2] ?? '';
	return TEXTBUNDLE.test(parent) ? parent.replace(TEXTBUNDLE, '').trim() : null;
}

export async function parseMarkdownFolder(files: RawFile[], options: MarkdownFolderOptions): Promise<ParsedImport> {
	const leftovers = noLeftovers();
	// Settings live in folders that start with a dot (.obsidian). Nobody's notes do.
	const visible = files.filter((file) => !file.path.split('/').some((part) => part.startsWith('.')));
	const noteFiles = visible.filter((file) => NOTE_EXTENSIONS.has(file.ext));
	const root = sharedRoot(visible);
	const index = new FileIndex(visible);
	const links = new NoteIndex();
	const titleOf = options.titleOf ?? fileTitle;
	const folderName = options.folderName ?? ((name: string) => name);

	// Two passes, because a note can link to one that comes later. Paths first: an exact path should
	// win over a name that happens to match.
	const planned = noteFiles.map((file) => ({ file, noteId: makeNoteId('note'), title: bundleTitle(file) ?? titleOf(file), inside: root ? file.path.slice(root.length + 1) : file.path }));
	for (const { file, noteId, title, inside } of planned) links.add([inside, file.path], { id: noteId, label: title });
	for (const { file, noteId, title } of planned) links.add(bundleTitle(file) ? [title] : [fileTitle(file), title], { id: noteId, label: title });

	const notes: ParsedNote[] = [];
	for (const [position, { file, noteId, title, inside }] of planned.entries()) {
		if (position % 50 === 49) await breathe();
		try {
			const note = await readMarkdownNote({
				file,
				noteId,
				sourceKey: `${options.platform}:${inside}`,
				title,
				collectionPath: foldersOf(file, root).filter((part) => !TEXTBUNDLE.test(part)).map(folderName),
				files: index,
				notes: links,
				leftovers,
				prepare: options.prepare,
			});
			notes.push(note);
		} catch {
			leftovers.unreadable.push(file.name);
		}
	}
	const folder = (root.split('/').pop() ?? '').replace(TEXTBUNDLE, '');
	return { platform: options.platform, suggestedName: folderName(folder) || options.fallbackName, notes, leftovers };
}
