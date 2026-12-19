'use strict';

// Turns the short markup the demo content is written in into what the app stores.
//
// Text notes, one block per line:
//   ## Heading          ##+ Collapsible heading
//   - bullet            1. numbered          [ ] task   [x] done task
//   > quote             ---  rule            | a | b |  table, first row is the header
// Checklists, one row per line: "[x] " marks it done, two spaces of indent make it a child row.
// Inline, in both: **bold**  *italic*  ~~struck~~  ==yellow:highlight==  @person  [[note key]]

const crypto = require('node:crypto');

const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|~~(.+?)~~|==([a-z]+):(.+?)==|@([a-z]+)\b|\[\[([a-z0-9.-]+)\]\]/g;

function text(value, marks) {
	return marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
}

/** `refs` answers person(key) and note(key) with the attributes of a mention or note link. */
function inline(source, refs) {
	const nodes = [];
	let last = 0;
	for (const match of source.matchAll(INLINE)) {
		if (match.index > last) nodes.push(text(source.slice(last, match.index)));
		last = match.index + match[0].length;
		const [, bold, italic, struck, color, highlighted, person, note] = match;
		if (bold) nodes.push(text(bold, [{ type: 'bold' }]));
		else if (italic) nodes.push(text(italic, [{ type: 'italic' }]));
		else if (struck) nodes.push(text(struck, [{ type: 'strike' }]));
		else if (highlighted) nodes.push(text(highlighted, [{ type: 'highlight', attrs: { color: `var(--hl-${color})` } }]));
		else {
			const attrs = person ? refs.person(person) : refs.note(note);
			nodes.push({ type: 'reference', attrs: { nodeId: crypto.randomUUID(), editRole: 'EDITOR', ...attrs } });
		}
	}
	if (last < source.length) nodes.push(text(source.slice(last)));
	return nodes;
}

function paragraph(source, refs) {
	const content = inline(source, refs);
	return content.length > 0 ? { type: 'paragraph', content } : { type: 'paragraph' };
}

/** Drops the indent the content files use to line up with their code, and the outer blank lines. */
function unindent(source) {
	const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
	while (lines.length && !lines[0].trim()) lines.shift();
	while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
	const indents = lines.filter((line) => line.trim()).map((line) => /^\t*/.exec(line)[0].length);
	const shared = indents.length ? Math.min(...indents) : 0;
	return lines.map((line) => line.slice(shared).trimEnd());
}

const LIST_KINDS = [
	{ type: 'taskList', pattern: /^\[( |x)\] (.*)$/ },
	{ type: 'bulletList', pattern: /^- (.*)$/ },
	{ type: 'orderedList', pattern: /^\d+\. (.*)$/ },
];

function listItem(type, match, refs) {
	if (type === 'taskList') {
		return { type: 'taskItem', attrs: { checked: match[1] === 'x' }, content: [paragraph(match[2], refs)] };
	}
	return { type: 'listItem', content: [paragraph(match[1], refs)] };
}

function richDoc(source, refs) {
	const blocks = [];
	const previous = () => blocks[blocks.length - 1];
	for (const line of unindent(source)) {
		if (!line.trim()) {
			// A blank line only ends the list or table above it; the app spaces blocks itself.
			blocks.push(null);
			continue;
		}
		const heading = /^(#{1,3})(\+?) (.*)$/.exec(line);
		if (heading) {
			const collapsible = heading[2] === '+';
			blocks.push({
				type: 'heading',
				attrs: { level: heading[1].length, collapsible, collapseId: collapsible ? crypto.randomUUID() : null },
				content: inline(heading[3], refs),
			});
			continue;
		}
		if (line === '---') {
			blocks.push({ type: 'horizontalRule' });
			continue;
		}
		if (line.startsWith('> ')) {
			blocks.push({ type: 'blockquote', content: [paragraph(line.slice(2), refs)] });
			continue;
		}
		if (line.startsWith('|')) {
			const first = previous()?.type !== 'table';
			if (first) blocks.push({ type: 'table', content: [] });
			const cells = line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').map((cell) => cell.trim());
			previous().content.push({
				type: 'tableRow',
				content: cells.map((cell) => ({ type: first ? 'tableHeader' : 'tableCell', content: [paragraph(cell, refs)] })),
			});
			continue;
		}
		const kind = LIST_KINDS.find((candidate) => candidate.pattern.test(line));
		if (kind) {
			if (previous()?.type !== kind.type) blocks.push({ type: kind.type, content: [] });
			previous().content.push(listItem(kind.type, kind.pattern.exec(line), refs));
			continue;
		}
		blocks.push(paragraph(line, refs));
	}
	return { type: 'doc', content: blocks.filter(Boolean) };
}

/**
 * Checklist rows in the shape initChecklistNoteDoc takes. "20 - boxes" becomes a row with a count
 * of 20, which is how the app stores a quantity.
 */
function checklistRows(source, refs, plainText, completedAt) {
	let parentId = null;
	return unindent(source).filter((line) => line.trim()).map((line, index) => {
		const [, indent, done, count, label] = /^( {2})?(\[x\] )?(?:(\d+) - )?(.*)$/.exec(line);
		const id = crypto.randomUUID();
		const richContent = { type: 'doc', content: [paragraph(label, refs)] };
		const row = {
			id,
			text: plainText(richContent),
			richContent,
			completed: Boolean(done),
			completedAt: done ? completedAt - index * 60_000 : null,
			countValue: count ? Number(count) : null,
			parentId: indent ? parentId : null,
		};
		if (!indent) parentId = id;
		return row;
	});
}

module.exports = { richDoc, checklistRows };
