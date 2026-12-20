// The block of "key: value" lines between two --- rules at the top of a Markdown file. Obsidian,
// Joplin, Bear and Apple Notes all use it for what Markdown itself can't hold: tags, dates, a title.
//
// This is a small corner of YAML on purpose: text, numbers, true/false, dates and lists of those.
// That's all any of those apps write there, and a full YAML parser is a big dependency with a long
// history of surprises to have pointed at files strangers hand us. Anything else is skipped, never
// guessed at.

export type FrontMatterValue = string | string[];
export type FrontMatter = Record<string, FrontMatterValue>;

function unquote(raw: string): string {
	const value = raw.trim();
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		try { return String(JSON.parse(value)); } catch { return value.slice(1, -1); }
	}
	if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
	// " # note to self" after a plain value is a comment.
	return value.replace(/\s+#.*$/, '');
}

/** Split "a, 'b, c', d" at the commas that aren't inside quotes. */
function splitList(raw: string): string[] {
	const parts = raw.match(/\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+)/g) ?? [];
	return parts.map(unquote).filter((part) => part !== '');
}

/** Splits a file into its front matter and the rest. A file without any comes back whole. */
export function readFrontMatter(text: string): { meta: FrontMatter; body: string } {
	const source = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const block = /^---[ \t]*\n([\s\S]*?)(?:\n)?^(?:---|\.\.\.)[ \t]*(?:\n|$)/m.exec(source);
	if (!block || block.index !== 0) return { meta: {}, body: source };
	const meta: FrontMatter = {};
	let key = '';
	for (const line of block[1].split('\n')) {
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item && key) {
			const value = unquote(item[1]);
			const current = meta[key];
			if (value) meta[key] = Array.isArray(current) ? [...current, value] : [value];
			continue;
		}
		const pair = /^([^\s:#][^:]*):(?:\s+(.*))?$/.exec(line);
		if (!pair) {
			// Indented lines belong to something we don't read. Forget which key we were under.
			if (line.trim() && !line.trim().startsWith('#')) key = '';
			continue;
		}
		key = pair[1].trim().toLowerCase();
		const raw = (pair[2] ?? '').trim();
		if (raw === '|' || raw === '>' || raw.startsWith('{')) { key = ''; continue; }
		meta[key] = raw.startsWith('[') && raw.endsWith(']') ? splitList(raw.slice(1, -1)) : unquote(raw);
	}
	// A file that merely starts with a horizontal rule isn't front matter. "a: b" is the difference.
	if (Object.keys(meta).length === 0 && block[1].trim()) return { meta: {}, body: source };
	return { meta, body: source.slice(block[0].length).replace(/^\n+/, '') };
}

export function frontMatterList(value: FrontMatterValue | undefined): string[] {
	if (Array.isArray(value)) return value;
	// "tags: home, garden" and the older "tags: home garden" are both out there. Only commas split:
	// a label is allowed to have a space in it.
	return value ? value.split(',').map((part) => part.trim()).filter(Boolean) : [];
}

export function frontMatterDate(value: FrontMatterValue | undefined): number | undefined {
	const text = Array.isArray(value) ? value[0] : value;
	if (!text) return undefined;
	// Joplin writes "2021-05-03 10:00:00Z", which not every browser reads.
	const time = Date.parse(text.trim().replace(/^(\d{4}-\d\d-\d\d) (\d)/, '$1T$2'));
	return Number.isFinite(time) ? time : undefined;
}

const PLAIN_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} _./()+-]*$/u;
const LOOKS_LIKE_SOMETHING_ELSE = /^(true|false|yes|no|on|off|null|~|[\d.+-][\d.,:eE+_-]*)$/i;

function quote(value: string): string {
	const plain = PLAIN_TEXT.test(value) && !LOOKS_LIKE_SOMETHING_ELSE.test(value) && value === value.trim();
	return plain ? value : JSON.stringify(value);
}

export function writeFrontMatter(fields: Record<string, string | readonly string[] | boolean | Date | null | undefined>): string {
	const lines: string[] = [];
	for (const [key, value] of Object.entries(fields)) {
		if (value === null || value === undefined || value === false) continue;
		if (value === true) lines.push(`${key}: true`);
		else if (value instanceof Date) { if (Number.isFinite(value.getTime())) lines.push(`${key}: ${value.toISOString()}`); }
		else if (typeof value === 'string') lines.push(`${key}: ${quote(value)}`);
		else if (value.length > 0) lines.push(`${key}:`, ...value.map((item) => `  - ${quote(item)}`));
	}
	return lines.length > 0 ? `---\n${lines.join('\n')}\n---\n` : '';
}
