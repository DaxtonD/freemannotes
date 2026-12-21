import type { JSONContent } from '@tiptap/core';
import type { ChecklistItemData } from '../noteModel';

export type ImportPlatform = 'obsidian' | 'keep' | 'notion' | 'joplin' | 'onenote' | 'evernote' | 'generic';

/** One file out of a ZIP, a folder or the file picker. Nothing is read until it's asked for. */
export interface RawFile {
	/** Full path within the archive / selection (e.g. "vault/folder/note.md"), always with "/". */
	path: string;
	/** File name only (no directory). */
	name: string;
	/** File extension, lower-cased, no leading dot. */
	ext: string;
	/** When the file was last changed, if whoever packed it kept track. */
	modifiedAt?: number;
	text: () => Promise<string>;
	blob: () => Promise<Blob>;
}

/** A photo or document that belongs to a note. */
export interface ImportFile {
	name: string;
	kind: 'image' | 'document';
	file: RawFile;
}

export type ImportedChecklistItem = ChecklistItemData & { richContent?: JSONContent | null };

/** One note, read from the other app's file and not yet saved anywhere. */
export interface ParsedNote {
	/** Our id for it, handed out while reading so notes can link to each other. */
	noteId: string;
	/**
	 * Which note this was in the app it came from. Importing the same export twice finds the same
	 * keys, which is how the second run knows what's here already. It must not depend on anything
	 * that changes between two exports of the same note.
	 */
	sourceKey: string;
	title: string;
	type: 'text' | 'checklist';
	/** Text notes. */
	richContent?: JSONContent | null;
	/** Checklists. */
	items?: ImportedChecklistItem[];
	/** When it was written and last changed in the other app (ms since epoch). */
	createdAt?: number;
	updatedAt?: number;
	labels: string[];
	/** Folders it was in, outermost first. They become collections. */
	collectionPath: string[];
	colorToken: string | null;
	pinned: boolean;
	archived: boolean;
	/** Links that had a preview in the other app. */
	webLinks: string[];
	files: ImportFile[];
}

/** What couldn't come along, so the review screen can say so before anything is saved. */
export interface ImportLeftovers {
	/** Files that should have been notes and couldn't be read. */
	unreadable: string[];
	/** Photos and files a note mentions that aren't in the export. */
	missingFiles: string[];
	/** Attachments of a kind we can't keep, such as voice recordings. */
	unsupportedFiles: string[];
	/** Notes left behind on purpose because they were in the trash. */
	trashed: number;
	/** Notes with no title, no text and no photo. */
	empty: number;
}

export interface ParsedImport {
	platform: ImportPlatform;
	/** A name for the workspace: the vault's, or the app's. */
	suggestedName: string;
	/** In the order they should appear. */
	notes: ParsedNote[];
	leftovers: ImportLeftovers;
}

export const noLeftovers = (): ImportLeftovers => ({ unreadable: [], missingFiles: [], unsupportedFiles: [], trashed: 0, empty: 0 });
