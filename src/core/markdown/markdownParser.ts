import MarkdownIt from 'markdown-it';
import type StateInline from 'markdown-it/lib/rules_inline/state_inline.mjs';

// ─────────────────────────────────────────────────────────────────────────────
// The one Markdown grammar.
//
// Paste, import and export used to each have their own idea of what Markdown is, and they
// disagreed: "__text__" came in as bold if you pasted it and underlined if you imported it, and
// an exported underline turned bold the moment you pasted it back. So everything that READS
// Markdown starts from createMarkdownParser(), and toMarkdown.ts only writes what this reads.
//
// On top of stock CommonMark + tables + strikethrough it knows three things:
//   ==text==          highlight, the way Obsidian and friends write it
//   <u> <mark> <br>…  a short list of plain formatting tags. Markdown has no underline and no
//                     highlight colour, so a tag is the only honest way to write one down. This is
//                     NOT html: true. Nothing outside the list is recognised, and the only
//                     attribute that survives is a highlight colour that looks like a colour.
//   [[Note|words]]    links between notes, only when asked for (imports want it, paste doesn't)
// ─────────────────────────────────────────────────────────────────────────────

export type MarkdownParserOptions = {
	/** Read [[Note]], [[Note|words]] and ![[photo.png]]. Tokens come out as `wiki_link`. */
	wikiLinks?: boolean;
	/** Turn "example.com" into a link too, not just "https://example.com". */
	linkBareDomains?: boolean;
};

/** Tags that may appear inside Markdown, and the token (so the mark) each one means. */
const INLINE_TAGS: Record<string, { token: string; tag: string }> = {
	u: { token: 'u', tag: 'u' },
	ins: { token: 'u', tag: 'u' },
	mark: { token: 'mark', tag: 'mark' },
	b: { token: 'strong', tag: 'strong' },
	strong: { token: 'strong', tag: 'strong' },
	i: { token: 'em', tag: 'em' },
	em: { token: 'em', tag: 'em' },
	s: { token: 's', tag: 's' },
	del: { token: 's', tag: 's' },
	strike: { token: 's', tag: 's' },
};

