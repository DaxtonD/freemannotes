import type { JSONContent } from '@tiptap/core';
import type Token from 'markdown-it/lib/token.mjs';
import { v4 as uuidv4 } from 'uuid';
import { createMarkdownParser, type WikiLinkMeta } from './markdownParser';

// ─────────────────────────────────────────────────────────────────────────────
// Markdown → a note.
//
// Goes straight from the parser's tokens to the editor's JSON, with no HTML in between, so it
// needs no browser and can be tested for real.
//
// The one opinion in here is about lines. In this app a paragraph IS a line: paragraphs have no
// gap between them, and an empty one is how you leave a blank line. Markdown works the other way
// round (a blank line separates paragraphs, and a single line break means nothing). Taking the
// Markdown rule literally ran every shopping list written as plain lines into one long sentence,
// and taking paragraphs literally glued them together with no gap. So a line stays a line, and
// the blank line between two paragraphs becomes the blank line you'd have typed.
// toMarkdown.ts does exactly the reverse.
// ─────────────────────────────────────────────────────────────────────────────

export type NoteLinkTarget = { id: string; label?: string; noteType?: string | null };

export type MarkdownFileRef = {
	/** The address as written in the file: a path, a name, or a web address. */
	target: string;
	/** The description or link text next to it. */
	text: string;
	/** True for ![ ]( ) and ![[ ]]: a picture sitting in the text, rather than a link to a file. */
	embedded: boolean;
};

export type FromMarkdownOptions = {
	/** Find the note a [[link]] or a relative link points to. Null when there isn't one. */
	resolveNoteLink?: (target: string) => NoteLinkTarget | null;
	/**
	 * Told about every picture and every link to a file. Return true to say "I've got this one" and
	 * an embedded picture leaves the text, since photos live beside a note here rather than in it.
	 * Return false and its description stays behind, so nothing disappears without a trace.
	 */
	onFile?: (file: MarkdownFileRef) => boolean;
};

const parser = createMarkdownParser({ wikiLinks: true, linkBareDomains: false });

const WEB_ADDRESS = /^[a-z][a-z0-9+.-]*:|^\/\//i;
const TASK_MARKER = /^\[([ xX])\](?:\s+|$)/;

type Mark = { type: string; attrs?: Record<string, unknown> };
type Line = JSONContent[];

const MARK_FOR_TOKEN: Record<string, string> = { strong: 'bold', em: 'italic', s: 'strike', u: 'underline', mark: 'highlight' };

export function createNoteLinkNode(target: NoteLinkTarget, label: string): JSONContent {
	return {
		type: 'reference',
		attrs: {
			type: 'note',
			id: target.id,
			label,
			// Deep links and the "mentioned in" list both find a chip by this, so it has to exist from
			// the start. The editor would hand out a new one on every load otherwise.
			nodeId: uuidv4(),
			editRole: 'EDITOR',
			noteType: target.noteType ?? 'text',
			avatarUrl: null,
		},
	};
}

function decodeAddress(address: string): string {
	try { return decodeURIComponent(address); } catch { return address; }
}

/** Where each `_open` token's matching `_close` is. */
function findEnd(tokens: readonly Token[], start: number): number {
	let depth = 0;
	for (let i = start; i < tokens.length; i += 1) {
		depth += tokens[i].nesting;
		if (depth === 0) return i;
	}
	return tokens.length - 1;
}

/** Inline tokens → lines of text nodes. A line break of any kind starts a new line. */
function inlineLines(tokens: readonly Token[], options: FromMarkdownOptions): Line[] {
	const lines: Line[] = [[]];
	const marks: Mark[] = [];
	const push = (node: JSONContent): void => { lines[lines.length - 1].push(node); };
	const pushText = (text: string, extra: Mark[] = []): void => {
		if (!text) return;
		const all = [...marks, ...extra];
		push(all.length > 0 ? { type: 'text', text, marks: all.map((mark) => ({ ...mark })) } : { type: 'text', text });
	};

	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		switch (token.type) {
			case 'text':
			case 'text_special':
			case 'html_inline':
				pushText(token.content);
				break;
			case 'code_inline':
				// Code can't carry other formatting in this editor.
				push({ type: 'text', text: token.content, marks: [{ type: 'code' }] });
				break;
			case 'softbreak':
			case 'hardbreak':
				lines.push([]);
				break;
			case 'image': {
				const target = decodeAddress(token.attrGet('src') ?? '');
				const text = token.content.trim();
				if (options.onFile?.({ target, text, embedded: true })) break;
				// A picture that lives on the web: keep the way to it.
				pushText(text || target, WEB_ADDRESS.test(target) ? [{ type: 'link', attrs: { href: target } }] : []);
				break;
			}
			case 'wiki_link': {
				const meta = token.meta as WikiLinkMeta;
				const shown = meta.text ?? [meta.target, meta.heading].filter(Boolean).join(' > ');
				// "[[#Heading]]" points inside the note it's written in.
				const note = meta.target ? options.resolveNoteLink?.(meta.target) : null;
				if (note) push(createNoteLinkNode(note, shown));
				else if (!meta.embed || !options.onFile?.({ target: meta.target, text: meta.text ?? '', embedded: true })) pushText(shown);
				break;
			}
			case 'link_open': {
				const end = findEnd(tokens, i);
				const href = token.attrGet('href') ?? '';
				const inner = tokens.slice(i + 1, end);
				const text = inner.map((part) => part.content).join('');
				if (!WEB_ADDRESS.test(href)) {
					const target = decodeAddress(href);
					const note = href ? options.resolveNoteLink?.(target) : null;
					if (note) {
						push(createNoteLinkNode(note, text || note.label || target));
						i = end;
						break;
					}
					// A relative address means nothing once the note has left its folder. Keep the words.
					if (href && !href.startsWith('#')) options.onFile?.({ target, text, embedded: false });
					marks.push({ type: '' });
					break;
				}
				marks.push({ type: 'link', attrs: { href } });
				break;
			}
			case 'link_close':
				marks.pop();
				break;
			default: {
				const [, name, edge] = /^(.*)_(open|close)$/.exec(token.type) ?? [];
				const type = name ? MARK_FOR_TOKEN[name] : undefined;
				if (!type) {
					pushText(token.content);
				} else if (edge === 'close') {
					marks.pop();
				} else if (type === 'highlight') {
					marks.push({ type, attrs: { color: token.attrGet('data-color') } });
				} else {
					marks.push({ type });
				}
			}
		}
	}
	return lines.map((line) => tidyLine(line));
}

