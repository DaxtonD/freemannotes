// Reading a tar archive by hand, which is what Joplin's JEX export is underneath. Tar is gloriously
// dumb: a 512-byte header, the file, padding up to the next 512, repeat. So we only ever read the
// headers, and each file stays a slice of the original Blob until somebody actually asks for it. A
// JEX full of photos never has to sit in memory all at once.

export type TarEntry = { path: string; modified: number; data: Blob };

const BLOCK = 512;

const decoder = new TextDecoder();

/** A header field: text up to the first NUL. */
const field = (bytes: Uint8Array, start: number, length: number): string => {
	const slice = bytes.subarray(start, start + length);
	const end = slice.indexOf(0);
	return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
};

/** Sizes and times are octal text, space- or NUL-padded. */
const octal = (bytes: Uint8Array, start: number, length: number): number => {
	const text = field(bytes, start, length).trim();
	return text ? parseInt(text, 8) || 0 : 0;
};

/** PAX headers are "LENGTH key=value\n" records; only the path matters to us. */
function paxPath(text: string): string | null {
	for (const record of text.split('\n')) {
		const match = /^\d+ path=(.*)$/.exec(record);
		if (match) return match[1];
	}
	return null;
}

/** True when the first block looks like a tar header ("ustar" magic, or a checksum that adds up). */
export async function looksLikeTar(data: Blob): Promise<boolean> {
	if (data.size < BLOCK) return false;
	const header = new Uint8Array(await data.slice(0, BLOCK).arrayBuffer());
	if (field(header, 257, 5) === 'ustar') return true;
	let sum = 0;
	for (let index = 0; index < BLOCK; index += 1) sum += index >= 148 && index < 156 ? 32 : header[index];
	return sum === octal(header, 148, 8) && sum > 256;
}

export async function readTarEntries(data: Blob, onProgress?: () => Promise<void>): Promise<TarEntry[]> {
	const entries: TarEntry[] = [];
	let offset = 0;
	// Long names arrive as their own entry ("L" for GNU, "x" for PAX) just before the file they name.
	let pendingPath: string | null = null;
	let seen = 0;
	while (offset + BLOCK <= data.size) {
		const header = new Uint8Array(await data.slice(offset, offset + BLOCK).arrayBuffer());
		// Two empty blocks mark the end; one is enough to stop.
		if (header.every((byte) => byte === 0)) break;
		const size = octal(header, 124, 12);
		const type = String.fromCharCode(header[156] || 48);
		const start = offset + BLOCK;
		offset = start + Math.ceil(size / BLOCK) * BLOCK;
		seen += 1;
		if (onProgress && seen % 200 === 0) await onProgress();

		if (type === 'L' || type === 'x') {
			const text = await data.slice(start, start + size).text();
			pendingPath = type === 'L' ? text.replace(/\0+$/, '') : paxPath(text) ?? pendingPath;
			continue;
		}
		const prefix = field(header, 345, 155);
		const name = pendingPath ?? (prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100));
		pendingPath = null;
		// Only ordinary files. Folders, links and global PAX headers have nothing for us.
		if (type !== '0' && type !== '7') continue;
		entries.push({
			path: name.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, ''),
			modified: octal(header, 136, 12) * 1000,
			data: data.slice(start, start + size),
		});
	}
	return entries;
}
