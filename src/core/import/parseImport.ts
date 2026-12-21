import type { ImportPlatform, ParsedImport, RawFile } from './ImportTypes';
import { detectPlatform } from './platforms/detectPlatform';
import { parseGeneric } from './platforms/generic';
import { parseEvernote } from './platforms/evernote';
import { parseGoogleKeep } from './platforms/googleKeep';
import { parseJoplin } from './platforms/joplin';
import { parseNotion } from './platforms/notion';
import { parseObsidian } from './platforms/obsidian';
import { parseOneNote } from './platforms/oneNote';
import { readPickedFiles, type PickedFile } from './readFiles';

const PARSERS: Record<ImportPlatform, (files: RawFile[]) => Promise<ParsedImport>> = {
	obsidian: parseObsidian,
	keep: parseGoogleKeep,
	notion: parseNotion,
	joplin: parseJoplin,
	onenote: parseOneNote,
	evernote: parseEvernote,
	generic: parseGeneric,
};

/** Reads an export into notes. Nothing is saved or sent anywhere: the review screen comes next. */
export async function parseImport(picked: readonly PickedFile[]): Promise<ParsedImport> {
	const files = await readPickedFiles(picked);
	const platform = await detectPlatform(files);
	return PARSERS[platform](files);
}
