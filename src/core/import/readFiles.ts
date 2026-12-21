import JSZip from 'jszip';
import type { RawFile } from './ImportTypes';
import { looksLikeTar, readTarEntries } from './readTar';

// Turning whatever somebody hands us (a ZIP, a folder, a pile of files) into one flat list of files.
// Only names are read here. A Takeout can hold gigabytes of photos, and most of them get opened one
// at a time, much later, or not at all.

/** A file and where it was, since a dropped folder's files don't know their own path. */
export type PickedFile = { path: string; file: File };

const MIME_BY_EXTENSION: Record<string, string> = {
	jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
	heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
	pdf: 'application/pdf',
};

// ZIPs inside ZIPs are real (Notion does it). One that contains itself is a joke at our expense.
const MAX_ZIP_DEPTH = 3;

// Things apps and operating systems leave lying around that nobody wrote.
const CLUTTER = /(^|\/)(__MACOSX|\.git|\.trash|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)|(^|\/)\._/i;

const extensionOf = (name: string): string => (/\.([^./]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/** Let the browser draw a frame. JSZip works in microtasks, which would otherwise freeze the spinner. */
export const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function rawFile(path: string, modified: number, read: { text: () => Promise<string>; blob: () => Promise<Blob> }): RawFile {
	const name = path.split('/').pop() ?? path;
	const ext = extensionOf(name);
	return {
		path,
		name,
		ext,
		modifiedAt: modified > 0 ? modified : undefined,
		text: read.text,
		blob: async () => {
			const blob = await read.blob();
			// A ZIP doesn't record what kind of file something is, and an upload needs to say.
			return blob.type || !MIME_BY_EXTENSION[ext] ? blob : new Blob([blob], { type: MIME_BY_EXTENSION[ext] });
		},
	};
}

async function readZip(data: Blob | ArrayBuffer, prefix: string, depth: number): Promise<RawFile[]> {
	await breathe();
	const zip = await JSZip.loadAsync(data);
	const files: RawFile[] = [];
	let seen = 0;
	for (const entry of Object.values(zip.files)) {
		if (entry.dir) continue;
		seen += 1;
		if (seen % 200 === 0) await breathe();
		const path = `${prefix}${entry.name.replace(/\\/g, '/')}`;
		if (CLUTTER.test(path)) continue;
		if (extensionOf(path) === 'zip' && depth < MAX_ZIP_DEPTH) {
			files.push(...await readZip(await entry.async('arraybuffer'), path.replace(/[^/]*$/, ''), depth + 1));
			continue;
		}
		files.push(rawFile(path, entry.date?.getTime() ?? 0, { text: () => entry.async('string'), blob: () => entry.async('blob') }));
	}
	return files;
}

// Joplin's JEX is a tar archive with a different name. Plain .tar gets the same treatment.
const TAR_EXTENSIONS = new Set(['jex', 'tar']);

async function readTar(data: Blob, prefix: string): Promise<RawFile[] | null> {
	await breathe();
	if (!await looksLikeTar(data)) return null;
	const files: RawFile[] = [];
	for (const entry of await readTarEntries(data, breathe)) {
		const path = `${prefix}${entry.path}`;
		if (CLUTTER.test(path)) continue;
		files.push(rawFile(path, entry.modified, { text: () => entry.data.text(), blob: async () => entry.data }));
	}
	return files;
}

export async function readPickedFiles(picked: readonly PickedFile[]): Promise<RawFile[]> {
	const files: RawFile[] = [];
	for (const { path, file } of picked) {
		if (CLUTTER.test(path)) continue;
		if (extensionOf(file.name) === 'zip') files.push(...await readZip(file, '', 1));
		else if (TAR_EXTENSIONS.has(extensionOf(file.name)) && await looksLikeTar(file)) files.push(...(await readTar(file, '')) ?? []);
		else files.push(rawFile(path.replace(/\\/g, '/').replace(/^\/+/, ''), file.lastModified, { text: () => file.text(), blob: async () => file }));
	}
	// Two ZIPs (Takeout splits big ones) or two folders can hold the same file.
	const byPath = new Map(files.map((file) => [file.path, file]));
	return [...byPath.values()];
}

export const pickedFromInput = (files: FileList | readonly File[]): PickedFile[] => (
	Array.from(files).map((file) => ({ path: file.webkitRelativePath || file.name, file })));

/** Everything in a drop, folders included. Call it inside the drop event: the items are gone right after. */
export async function pickedFromDrop(transfer: DataTransfer): Promise<PickedFile[]> {
	const entries = Array.from(transfer.items ?? [])
		.map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() ?? null : null));
	if (entries.length === 0 || entries.some((entry) => !entry)) return pickedFromInput(transfer.files);

	const picked: PickedFile[] = [];
	const walk = async (entry: FileSystemEntry): Promise<void> => {
		if (entry.isFile) {
			const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
			picked.push({ path: entry.fullPath, file });
			return;
		}
		const reader = (entry as FileSystemDirectoryEntry).createReader();
		for (;;) {
			// It hands them over a hundred at a time, and an empty answer means that was all.
			const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
			if (batch.length === 0) return;
			for (const child of batch) await walk(child);
		}
	};
	for (const entry of entries) await walk(entry!);
	return picked;
}
