import type { ImportPlatform, RawFile } from '../ImportTypes';
import { isKeepNote } from './googleKeep';

/** Works out which app a pile of files came from, by how they're named and what's in the first few. */
export async function detectPlatform(files: RawFile[]): Promise<ImportPlatform> {
	if (files.some((file) => /(^|\/)\.obsidian\//.test(file.path))) return 'obsidian';
	if (files.some((file) => file.ext === 'enex')) return 'evernote';

	const json = files.filter((file) => file.ext === 'json');
	// Look inside rather than at folder names: an unzipped Takeout can be picked from any level, and
	// Google translates the folder's name. Notes first, so the rest of a big Takeout isn't in the way.
	const likely = [...json].sort((left, right) => Number(/\/keep\//i.test(right.path)) - Number(/\/keep\//i.test(left.path)));
	for (const file of likely.slice(0, 20)) {
		try { if (isKeepNote(JSON.parse(await file.text()))) return 'keep'; } catch { /* Not a note. */ }
	}

	const markdown = files.filter((file) => file.ext === 'md');
	const named = (pattern: RegExp): number => markdown.filter((file) => pattern.test(file.name)).length;
	if (named(/^[0-9a-f]{32}\.md$/i) > 0) return 'joplin';
	// "Page 0123456789abcdef0123456789abcdef.md"
	const withId = named(/ [0-9a-f]{32}\.md$/i);
	if (withId > 0 && withId >= markdown.length / 2) return 'notion';
	if (markdown.length === 0 && files.some((file) => file.ext === 'docx')) return 'onenote';
	return 'generic';
}