/** Drop placeholder and repeated marks, join neighbours that match, trim the ends. */
function tidyLine(line: Line): Line {
	const out: Line = [];
	for (const node of line) {
		if (node.type !== 'text') { out.push(node); continue; }
		const seen = new Set<string>();
		const marks = (node.marks ?? []).filter((mark) => {
			if (!mark.type || seen.has(mark.type)) return false;
			seen.add(mark.type);
			return true;
		});
		const next: JSONContent = marks.length > 0 ? { type: 'text', text: node.text, marks } : { type: 'text', text: node.text };
		const last = out[out.length - 1];
		if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(next.marks ?? [])) {
			last.text = `${last.text}${next.text}`;
		} else {
			out.push(next);
		}
	}
	const last = out[out.length - 1];
	if (last?.type === 'text') last.text = String(last.text).replace(/[ \t]+$/, '');
	return out.filter((node) => node.type !== 'text' || node.text);
}

function paragraph(line: Line): JSONContent {
	return line.length > 0 ? { type: 'paragraph', content: line } : { type: 'paragraph' };
}

/** Several lines that have to stay inside one block: a list item, a table cell, a heading. */
function joinLines(lines: Line[]): Line {
	return lines.flatMap((line, index) => (index === 0 ? line : [{ type: 'hardBreak' }, ...line]));
}

type BlockPlace = 'page' | 'item';

function blocksFrom(tokens: readonly Token[], options: FromMarkdownOptions, place: BlockPlace): JSONContent[] {
	const blocks: JSONContent[] = [];
	let afterParagraph = false;

	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		const end = token.nesting === 1 ? findEnd(tokens, i) : i;
		const inside = tokens.slice(i + 1, end);
		const wasParagraph: boolean = afterParagraph;
		afterParagraph = false;

		switch (token.type) {
			case 'paragraph_open': {
				const lines = inlineLines(inside[0]?.children ?? [], options);
				// A paragraph that was nothing but a photo leaves nothing behind.
				if (lines.every((line) => line.length === 0) && inside[0]?.content.trim() && !/^(\s|<br\s*\/?>)*$/i.test(inside[0].content)) {
					afterParagraph = wasParagraph;
					break;
				}
				if (place === 'item') {
					blocks.push(paragraph(joinLines(lines)));
				} else {
					if (wasParagraph) blocks.push({ type: 'paragraph' });
					blocks.push(...lines.map(paragraph));
				}
				afterParagraph = true;
				break;
			}
			case 'heading_open': {
				const content = joinLines(inlineLines(inside[0]?.children ?? [], options));
				const heading: JSONContent = { type: 'heading', attrs: { level: Number(token.tag.slice(1)) || 1 } };
				if (content.length > 0) heading.content = content;
				blocks.push(heading);
				break;
			}
			case 'bullet_list_open':
			case 'ordered_list_open':
				blocks.push(...listsFrom(token, inside, options));
				break;
			case 'blockquote_open': {
				const content = blocksFrom(inside, options, 'page');
				blocks.push({ type: 'blockquote', content: content.length > 0 ? content : [{ type: 'paragraph' }] });
				break;
			}
			case 'fence':
			case 'code_block': {
				const text = token.content.replace(/\n$/, '');
				const language = token.info.trim().split(/\s+/)[0] || null;
				const block: JSONContent = { type: 'codeBlock', attrs: { language } };
				if (text) block.content = [{ type: 'text', text }];
				blocks.push(block);
				break;
			}
			case 'hr':
				blocks.push({ type: 'horizontalRule' });
				break;
			case 'table_open':
				blocks.push(tableFrom(inside, options));
				break;
			default:
				break;
		}
		i = end;
	}
	return blocks;
}

