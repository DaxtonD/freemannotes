import type { JSONContent } from '@tiptap/core';
import { safeHighlightColor } from './markdownParser';

// ─────────────────────────────────────────────────────────────────────────────
// A note → Markdown.
//
// The rule this file lives by: whatever it writes, fromMarkdown.ts reads back as the same note.
// tests/markdown-round-trip.test.js checks that on a few thousand made-up notes, which is how
// most of the odd-looking conditions below got here.
//
// Markdown can't say everything. Underline and highlight colours go out as <u> and <mark>, which
// GitHub, Obsidian and friends all draw properly. (The old exporter wrote underline as __text__.
// That's bold. Everywhere.) Runs of several blank lines come out as one, because that's all
// Markdown has.
// ─────────────────────────────────────────────────────────────────────────────

export type ToMarkdownOptions = {
	/** How to write a link to another note. Defaults to [[its name]]. */
	noteLink?: (target: { id: string; label: string }) => string;
};

type Mark = { type: string; attrs?: Record<string, unknown> };

/** Outermost first. Code isn't here: in this editor it can't be combined with anything. */
const MARK_ORDER = ['link', 'underline', 'highlight', 'strike', 'bold', 'italic'] as const;
type OrderedMark = typeof MARK_ORDER[number];

const DELIMITER: Partial<Record<OrderedMark, string>> = { highlight: '==', strike: '~~', bold: '**', italic: '*' };
const TAG: Partial<Record<OrderedMark, string>> = { underline: 'u', highlight: 'mark', strike: 's', bold: 'strong', italic: 'em' };

const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD = /[\p{L}\p{N}]/u;
const HALF_AN_EMOJI = /[\ud800-\udfff]/;

const isSpace = (char: string): boolean => char === '' || /\s/.test(char);
/** "Is this punctuation?", answered "maybe" for emoji, which parsers don't agree on. */
const maybePunctuation = (char: string): boolean => PUNCTUATION.test(char) || HALF_AN_EMOJI.test(char);
const surelyPunctuation = (char: string): boolean => PUNCTUATION.test(char) && !HALF_AN_EMOJI.test(char);

// ── Text ─────────────────────────────────────────────────────────────────────

/**
 * Put a backslash only where Markdown would otherwise read something into the text. Escaping
 * every possible character is safer and turns "5 * 3" and file_name into noise.
 */
function escapeText(text: string, before: string, after: string, inLink = false): string {
	let out = '';
	for (let i = 0; i < text.length; i += 1) {
		const char = text[i];
		const previous = i > 0 ? text[i - 1] : before;
		const next = i + 1 < text.length ? text[i + 1] : after;
		let escape = false;
		switch (char) {
			case '\\': escape = next === '' || next === '\n' || maybePunctuation(next); break;
			case '`': case '[': escape = true; break;
			case ']': escape = true; break;
			case '*': escape = !(isSpace(previous) && isSpace(next)); break;
			case '_': escape = !(isSpace(previous) && isSpace(next)) && !(WORD.test(previous) && WORD.test(next)); break;
			case '~': escape = previous === '~' || next === '~'; break;
			case '=': escape = previous === '=' || next === '='; break;
			case '<': escape = /[a-z/!?]/i.test(next); break;
			case '&': escape = /^&(#\d+|#x[\da-f]+|[a-z][\da-z]*);/i.test(text.slice(i, i + 40)); break;
			case '!': escape = next === '['; break;
			default: break;
		}
		out += escape ? `\\${char}` : char;
	}
	// "]" only means something after a "[", and both are escaped together or not at all.
	return inLink || out.includes('\\[') ? out : out.replace(/\\\]/g, ']');
}

