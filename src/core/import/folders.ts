import type { RawFile } from './ImportTypes';

/**
 * The folder everything is in, if there is one. A zipped vault is one folder holding all the rest,
 * and that folder is the vault itself rather than a collection inside it.
 */
export function sharedRoot(files: readonly RawFile[]): string {
	const first = files[0]?.path.split('/') ?? [];
	let depth = 0;
	while (depth < first.length - 1 && files.every((file) => file.path.split('/')[depth] === first[depth] && file.path.split('/').length > depth + 1)) depth += 1;
	return first.slice(0, depth).join('/');
}

/** The folders between the root and a file, outermost first. */
export function foldersOf(file: RawFile, root: string): string[] {
	const inside = root ? file.path.slice(root.length + 1) : file.path;
	return inside.split('/').slice(0, -1).map((part) => part.trim()).filter(Boolean);
}
