// File names that every computer accepts. An export gets unzipped on Windows as often as not, and
// Windows is the fussy one: no colons or question marks, no trailing dot, no file called "con", and
// "Shopping.md" and "shopping.md" are the same file.

const RESERVED_ON_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Long paths still break on Windows, and a path is the folders plus this. */
const MAX_NAME_LENGTH = 100;

export function safeFileName(name: string, fallback = 'Untitled'): string {
	const clean = Array.from(String(name ?? '').normalize('NFC')
		// eslint-disable-next-line no-control-regex
		.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '_'))
		.slice(0, MAX_NAME_LENGTH)
		.join('')
		.replace(/[. ]+$/, '');
	if (!clean) return fallback;
	return RESERVED_ON_WINDOWS.test(clean) ? `${clean}_` : clean;
}

/** Hands out each name once. The second "Shopping" becomes "Shopping (2)" instead of replacing the first. */
export class UniqueNames {
	private readonly used = new Set<string>();

	take(name: string, extension = ''): string {
		for (let count = 1; ; count += 1) {
			const candidate = `${name}${count > 1 ? ` (${count})` : ''}${extension}`;
			const key = candidate.toLowerCase();
			if (this.used.has(key)) continue;
			this.used.add(key);
			return candidate;
		}
	}
}

/** "photo.jpg" → ["photo", ".jpg"]. */
export function splitExtension(fileName: string): [string, string] {
	const match = /\.[A-Za-z0-9]{1,10}$/.exec(fileName.trim());
	return match ? [fileName.trim().slice(0, -match[0].length), match[0]] : [fileName.trim(), ''];
}

/** A path as it has to be written inside a Markdown link. */
export function linkPath(path: string): string {
	return path.split('/').map((part) => encodeURIComponent(part).replace(/[()]/g, (char) => (char === '(' ? '%28' : '%29'))).join('/');
}