/** One Markdown list can mix "- [ ] task" and "- plain". Here those are two kinds of list, so split it. */
function listsFrom(list: Token, tokens: readonly Token[], options: FromMarkdownOptions): JSONContent[] {
	const ordered = list.type === 'ordered_list_open';
	const lists: JSONContent[] = [];
	let position = Number(list.attrGet('start') ?? 1);

	for (let i = 0; i < tokens.length; i += 1) {
		if (tokens[i].type !== 'list_item_open') continue;
		const end = findEnd(tokens, i);
		const inside = tokens.slice(i + 1, end);
		i = end;

		const checked = takeTaskMarker(inside);
		const content = blocksFrom(inside, options, 'item');
		// A list item has to start with a line of text, even when it's only there to hold a quote.
		if (content[0]?.type !== 'paragraph') content.unshift({ type: 'paragraph' });

		const type = checked !== null ? 'taskList' : ordered ? 'orderedList' : 'bulletList';
		let target = lists[lists.length - 1];
		if (target?.type !== type) {
			target = type === 'orderedList' ? { type, attrs: { start: position }, content: [] } : { type, content: [] };
			lists.push(target);
		}
		target.content!.push(checked !== null
			? { type: 'taskItem', attrs: { checked }, content }
			: { type: 'listItem', content });
		position += 1;
	}
	return lists;
}

/** Reads "[x] " off the front of a list item. Null when it isn't a task. */
function takeTaskMarker(item: readonly Token[]): boolean | null {
	if (item[0]?.type !== 'paragraph_open' || item[1]?.type !== 'inline') return null;
	const inline = item[1];
	const marker = TASK_MARKER.exec(inline.content);
	const first = inline.children?.[0];
	if (!marker || first?.type !== 'text' || !TASK_MARKER.test(`${first.content} `)) return null;
	// Measured on the raw text: a space somebody wrote out as &#32; is part of the item.
	first.content = first.content.slice(marker[0].length);
	inline.content = inline.content.slice(marker[0].length);
	return marker[1] !== ' ';
}

function tableFrom(tokens: readonly Token[], options: FromMarkdownOptions): JSONContent {
	const rows: JSONContent[] = [];
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i];
		if (token.type === 'tr_open') rows.push({ type: 'tableRow', content: [] });
		if (token.type !== 'th_open' && token.type !== 'td_open') continue;
		const lines = inlineLines(tokens[i + 1]?.children ?? [], options);
		rows[rows.length - 1].content!.push({
			type: token.type === 'th_open' ? 'tableHeader' : 'tableCell',
			content: lines.map(paragraph),
		});
	}
	return { type: 'table', content: rows };
}

/** Turn a Markdown file's text into the JSON for a text note. */
export function markdownToNoteJson(markdown: string, options: FromMarkdownOptions = {}): JSONContent {
	const tokens = parser.parse(String(markdown ?? '').replace(/\r\n?/g, '\n'), {});
	const content = blocksFrom(tokens, options, 'page');
	return { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] };
}

/** The same for a single line, for a checklist item: formatting and links, but no blocks. */
export function markdownLineToJson(markdown: string, options: FromMarkdownOptions = {}): JSONContent {
	const tokens = parser.parseInline(String(markdown ?? '').replace(/\r\n?/g, '\n'), {});
	return { type: 'doc', content: [paragraph(joinLines(inlineLines(tokens[0]?.children ?? [], options)))] };
}

const PLAIN_WEB_ADDRESS = /https?:\/\/[^\s<>"]+/g;

/**
 * Text that was never Markdown (Google Keep, a .txt file). Every character stays as typed, so
 * "5 * 3 * 2" and "#1 priority" survive, and only full web addresses become links.
 */
export function plainTextToNoteJson(text: string): JSONContent {
	const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
	return { type: 'doc', content: lines.map((line) => paragraph(linkAddresses(line))) };
}

export function linkAddresses(line: string): JSONContent[] {
	const nodes: JSONContent[] = [];
	let from = 0;
	for (const match of line.matchAll(PLAIN_WEB_ADDRESS)) {
		// "See https://example.com." ends with a full stop, the address doesn't.
		let address = match[0].replace(/[.,;:!?'*_]+$/, '');
		if (address.endsWith(')') && !address.includes('(')) address = address.slice(0, -1);
		const start = match.index ?? 0;
		if (start > from) nodes.push({ type: 'text', text: line.slice(from, start) });
		nodes.push({ type: 'text', text: address, marks: [{ type: 'link', attrs: { href: address } }] });
		from = start + address.length;
	}
	if (from < line.length) nodes.push({ type: 'text', text: line.slice(from) });
	return nodes;
}
