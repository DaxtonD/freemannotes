import { createMarkdownParser } from '../../markdown/markdownParser';

// ─────────────────────────────────────────────────────────────────────────────
// Evernote's note body (ENML, a cut-down XHTML) → Markdown, which markdownToNoteJson then reads the
// same way it reads an Obsidian note. Going through Markdown rather than straight to the editor's
// JSON means one converter, already tested, decides what a list or a table or a task becomes.
//
// Read with a small tokenizer rather than the browser's HTML parser, the same as keepHtml.ts: ENML
// is machine-made with a known handful of tags, and this way it can be tested in plain Node.
//
// Evernote has written to-dos two ways over the years, and both turn up in real exports:
//   old:  <div><en-todo checked="true"/>Milk</div>
//   new:  <ul style="--en-todo:true;"><li style="--en-checked:true;"><div>Milk</div></li></ul>
// Code blocks likewise: <pre> in old notes, <div style="--en-codeblock:true;"> in new ones.
//
// Pictures and files (<en-media>) are left out of the text on purpose. Here they sit beside a note,
// not inside it, so evernote.ts attaches every one of a note's files and this only has the words.
// ─────────────────────────────────────────────────────────────────────────────

const { unescapeAll } = createMarkdownParser().utils;
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)|</gi;
const decode = (text: string): string => text.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (code) => unescapeAll(code));

const attr = (attributes: string, name: string): string | null => {
	const match = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(` ${attributes}`);
	return match ? decode(match[2] ?? match[3] ?? '') : null;
};
const styleOf = (attributes: string): string => (attr(attributes, 'style') ?? '').toLowerCase();
const styleValue = (style: string, name: string): string => new RegExp(`(?:^|;)\\s*${name.replace(/-/g, '\\-')}\\s*:\\s*([^;]+)`).exec(style)?.[1].trim() ?? '';

type Mark = 'bold' | 'italic' | 'underline' | 'strike' | 'highlight' | 'code';
const MARK_ORDER: Mark[] = ['underline', 'highlight', 'strike', 'bold', 'italic', 'code'];
const TAG_MARKS: Record<string, Mark> = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', s: 'strike', strike: 'strike', del: 'strike', code: 'code', tt: 'code' };

