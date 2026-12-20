import type { JSONContent } from '@tiptap/core';
import { linkAddresses } from '../../markdown/fromMarkdown';
import { createMarkdownParser } from '../../markdown/markdownParser';

// Keep learned bold text and headings a few years ago, and exports them as HTML next to the plain
// text. It's machine-made HTML with a handful of tags, so this reads it directly rather than through
// the browser's parser, and can be tested without one.
//
// It's only ever trusted when its words match the plain text exactly. The plain text is what Keep
// itself calls the note; if the two disagree, formatting isn't worth a missing word.

// Keep spells out every curly quote and dash ("&rsquo;"), and the Markdown library knows all of them.
const { unescapeAll } = createMarkdownParser().utils;
const TOKEN = /<(\/?)([a-z][a-z0-9]*)((?:\s+[^<>]*?)?)\s*\/?>|([^<]+)|</gi;

const decode = (text: string): string => text.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, (code) => unescapeAll(code));

function marksFromStyle(attributes: string): string[] {
	const style = /style="([^"]*)"/i.exec(attributes)?.[1].toLowerCase() ?? '';
	const value = (name: string): string => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(style)?.[1].trim() ?? '';
	const weight = value('font-weight');
	const decoration = value('text-decoration');
	return [
		...(weight === 'bold' || Number(weight) >= 600 ? ['bold'] : []),
		...(value('font-style') === 'italic' ? ['italic'] : []),
		...(decoration.includes('underline') ? ['underline'] : []),
		...(decoration.includes('line-through') ? ['strike'] : []),
	];
}

const TAG_MARKS: Record<string, string> = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', u: 'underline', s: 'strike', strike: 'strike', del: 'strike' };
const MARK_ORDER = ['bold', 'italic', 'underline', 'strike'];

type Line = { heading: number; runs: Array<{ text: string; marks: string[] }> };

function readLines(html: string): Line[] {
	const lines: Line[] = [];
	const open: Array<{ tag: string; marks: string[] }> = [];
	let current: Line | null = null;
	let inBlock = false;
	for (const [, closing, rawTag, attributes, text] of html.matchAll(TOKEN)) {
		const tag = rawTag?.toLowerCase();
		if (!tag) {
			if (text === undefined) continue;
			if (!current) {
				// Line breaks between the tags are only there to make the HTML readable.
				if (!text.trim()) continue;
				current = { heading: 0, runs: [] };
				lines.push(current);
			}
			const active = new Set(open.flatMap((entry) => entry.marks));
			current.runs.push({ text: decode(text), marks: MARK_ORDER.filter((mark) => active.has(mark)) });
			continue;
		}
		const block = /^(p|div|li|h([1-6]))$/.exec(tag);
		if (tag === 'br') {
			// Between paragraphs every <br> is an empty line. <p><br></p> is also one, not two.
			if (inBlock && current?.runs.length === 0) { current = null; continue; }
			current = { heading: 0, runs: [] };
			lines.push(current);
			if (!inBlock) current = null;
		} else if (block) {
			current = null;
			inBlock = !closing;
			if (!closing) {
				current = { heading: Number(block[2] ?? 0), runs: [] };
				lines.push(current);
			}
		} else if (closing) {
			const at = open.map((entry) => entry.tag).lastIndexOf(tag);
			if (at >= 0) open.splice(at, 1);
		} else {
			open.push({ tag, marks: [...marksFromStyle(attributes ?? ''), ...(TAG_MARKS[tag] ? [TAG_MARKS[tag]] : [])] });
		}
	}
	return lines;
}

const comparable = (text: string): string => text.replace(/[\s\u00a0\u200b]+/g, ' ').trim();

function toBlock(line: Line): JSONContent {
	const runs: Line['runs'] = [];
	for (const run of line.runs) {
		// A heading is bold already. Keep says so twice.
		const marks = line.heading > 0 ? run.marks.filter((mark) => mark !== 'bold') : run.marks;
		const last = runs[runs.length - 1];
		if (last && last.marks.join() === marks.join()) last.text += run.text;
		else runs.push({ text: run.text, marks });
	}
	const content = runs.filter((run) => run.text).flatMap((run) => linkAddresses(run.text).map((node) => {
		const marks = [...run.marks.map((type) => ({ type })), ...(node.marks ?? [])];
		return marks.length > 0 ? { ...node, marks } : node;
	}));
	const type = line.heading > 0 ? { type: 'heading', attrs: { level: line.heading } } : { type: 'paragraph' };
	return content.length > 0 ? { ...type, content } : type;
}

/** The note's formatting, or null when there isn't any or it doesn't match the plain text. */
export function keepHtmlToJson(html: string | undefined, plainText: string): JSONContent | null {
	if (!html) return null;
	const lines = readLines(html);
	if (!lines.some((line) => line.heading > 0 || line.runs.some((run) => run.marks.length > 0 && run.text.trim()))) return null;
	const words = lines.map((line) => line.runs.map((run) => run.text).join('')).join('\n');
	if (comparable(words) !== comparable(plainText)) return null;
	while (lines.length > 1 && lines[lines.length - 1].runs.every((run) => !run.text.trim())) lines.pop();
	return { type: 'doc', content: lines.map(toBlock) };
}