const INLINE_TAG_OPEN = /^<([a-z]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*>/i;
const LINE_BREAK_TAG = /^<br\s*\/?>/i;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;
const WHITESPACE = /\s/;

// A highlight colour ends up in a style attribute, so it has to look like a colour and nothing else.
const COLOR_VALUE = /^(#[0-9a-f]{3,8}|[a-z]{3,30}|(rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)|var\(--[\w-]+\))$/i;

export function safeHighlightColor(value: string | null | undefined): string | null {
	const color = String(value ?? '').trim();
	return COLOR_VALUE.test(color) ? color : null;
}

function readHighlightColor(attributes: string): string | null {
	const named = /\sdata-color="([^"]*)"/i.exec(attributes);
	if (named) return safeHighlightColor(named[1]);
	const styled = /\sstyle="[^"]*?background(?:-color)?:\s*([^;"]+)/i.exec(attributes);
	return styled ? safeHighlightColor(styled[1]) : null;
}

/** Parse everything between `from` and `to` as inline Markdown, wrapped in one pair of tokens. */
function pushWrapped(
	state: StateInline,
	args: { token: string; tag: string; markup: string; from: number; to: number; end: number; attrs?: Array<[string, string]> },
): void {
	const max = state.posMax;
	const open = state.push(`${args.token}_open`, args.tag, 1);
	open.markup = args.markup;
	if (args.attrs?.length) open.attrs = args.attrs;
	state.pos = args.from;
	state.posMax = args.to;
	state.md.inline.tokenize(state);
	state.push(`${args.token}_close`, args.tag, -1).markup = args.markup;
	state.pos = args.end;
	state.posMax = max;
}

/**
 * Walk forward to where `isEnd` says the closing marker is, one token at a time, so a marker
 * inside a code span or a link address is never mistaken for the real one.
 */
function findClosing(state: StateInline, from: number, isEnd: (pos: number) => boolean): number {
	const start = state.pos;
	const max = state.posMax;
	let found = -1;
	state.pos = from;
	while (state.pos < max) {
		if (isEnd(state.pos)) { found = state.pos; break; }
		state.md.inline.skipToken(state);
	}
	state.pos = start;
	return found;
}

function highlightRule(state: StateInline, silent: boolean): boolean {
	const { src, pos: start, posMax: max } = state;
	if (src[start] !== '=' || src[start + 1] !== '=') return false;
	if (silent) return false;
	const first = src[start + 2];
	if (start + 4 >= max || !first || first === '=' || WHITESPACE.test(first)) return false;
	// "if (x==1 && y==2)" is somebody's code, not a highlight, so both ends need a word boundary.
	// Half a highlighted word is written with <mark> instead (toMarkdown.ts).
	if (start > 0 && WORD_CHARACTER.test(src[start - 1])) return false;
	const end = findClosing(state, start + 2, (pos) => (
		src[pos] === '=' && src[pos + 1] === '=' && pos + 1 < max
		&& !WHITESPACE.test(src[pos - 1])
		&& !(pos + 2 < max && WORD_CHARACTER.test(src[pos + 2]))
	));
	if (end < 0 || end === start + 2) return false;
	pushWrapped(state, { token: 'mark', tag: 'mark', markup: '==', from: start + 2, to: end, end: end + 2 });
	return true;
}

function inlineTagRule(state: StateInline, silent: boolean): boolean {
	const { src, pos: start, posMax: max } = state;
	if (src[start] !== '<') return false;
	const rest = src.slice(start, max);
	const lineBreak = LINE_BREAK_TAG.exec(rest);
	if (lineBreak) {
		if (!silent) state.push('hardbreak', 'br', 0);
		state.pos = start + lineBreak[0].length;
		return true;
	}
	if (silent) return false;
	const open = INLINE_TAG_OPEN.exec(rest);
	const known = open ? INLINE_TAGS[open[1].toLowerCase()] : undefined;
	if (!open || !known) return false;
	const from = start + open[0].length;
	const closing = `</${open[1].toLowerCase()}>`;
	const end = findClosing(state, from, (pos) => src.slice(pos, pos + closing.length).toLowerCase() === closing);
	if (end < 0) return false;
	const color = known.token === 'mark' ? readHighlightColor(open[2]) : null;
	pushWrapped(state, {
		token: known.token,
		tag: known.tag,
		markup: open[0],
		from,
		to: end,
		end: end + closing.length,
		attrs: color ? [['data-color', color]] : undefined,
	});
	return true;
}

/** What's inside [[ ]]: where it points, and the words to show for it. */
export type WikiLinkMeta = { target: string; heading: string | null; text: string | null; embed: boolean };

function wikiLinkRule(state: StateInline, silent: boolean): boolean {
	const { src, pos: start, posMax: max } = state;
	const embed = src[start] === '!';
	const open = embed ? start + 1 : start;
	if (src[open] !== '[' || src[open + 1] !== '[') return false;
	const close = src.indexOf(']]', open + 2);
	if (close < 0 || close + 2 > max) return false;
	const inside = src.slice(open + 2, close);
	if (!inside.trim() || inside.includes('\n') || inside.includes('[[')) return false;
	if (!silent) {
		// Inside a table the bar has to be written "\|", or it would end the cell.
		const [address, ...words] = inside.split(/\\?\|/);
		const [target, ...headings] = address.split('#');
		const meta: WikiLinkMeta = {
			target: target.trim(),
			heading: headings.join('#').trim() || null,
			text: words.join('|').trim() || null,
			embed,
		};
		const token = state.push('wiki_link', '', 0);
		token.content = src.slice(start, close + 2);
		token.meta = meta;
	}
	state.pos = close + 2;
	return true;
}

export function createMarkdownParser(options: MarkdownParserOptions = {}): MarkdownIt {
	const parser = new MarkdownIt({ html: false, linkify: true, typographer: false });
	parser.inline.ruler.before('emphasis', 'highlight', highlightRule);
	parser.inline.ruler.before('autolink', 'formatting_tags', inlineTagRule);
	if (options.wikiLinks) parser.inline.ruler.before('link', 'wiki_link', wikiLinkRule);
	if (options.linkBareDomains === false) {
		// Every two-letter ending counts as a country, so "readme.md" became a link to Moldova.
		parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
	}
	return parser;
}