function marksFromStyle(style: string): Mark[] {
	const weight = styleValue(style, 'font-weight');
	const decoration = styleValue(style, 'text-decoration');
	const background = styleValue(style, 'background-color');
	return [
		...(weight === 'bold' || Number(weight) >= 600 ? ['bold' as const] : []),
		...(styleValue(style, 'font-style') === 'italic' ? ['italic' as const] : []),
		...(decoration.includes('underline') ? ['underline' as const] : []),
		...(decoration.includes('line-through') ? ['strike' as const] : []),
		// Evernote's highlighter. A white or see-through background is just the page.
		...(styleValue(style, '--en-highlight') || (background && !/^(#fff(fff)?|white|transparent|rgba?\(\s*255\s*,\s*255\s*,\s*255)/.test(background)) ? ['highlight' as const] : []),
	];
}

type Run = { text: string; marks: Mark[]; href: string | null };
type LineKind =
	| { type: 'text'; heading: number }
	| { type: 'item'; depth: number; ordered: boolean; number: number; task: boolean | null }
	| { type: 'code' }
	| { type: 'rule' };
type Line = { kind: LineKind; runs: Run[]; quote: number };
type Block = { type: 'line'; line: Line } | { type: 'table'; rows: Run[][][] };

// Backslash-escape everything Markdown could read as formatting. Over-escaping costs nothing: a
// backslash before punctuation is always just the punctuation.
const escapeText = (text: string): string => text.replace(/([\\`*_[\]<>~|=#])/g, '\\$1');

function wrap(text: string, marks: readonly Mark[]): string {
	// "** bold**" isn't bold in Markdown, so the spaces go outside the markers.
	const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, ''];
	if (!middle) return text;
	let out = middle;
	for (const mark of [...MARK_ORDER].reverse()) {
		if (!marks.includes(mark)) continue;
		if (mark === 'bold') out = `**${out}**`;
		else if (mark === 'italic') out = `*${out}*`;
		else if (mark === 'strike') out = `~~${out}~~`;
		else if (mark === 'highlight') out = `==${out}==`;
		else if (mark === 'underline') out = `<u>${out}</u>`;
	}
	return `${before}${out}${after}`;
}

function runsToMarkdown(runs: readonly Run[]): string {
	// Neighbours with the same formatting become one, so "**a****b**" doesn't happen.
	const merged: Run[] = [];
	for (const run of runs) {
		const last = merged[merged.length - 1];
		if (last && last.href === run.href && last.marks.join() === run.marks.join()) last.text += run.text;
		else merged.push({ ...run, marks: [...run.marks] });
	}
	return merged.map((run) => {
		if (run.marks.includes('code')) {
			const ticks = run.text.includes('`') ? '``' : '`';
			const plain = run.text.trim() ? `${ticks}${run.text}${ticks}` : run.text;
			return run.href ? `[${plain}](${safeHref(run.href)})` : plain;
		}
		const text = wrap(escapeText(run.text), run.marks);
		if (!run.href) return text;
		// A bare address written as itself is left for the linker; anything else is a proper link.
		return run.text.trim() === run.href ? text : `[${text}](${safeHref(run.href)})`;
	}).join('');
}

const HREF_ESCAPES: Record<string, string> = { ' ': '%20', '(': '%28', ')': '%29', '<': '%3C', '>': '%3E' };
const safeHref = (href: string): string => href.trim().replace(/[ ()<>]/g, (ch) => HREF_ESCAPES[ch]);

/** A line that would otherwise read as a list, a heading or a quote stays plain text. */
// A backslash before a digit isn't an escape in Markdown, so "1." is guarded by escaping the dot.
const guardLineStart = (text: string): string => text
	.replace(/^(\s*)([-+])(\s|$)/, '$1\\$2$3')
	.replace(/^(\s*)(\d+)([.)])(\s|$)/, '$1$2\\$3$4');

function lineToMarkdown(line: Line): string {
	const quote = '> '.repeat(line.quote);
	const kind = line.kind;
	if (kind.type === 'rule') return `${quote}---`;
	if (kind.type === 'code') return `${quote}${line.runs.map((run) => run.text).join('')}`;
	const text = runsToMarkdown(line.runs).replace(/\s+$/, '');
	if (kind.type === 'item') {
		const bullet = kind.ordered ? `${kind.number}.` : '-';
		const box = kind.task === null ? '' : kind.task ? '[x] ' : '[ ] ';
		// Four spaces a level reaches past both "- " and "1. ", so nesting reads right under either.
		return `${quote}${'    '.repeat(kind.depth)}${bullet} ${box}${text}`;
	}
	if (kind.heading > 0) return text ? `${quote}${'#'.repeat(kind.heading)} ${text}` : quote;
	return `${quote}${guardLineStart(text)}`;
}

function tableToMarkdown(rows: Run[][][]): string[] {
	const width = Math.max(1, ...rows.map((row) => row.length));
	const cell = (runs: Run[] | undefined): string => (runs ? runsToMarkdown(runs).replace(/\n/g, ' ').trim() : '') || ' ';
	const lines = rows.map((row) => `| ${Array.from({ length: width }, (_, index) => cell(row[index])).join(' | ')} |`);
	// Markdown tables need a header row; Evernote's don't have one, so the first row plays it.
	lines.splice(1, 0, `|${' --- |'.repeat(width)}`);
	return lines;
}

/** ENML (the inside of <content>, with or without the XML wrapper) → Markdown. */
export function enmlToMarkdown(enml: string): string {
	const blocks: Block[] = [];
	const open: Array<{ tag: string; marks: Mark[]; href: string | null }> = [];
	const lists: Array<{ ordered: boolean; todo: boolean; count: number }> = [];
	// What each open <div> was, so closing the right one ends an Evernote 10 code block.
	const divs: Array<'code' | 'plain'> = [];
	// Set inside newLine(), which TypeScript can't see from here, so it has to be told the type.
	let current = null as Line | null;
	let quote = 0;
	let codeDepth = 0; // inside <pre> or an Evernote 10 code block
	let skipDepth = 0; // inside something with no words worth keeping (<en-crypt>, <style>, <head>)
	let table: { rows: Run[][][]; row: Run[][] | null; cell: Run[] | null } | null = null;

	const newLine = (kind: LineKind): Line => {
		const line: Line = { kind, runs: [], quote };
		blocks.push({ type: 'line', line });
		current = line;
		return line;
	};
	const textKind = (): LineKind => (codeDepth > 0 ? { type: 'code' } : { type: 'text', heading: 0 });

	const body = /<en-note[^>]*>([\s\S]*)<\/en-note>/i.exec(enml)?.[1] ?? enml;
	for (const [whole, closing, rawTag, attributes = '', selfClosing, text] of body.matchAll(TOKEN)) {
		if (whole.startsWith('<!--')) continue;
		const tag = rawTag?.toLowerCase();

		if (!tag) {
			if (text === undefined || skipDepth > 0) continue;
			const words = decode(text);
			if (table) {
				if (table.cell && words.trim()) table.cell.push({ text: words.replace(/\s+/g, ' '), marks: activeMarks(), href: activeHref() });
				continue;
			}
			if (codeDepth > 0) {
				// Code keeps its own line breaks and spacing exactly.
				const parts = words.split('\n');
				parts.forEach((part, index) => {
					if (index > 0 || !current) newLine({ type: 'code' });
					current!.runs.push({ text: part, marks: [], href: null });
				});
				continue;
			}
			// Line breaks in the markup are only there to make it readable.
			const flat = words.replace(/[\t\r\n]+/g, ' ');
			if (!current) {
				if (!flat.trim()) continue;
				newLine(textKind());
			}
			current!.runs.push({ text: flat, marks: activeMarks(), href: activeHref() });
			continue;
		}

		if (['en-crypt', 'style', 'script', 'head', 'title'].includes(tag)) {
			if (!closing && !selfClosing) skipDepth += 1;
			else if (closing) skipDepth = Math.max(0, skipDepth - 1);
			continue;
		}
		if (skipDepth > 0) continue;

		if (table) {
			if (tag === 'table' && closing) {
				blocks.push({ type: 'table', rows: table.rows.filter((row) => row.length > 0) });
				table = null;
				current = null;
			} else if (tag === 'tr') {
				table.row = closing ? null : [];
				if (!closing) table.rows.push(table.row!);
			} else if (tag === 'td' || tag === 'th') {
				if (closing) table.cell = null;
				else if (table.row) { table.cell = []; table.row.push(table.cell); }
			} else if (/^(div|p|br|li)$/.test(tag) && table.cell && table.cell.length > 0) {
				// Lines inside a cell: a table cell holds one line, so a space keeps the words apart.
				table.cell.push({ text: ' ', marks: [], href: null });
			} else {
				inlineTag(tag, closing, attributes, selfClosing);
			}
			continue;
		}

		switch (tag) {
			case 'table':
				if (!closing) { table = { rows: [], row: null, cell: null }; current = null; }
				break;
			case 'pre':
				current = null;
				codeDepth += closing ? -1 : 1;
				if (!closing) newLine({ type: 'code' });
				break;
			case 'blockquote':
				current = null;
				quote = Math.max(0, quote + (closing ? -1 : 1));
				break;
			case 'hr':
				current = null;
				newLine({ type: 'rule' });
				current = null;
				break;
			case 'ul':
			case 'ol':
				current = null;
				if (closing) lists.pop();
				else lists.push({ ordered: tag === 'ol', todo: styleValue(styleOf(attributes), '--en-todo') === 'true', count: 0 });
				break;
			case 'li': {
				current = null;
				if (closing) break;
				const list = lists[lists.length - 1] ?? { ordered: false, todo: false, count: 0 };
				list.count += 1;
				const checked = styleValue(styleOf(attributes), '--en-checked') === 'true';
				newLine({ type: 'item', depth: Math.max(0, lists.length - 1), ordered: list.ordered, number: list.count, task: list.todo ? checked : null });
				break;
			}
			case 'en-todo': {
				const checked = attr(attributes, 'checked') === 'true';
				const line = current && (current as Line).runs.every((run) => !run.text.trim()) ? current as Line : newLine(textKind());
				if (line.kind.type === 'text' || line.kind.type === 'item') {
					line.runs = [];
					const depth = line.kind.type === 'item' ? line.kind.depth : 0;
					line.kind = { type: 'item', depth, ordered: false, number: 1, task: checked };
				}
				break;
			}
			case 'br':
				if (codeDepth > 0) { newLine({ type: 'code' }); break; }
				// <div><br/></div> is one empty line, not two.
				if (current && (current as Line).runs.length === 0) { current = null; break; }
				if (current) newLine(textKind());
				else newLine(textKind());
				break;
			case 'en-media':
			case 'img': {
				// Files come along beside the note (evernote.ts). A picture from the web stays a link.
				const src = tag === 'img' ? attr(attributes, 'src') : null;
				if (src && /^https?:/i.test(src)) {
					if (!current) newLine(textKind());
					current!.runs.push({ text: attr(attributes, 'alt') || src, marks: [], href: src });
				}
				break;
			}
			default: {
				const block = /^(p|div|h([1-6])|section|article|header|footer|center|address|dt|dd)$/.exec(tag);
				if (!block) { inlineTag(tag, closing, attributes, selfClosing); break; }
				if (closing) {
					// Leaving the code block itself, rather than one of the lines inside it.
					if (tag === 'div' && divs.pop() === 'code') codeDepth -= 1;
					current = null;
					break;
				}
				if (tag === 'div') {
					const isCode = styleValue(styleOf(attributes), '--en-codeblock') === 'true';
					divs.push(isCode ? 'code' : 'plain');
					if (isCode) {
						codeDepth += 1;
						current = null;
						break;
					}
				}
				if (codeDepth > 0) { newLine({ type: 'code' }); break; }
				// A <div> straight inside an <li> is the item's own text, not a second line.
				const reuse = current !== null && (current as Line).runs.every((run) => !run.text.trim());
				const line = reuse ? current as Line : newLine(textKind());
				if (block[2] && line.kind.type === 'text') line.kind = { type: 'text', heading: Number(block[2]) };
				break;
			}
		}
	}

	function activeMarks(): Mark[] {
		const set = new Set(open.flatMap((entry) => entry.marks));
		return MARK_ORDER.filter((mark) => set.has(mark));
	}
	function activeHref(): string | null {
		for (let index = open.length - 1; index >= 0; index -= 1) if (open[index].href) return open[index].href;
		return null;
	}
	function inlineTag(tag: string, closing: string | undefined, attributes: string, selfClosing: string | undefined): void {
		if (selfClosing) return;
		if (closing) {
			const at = open.map((entry) => entry.tag).lastIndexOf(tag);
			if (at >= 0) open.splice(at, 1);
			return;
		}
		const href = tag === 'a' ? attr(attributes, 'href') : null;
		open.push({ tag, marks: [...marksFromStyle(styleOf(attributes)), ...(TAG_MARKS[tag] ? [TAG_MARKS[tag]] : [])], href: href && !/^javascript:/i.test(href) ? href : null });
	}

	// Lines out, with fences round each run of code and a blank line wherever a list or table ends
	// and ordinary text resumes, so the text isn't swallowed into the last item.
	const out: string[] = [];
	let previous: 'text' | 'item' | 'code' | 'table' | 'rule' | null = null;
	for (const block of blocks) {
		if (block.type === 'table') {
			if (block.rows.length === 0) continue;
			if (previous === 'code') out.push('```');
			if (out.length > 0 && out[out.length - 1] !== '') out.push('');
			out.push(...tableToMarkdown(block.rows), '');
			previous = 'table';
			continue;
		}
		const kind = block.line.kind.type;
		if (kind === 'code' && previous !== 'code') out.push('```');
		if (kind !== 'code' && previous === 'code') out.push('```');
		if (kind === 'text' && previous === 'item' && out[out.length - 1] !== '') out.push('');
		out.push(lineToMarkdown(block.line));
		previous = kind;
	}
	if (previous === 'code') out.push('```');
	// No empty lines hanging off either end.
	while (out.length > 0 && !out[0].trim()) out.shift();
	while (out.length > 0 && !out[out.length - 1].trim()) out.pop();
	return out.join('\n');
}