/** Things that only mean something at the start of a line: "# ", "- ", "1. ", "> ", "---". */
function escapeLineStart(line: string): string {
	const indent = /^[ \t]+/.exec(line)?.[0] ?? '';
	const rest = line.slice(indent.length);
	// Markdown drops spaces at the start of a line. Writing the first one out keeps them all.
	const lead = indent && rest ? `${indent[0] === '\t' ? '&#9;' : '&#32;'}${indent.slice(1)}` : '';
	// A row of dashes or equals signs makes a heading of the line above, or a table of it.
	if (/^=+\s*$/.test(rest) || (/^[-:|][-:|\s]*$/.test(rest) && rest.includes('-'))) return `${lead}\\${rest}`;
	if (/^(#{1,6}|[-+*])(\s|$)/.test(rest) || /^>/.test(rest) || /^~~~/.test(rest)) return `${lead}\\${rest}`;
	const numbered = /^(\d{1,9})([.)])(\s|$)/.exec(rest);
	if (numbered) return `${lead}${numbered[1]}\\${rest.slice(numbered[1].length)}`;
	return lead + rest;
}

function codeSpan(text: string): string {
	const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
	const fence = '`'.repeat(longest + 1);
	const pad = /^`|`$|^ .* $/.test(text) ? ' ' : '';
	return `${fence}${pad}${text}${pad}${fence}`;
}

// ── Formatting ───────────────────────────────────────────────────────────────

const markOf = (node: JSONContent, type: string): Mark | undefined => (
	(node.marks ?? []) as Mark[]).find((mark) => mark.type === type);
const isCode = (node: JSONContent): boolean => Boolean(markOf(node, 'code'));
const sameMark = (a: Mark | undefined, b: Mark | undefined): boolean => (
	a?.type === b?.type
	&& (a?.attrs?.href ?? null) === (b?.attrs?.href ?? null)
	&& (a?.attrs?.color ?? null) === (b?.attrs?.color ?? null));

/** The first character a node will write, or a stand-in for the symbol it will start with. */
function firstCharacter(node: JSONContent | undefined, level: number, end: string): string {
	if (!node) return end;
	if (node.type === 'hardBreak') return '\n';
	if (node.type === 'reference') return '[';
	if (isCode(node)) return '`';
	if (MARK_ORDER.slice(level).some((type) => markOf(node, type))) {
		// A leading space gets moved outside the formatting, so a space is what comes first.
		return /^\s/.test(node.text ?? '') ? ' ' : markOf(node, 'link') && level === 0 ? '[' : '*';
	}
	return node.text?.[0] ?? '';
}

function trimRun(nodes: JSONContent[]): { lead: string; inner: JSONContent[]; trail: string } {
	const inner = nodes.map((node) => ({ ...node }));
	let lead = '';
	let trail = '';
	while (inner.length > 0) {
		const first = inner[0];
		if (first.type === 'hardBreak') { lead += '\n'; inner.shift(); continue; }
		if (first.type !== 'text' || isCode(first)) break;
		const space = /^\s*/.exec(first.text ?? '')![0];
		lead += space;
		first.text = (first.text ?? '').slice(space.length);
		if (first.text) break;
		inner.shift();
	}
	while (inner.length > 0) {
		const last = inner[inner.length - 1];
		if (last.type === 'hardBreak') { trail = `\n${trail}`; inner.pop(); continue; }
		if (last.type !== 'text' || isCode(last)) break;
		const space = /\s*$/.exec(last.text ?? '')![0];
		trail = space + trail;
		last.text = (last.text ?? '').slice(0, (last.text ?? '').length - space.length);
		if (last.text) break;
		inner.pop();
	}
	return { lead, inner, trail };
}

/** Can "**" (or * ~~ ==) sit here and be read as formatting, given what's around it? */
function delimiterWorks(type: OrderedMark, before: string, inner: string, after: string): boolean {
	const first = inner[0] ?? '';
	const last = inner[inner.length - 1] ?? '';
	if (isSpace(first) || isSpace(last)) return false;
	if (type === 'highlight') {
		return !WORD.test(before) && !WORD.test(after) && first !== '=' && last !== '=' && !HALF_AN_EMOJI.test(before + after);
	}
	if (maybePunctuation(first) && !(isSpace(before) || surelyPunctuation(before))) return false;
	if (maybePunctuation(last) && !(isSpace(after) || surelyPunctuation(after))) return false;
	if (type === 'strike') return before !== '~' && after !== '~' && first !== '~' && last !== '~';
	// Two runs of stars touching each other ("**a***b*") is anybody's guess.
	if (before === '*' || after === '*') return false;
	if (type === 'bold' && (first === '*' || last === '*')) return /^\*[^*]+\*$/.test(inner);
	return first !== '*' && last !== '*';
}

function wrap(mark: Mark, nodes: JSONContent[], level: number, before: string, after: string, options: ToMarkdownOptions): string {
	const type = mark.type as OrderedMark;
	if (type === 'link') return writeLink(String(mark.attrs?.href ?? ''), nodes, level, options);
	const color = type === 'highlight' ? safeHighlightColor(mark.attrs?.color as string | null) : null;
	const delimiter = color ? undefined : DELIMITER[type];
	if (delimiter) {
		const inner = writeRun(nodes, level + 1, delimiter[0], delimiter[0], options);
		if (delimiterWorks(type, before, inner, after)) return `${delimiter}${inner}${delimiter}`;
	}
	const tag = TAG[type]!;
	const inner = writeRun(nodes, level + 1, '>', '<', options);
	return `<${tag}${color ? ` style="background-color: ${color}"` : ''}>${inner}</${tag}>`;
}

function writeLink(href: string, nodes: JSONContent[], level: number, options: ToMarkdownOptions): string {
	const plain = nodes.length === 1 && nodes[0].type === 'text' && (nodes[0].marks ?? []).length === 1;
	if (plain && nodes[0].text === href && /^(https?:\/\/|mailto:)[^\s<>]+$/i.test(href)) return `<${href}>`;
	const address = /[\s()<>]/.test(href) ? `<${href.replace(/[<>\n]/g, encodeURIComponent)}>` : href;
	return `[${writeRun(nodes, level + 1, '[', ']', options)}](${address})`;
}

/** Write a stretch of inline content, one kind of formatting at a time, outermost first. */
function writeRun(nodes: JSONContent[], level: number, before: string, after: string, options: ToMarkdownOptions): string {
	if (level >= MARK_ORDER.length) return writeLeaves(nodes, before, after, options);
	const type = MARK_ORDER[level];
	let out = '';
	for (let i = 0; i < nodes.length;) {
		const mark = isCode(nodes[i]) ? undefined : markOf(nodes[i], type);
		let end = i + 1;
		while (end < nodes.length && sameMark(mark, isCode(nodes[end]) ? undefined : markOf(nodes[end], type))) end += 1;
		const run = nodes.slice(i, end);
		const previous = out ? out[out.length - 1] : before;
		const next = firstCharacter(nodes[end], level, after);
		if (!mark) {
			out += writeRun(run, level + 1, previous, next, options);
		} else {
			const { lead, inner, trail } = trimRun(run);
			const start = lead ? lead[lead.length - 1] : previous;
			out += lead + (inner.length > 0 ? wrap(mark, inner, level, start, trail ? trail[0] : next, options) : '') + trail;
		}
		i = end;
	}
	return out;
}

function writeLeaves(nodes: JSONContent[], before: string, after: string, options: ToMarkdownOptions): string {
	let out = '';
	nodes.forEach((node, index) => {
		const next = firstCharacter(nodes[index + 1], MARK_ORDER.length, after);
		if (node.type === 'hardBreak') out += '\n';
		else if (node.type === 'reference') out += writeReference(node, options);
		else if (isCode(node)) out += codeSpan(node.text ?? '');
		else out += escapeText(node.text ?? '', out ? out[out.length - 1] : before, next, Boolean(markOf(node, 'link')));
	});
	return out;
}

function writeReference(node: JSONContent, options: ToMarkdownOptions): string {
	const id = String(node.attrs?.id ?? '');
	const label = String(node.attrs?.label ?? '').trim() || id;
	// A person isn't a note. [[Alice]] made an empty "Alice" page in Obsidian.
	if (node.attrs?.type === 'user') return escapeText(`@${label}`, '', '');
	return options.noteLink?.({ id, label }) ?? writeNoteLink(label);
}

/** [[File name]], or [[File name|words]] when the words aren't the name. */
export function writeNoteLink(fileName: string, words?: string): string {
	const clean = (text: string): string => text.replace(/[[\]|\n]/g, ' ').trim();
	const target = clean(fileName).replace(/#/g, ' ').trim();
	const shown = clean(words ?? fileName);
	return shown && shown !== target ? `[[${target}|${shown}]]` : `[[${target}]]`;
}

/** Neighbours with identical formatting are one run. Two code spans in a row would close each other. */
function joinNeighbours(nodes: JSONContent[]): JSONContent[] {
	const out: JSONContent[] = [];
	for (const node of nodes) {
		const last = out[out.length - 1];
		if (last?.type === 'text' && node.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])) {
			out[out.length - 1] = { ...last, text: `${last.text ?? ''}${node.text ?? ''}` };
		} else {
			out.push(node);
		}
	}
	return out;
}

