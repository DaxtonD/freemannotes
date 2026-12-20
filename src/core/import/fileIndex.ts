import type { ImportFile, ImportLeftovers, RawFile } from './ImportTypes';

// Finding the file another app meant. Every app writes these differently: a path from the note, a
// path from the top of the export, or just a name that could be in any folder (Obsidian).

// The ones the server can read. Queueing any other would have the upload fail and retry for ever.
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'tif', 'tiff']);
// The ones the Documents tab takes (NOTE_DOCUMENT_EXTENSIONS in noteDocumentStore.ts).
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp', 'txt', 'md']);

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);

function joinPath(folder: string, target: string): string {
	const parts: string[] = [];
	for (const part of `${target.startsWith('/') ? '' : folder}${target}`.split('/')) {
		if (part === '..') parts.pop();
		else if (part && part !== '.') parts.push(part);
	}
	return parts.join('/');
}

export class FileIndex {
	private readonly byPath = new Map<string, RawFile>();
	private readonly byName = new Map<string, RawFile[]>();

	constructor(files: readonly RawFile[]) {
		for (const file of files) {
			this.byPath.set(file.path.toLowerCase(), file);
			const name = file.name.toLowerCase();
			this.byName.set(name, [...(this.byName.get(name) ?? []), file]);
		}
	}

	/** `from` is the path of the note that mentions it. */
	find(target: string, from: string): RawFile | null {
		const clean = target.replace(/\\/g, '/').replace(/[?#].*$/, '').toLowerCase();
		if (!clean) return null;
		const folder = folderOf(from).toLowerCase();
		const exact = this.byPath.get(joinPath(folder, clean)) ?? this.byPath.get(joinPath('', clean));
		if (exact) return exact;
		const named = this.byName.get(clean.split('/').pop() ?? '') ?? [];
		return named.find((file) => file.path.toLowerCase().endsWith(`/${clean}`)) ?? named[0] ?? null;
	}
}

export function kindOfFile(ext: string): ImportFile['kind'] | null {
	if (IMAGE_EXTENSIONS.has(ext)) return 'image';
	return DOCUMENT_EXTENSIONS.has(ext) ? 'document' : null;
}

/** Gathers one note's photos and documents, each once, and notes down what it couldn't. */
export class NoteFiles {
	readonly files: ImportFile[] = [];
	private readonly taken = new Set<string>();

	constructor(private readonly index: FileIndex, private readonly from: string, private readonly leftovers: ImportLeftovers) {}

	/** True if the file was found and will come along. */
	add(target: string, name?: string): boolean {
		const file = this.index.find(target, this.from);
		if (!file) { this.leftovers.missingFiles.push(target); return false; }
		return this.addFile(file, name);
	}

	addFile(file: RawFile, name?: string): boolean {
		const kind = kindOfFile(file.ext);
		if (!kind) { this.leftovers.unsupportedFiles.push(file.name); return false; }
		if (!this.taken.has(file.path)) {
			this.taken.add(file.path);
			this.files.push({ name: name || file.name, kind, file });
		}
		return true;
	}
}