/** One block's inline content as raw lines, before anything is done about how lines start. */
function inlineLines(node: JSONContent, options: ToMarkdownOptions): string[] {
	return writeRun(joinNeighbours(node.content ?? []), 0, '', '', options).split('\n').map((line) => line.replace(/[ \t]+$/, ''));
}

/** Markdown for one line of formatted text, such as a checklist item. */
export function inlineToMarkdown(content: JSONContent[], options: ToMarkdownOptions = {}): string {
	return inlineLines({ content }, options).join(' ').trim();
}

// ── Blocks ───────────────────────────────────────────────────────────────────

const isBlank = (node: JSONContent): boolean => node.type === 'paragraph' && !(node.content ?? []).some((child) => (
	child.type === 'reference' || Boolean(child.text?.trim())));

const HARD_BREAK = '  \n';

function writeBlocks(nodes: JSONContent[], options: ToMarkdownOptions, inItem = false): string {
	const chunks: Array<{ text: string; type: string }> = [];
	let lines: string[] = [];
	const endParagraph = (): void => {
		if (lines.length > 0) chunks.push({ text: lines.join(HARD_BREAK), type: 'paragraph' });
		lines = [];
	};
	nodes.forEach((node, index) => {
		if (node.type === 'paragraph') {
			if (isBlank(node)) { endParagraph(); return; }
			// A line with nothing on it would end the paragraph, so a blank line in the middle of one does.
			for (const line of inlineLines(node, options)) {
				if (line.trim()) lines.push(escapeLineStart(line));
				else endParagraph();
			}
			return;
		}
		endParagraph();
		let before = index;
		while (before > 0 && nodes[before - 1].type === node.type) before -= 1;
		const text = writeBlock(node, options, (index - before) % 2 === 1);
		if (text) chunks.push({ text, type: node.type ?? '' });
	});
	endParagraph();
	return chunks.reduce((out, chunk, index) => {
		if (index === 0) return chunk.text;
		// A nested list sits right under its line. Everything else gets a blank line between, and so
		// does a list Markdown won't start straight after text: one numbered from anything but 1, or
		// one whose first item is empty.
		const tight = inItem && index === 1 && /List$/.test(chunk.type) && /^([-*]|1[.)]) +\S/.test(chunk.text);
		return `${out}${tight ? '\n' : '\n\n'}${chunk.text}`;
	}, '');
}

function writeItem(item: JSONContent, marker: string, options: ToMarkdownOptions): string {
	const content = item.content ?? [];
	const isTask = marker.includes('[');
	const indent = ' '.repeat(isTask ? 2 : marker.length);
	const startsEmpty = content.length > 1 && isBlank(content[0]);
	let body = writeBlocks(content, options, true);
	// An item whose own line is empty: the marker stands alone and the rest goes underneath.
	if (startsEmpty && body) body = `${isTask ? '' : '<br>'}\n${/^([-*]|\d+[.)]) /.test(body) ? '' : '\n'}${body}`;
	const [first, ...rest] = body.split('\n');
	return [`${marker}${first}`.replace(/\s+$/, ''), ...rest.map((line) => (line ? indent + line : line))].join('\n');
}

function writeBlock(node: JSONContent, options: ToMarkdownOptions, alternate: boolean): string {
	switch (node.type) {
		case 'heading': {
			const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
			const text = inlineLines(node, options).filter((line) => line.trim()).join('<br>').trim();
			// "# Title #" loses its last # unless it's escaped.
			return text ? `${'#'.repeat(level)} ${text.replace(/(#+)$/, '\\$1')}` : '';
		}
		case 'blockquote':
			return writeBlocks(node.content ?? [], options).split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
		case 'codeBlock': {
			const text = (node.content ?? []).map((child) => child.text ?? '').join('');
			const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length));
			const fence = '`'.repeat(longest + 1);
			return `${fence}${String(node.attrs?.language ?? '').replace(/[`\s]/g, '')}\n${text}${text ? '\n' : ''}${fence}`;
		}
		case 'horizontalRule':
			return '---';
		// Two lists of the same kind in a row would run together, so every other one changes its marker.
		case 'bulletList':
			return (node.content ?? []).map((item) => writeItem(item, alternate ? '* ' : '- ', options)).join('\n');
		case 'orderedList': {
			const start = Number(node.attrs?.start ?? 1);
			return (node.content ?? []).map((item, index) => (
				writeItem(item, `${start + index}${alternate ? ')' : '.'} `, options))).join('\n');
		}
		case 'taskList':
			return (node.content ?? []).map((item) => writeItem(item, `${alternate ? '*' : '-'} [${item.attrs?.checked ? 'x' : ' '}] `, options)).join('\n');
		case 'table':
			return writeTable(node, options);
		case 'paragraph':
			return writeBlocks([node], options);
		default:
			return writeBlocks(node.content ?? [], options);
	}
}

function writeCell(cell: JSONContent, options: ToMarkdownOptions): string {
	const lines: string[] = [];
	const visit = (node: JSONContent): void => {
		if (node.type === 'paragraph' || node.type === 'heading') lines.push(...inlineLines(node, options));
		else if (node.type === 'codeBlock') lines.push(...(node.content ?? []).flatMap((child) => (child.text ?? '').split('\n')).filter(Boolean).map(codeSpan));
		else (node.content ?? []).forEach(visit);
	};
	(cell.content ?? []).forEach(visit);
	return lines.map((line) => line.trim()).join('<br>').replace(/^(<br>)+|(<br>)+$/g, '').replace(/\|/g, '\\|');
}

function writeTable(node: JSONContent, options: ToMarkdownOptions): string {
	const rows = (node.content ?? []).map((row) => (row.content ?? []).flatMap((cell) => [
		writeCell(cell, options),
		...Array.from({ length: Math.max(0, (Number(cell.attrs?.colspan) || 1) - 1) }, () => ''),
	]));
	const width = Math.max(0, ...rows.map((row) => row.length));
	if (width === 0) return '';
	const line = (cells: string[]): string => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
	return [line(rows[0]), line(Array.from({ length: width }, () => '---')), ...rows.slice(1).map(line)].join('\n');
}

/** Turn a text note's JSON into Markdown. */
export function noteJsonToMarkdown(doc: JSONContent | null | undefined, options: ToMarkdownOptions = {}): string {
	return writeBlocks(doc?.content ?? [], options).trim();
}
