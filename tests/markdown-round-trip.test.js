'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// One Markdown converter each way, and they have to agree.
//
// The app used to have four that didn't. An underlined word exported as __word__, which is bold
// in every Markdown program there is, including our own paste. So the important test here isn't
// any single example, it's the loop: make up a note, write it as Markdown, read it back, and it
// must be the same note. The random part is seeded, so a failure prints a note you can rerun.
// ─────────────────────────────────────────────────────────────────────────────

require('ts-node/register/transpile-only');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { markdownToNoteJson, markdownLineToJson, plainTextToNoteJson } = require('../src/core/markdown/fromMarkdown.ts');
const { noteJsonToMarkdown, inlineToMarkdown } = require('../src/core/markdown/toMarkdown.ts');
const { createMarkdownParser } = require('../src/core/markdown/markdownParser.ts');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const text = (value, ...marks) => (marks.length > 0
	? { type: 'text', text: value, marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)) }
	: { type: 'text', text: value });
const p = (...content) => (content.length > 0
	? { type: 'paragraph', content: content.map((node) => (typeof node === 'string' ? text(node) : node)) }
	: { type: 'paragraph' });
const doc = (...content) => ({ type: 'doc', content });
const li = (...content) => ({ type: 'listItem', content });
const todo = (checked, ...content) => ({ type: 'taskItem', attrs: { checked }, content });

/** Every character with its formatting. Spaces don't carry any: you can't see a bold space. */
function letters(content) {
	const out = [];
	for (const node of content ?? []) {
		if (node.type === 'text') {
			const marks = (node.marks ?? []).map((mark) => `${mark.type}${mark.attrs?.href ? '>' : ''}${mark.attrs?.color ?? ''}`).sort().join('+');
			for (const char of node.text) out.push(/\s/.test(char) ? char : `${char}{${marks}}`);
		} else {
			out.push(node.type === 'reference' ? `<${node.attrs.type}:${node.attrs.label}>` : `<${node.type}>`);
		}
	}
	while (/^\s$/.test(out[out.length - 1] ?? '')) out.pop();
	return out.join('');
}

function shape(node) {
	if (node.type === 'paragraph') return `paragraph(${letters(node.content)})`;
	// Markdown has no way to start a heading with a space, and nobody will miss it.
	if (node.type === 'heading') return `heading${node.attrs.level}(${letters(node.content).trimStart()})`;
	if (node.type === 'codeBlock') return `code[${node.attrs?.language ?? ''}](${JSON.stringify((node.content ?? []).map((n) => n.text).join(''))})`;
	const attrs = node.type === 'taskItem' ? (node.attrs.checked ? '[x]' : '[ ]') : node.type === 'orderedList' ? `@${node.attrs?.start ?? 1}` : '';
	return `${node.type}${attrs}(${(node.content ?? []).map(shape).join(' ')})`;
}

function assertSurvives(note) {
	const markdown = noteJsonToMarkdown(note);
	const back = shape(markdownToNoteJson(markdown));
	// Compared by hand: assert.equal would print both notes twice, and these get long.
	if (back !== shape(note)) assert.fail(`Markdown was:\n${markdown}\n\nwanted ${shape(note)}\n\n   got ${back}`);
}

describe('what other apps write, read the way they mean it', () => {
	it('reads __text__ as bold', () => {
		assert.equal(shape(markdownToNoteJson('__bold__ and **bold**')), shape(doc(p(text('bold', 'bold'), ' and ', text('bold', 'bold')))));
	});

	it('keeps single line breaks, and blank lines between paragraphs', () => {
		assert.equal(shape(markdownToNoteJson('Milk\nEggs\nBread\n\nAsk about cheese')), shape(doc(p('Milk'), p('Eggs'), p('Bread'), p(), p('Ask about cheese'))));
	});

	it('keeps nested lists nested', () => {
		assert.equal(shape(markdownToNoteJson('- one\n  - nested\n    - deeper\n- two')), shape(doc({
			type: 'bulletList',
			content: [
				li(p('one'), { type: 'bulletList', content: [li(p('nested'), { type: 'bulletList', content: [li(p('deeper'))] })] }),
				li(p('two')),
			],
		})));
	});

	it('keeps what is under a numbered item inside it, and keeps counting', () => {
		const note = markdownToNoteJson('1. first\n\n    details\n\n2. second');
		assert.equal(note.content.length, 1);
		assert.equal(shape(note), 'doc(orderedList@1(listItem(paragraph(f{}i{}r{}s{}t{}) paragraph(d{}e{}t{}a{}i{}l{}s{})) listItem(paragraph(s{}e{}c{}o{}n{}d{}))))');
	});

	it('splits a list that mixes tasks and plain bullets', () => {
		const note = markdownToNoteJson('- [ ] task\n- [x] done\n- plain\n- [ ] ');
		assert.deepEqual(note.content.map((list) => [list.type, list.content.length]), [['taskList', 2], ['bulletList', 1], ['taskList', 1]]);
		assert.deepEqual(note.content[0].content.map((item) => item.attrs.checked), [false, true]);
	});

	it('turns [[links]] into real links between notes, with whatever words they show', () => {
		const ids = { 'garden plan': 'note-1', 'trip/packing.md': 'note-2' };
		const options = { resolveNoteLink: (target) => (ids[target.toLowerCase()] ? { id: ids[target.toLowerCase()] } : null) };
		const note = markdownToNoteJson('[[Garden plan]], [[Garden plan|the garden]], [[Garden plan#Soil]], [[Nowhere|lost]], [Packing](Trip/Packing.md)', options);
		const chips = note.content[0].content.filter((node) => node.type === 'reference');
		assert.deepEqual(chips.map((chip) => [chip.attrs.id, chip.attrs.label]), [
			['note-1', 'Garden plan'], ['note-1', 'the garden'], ['note-1', 'Garden plan > Soil'], ['note-2', 'Packing'],
		]);
		assert.ok(chips.every((chip) => chip.attrs.nodeId), 'every chip needs an id of its own for deep links');
		assert.match(letters(note.content[0].content), /l\{\}o\{\}s\{\}t\{\}/);
	});

	it('hands over photos and files instead of leaving "!photo.png" in the text', () => {
		const files = [];
		const note = markdownToNoteJson('Before\n\n![[photo.png]]\n\nAfter ![a cat](pics/my%20cat.jpg) and [manual](files/manual.pdf)', {
			onFile: (file) => { files.push(file); return true; },
		});
		assert.deepEqual(files, [
			{ target: 'photo.png', text: '', embedded: true },
			{ target: 'pics/my cat.jpg', text: 'a cat', embedded: true },
			{ target: 'files/manual.pdf', text: 'manual', embedded: false },
		]);
		assert.equal(shape(note), shape(doc(p('Before'), p(), p('After  and manual'))));
	});

	it("leaves a photo's description behind when nobody takes the photo", () => {
		assert.equal(shape(markdownToNoteJson('![a cat](gone.jpg)')), shape(doc(p('a cat'))));
	});

	it('does not turn file names into web links', () => {
		assert.equal(shape(markdownToNoteJson('see readme.md and build.sh')), shape(doc(p('see readme.md and build.sh'))));
	});

	it('never lets a script address or a raw tag through', () => {
		const note = JSON.stringify(markdownToNoteJson('[x](javascript:alert(1)) <img src=x onerror=alert(1)> <mark style="background-color: red;x:url(//evil)">hi</mark>'));
		assert.doesNotMatch(note, /"href":"javascript/);
		assert.match(note, /"color":"red"/);
		assert.doesNotMatch(note, /"color":"[^"]*evil/);
	});

	it('reads a checklist line without treating it as a block', () => {
		assert.equal(shape(markdownLineToJson('2. **buy** milk')), shape(doc(p('2. ', text('buy', 'bold'), ' milk'))));
	});
});

describe('text that was never Markdown', () => {
	it('keeps every character, and every line', () => {
		const typed = 'Ask about the *good* cheese\n# not a heading\n\n5 * 3 * 2 = 30 __init__\n  - indented';
		assert.equal(shape(plainTextToNoteJson(typed)), shape(doc(
			p('Ask about the *good* cheese'), p('# not a heading'), p(), p('5 * 3 * 2 = 30 __init__'), p('  - indented'),
		)));
	});

	it('links web addresses without swallowing the full stop', () => {
		const note = plainTextToNoteJson('See https://example.com/a_b (or https://example.org).');
		const links = note.content[0].content.filter((node) => node.marks).map((node) => node.text);
		assert.deepEqual(links, ['https://example.com/a_b', 'https://example.org']);
		assert.equal(note.content[0].content.map((node) => node.text).join(''), 'See https://example.com/a_b (or https://example.org).');
	});
});

describe('what we write', () => {
	it('does not write underline as bold', () => {
		const markdown = noteJsonToMarkdown(doc(p(text('under', 'underline'), ' a*b_c ', text('yellow', { type: 'highlight', attrs: { color: '#ffff00' } }), ' ', text('plain', { type: 'highlight', attrs: { color: null } }))));
		assert.equal(markdown, '<u>under</u> a\\*b_c <mark style="background-color: #ffff00">yellow</mark> ==plain==');
	});

	it('leaves ordinary writing alone', () => {
		for (const line of ['5 * 3 = 15 (really)', 'file_name_v2.txt', 'Hello! It costs $5 & up', 'a - b - c', 'C:\\Users\\me', 'if (x==1)', '50% ~ 60%', "it's 3 < 4"]) {
			const markdown = noteJsonToMarkdown(doc(p(line)));
			assert.equal(markdown.replace(/\\=/g, '='), line);
		}
	});

	it('names people with an @, and notes with [[ ]]', () => {
		const chip = (type, label) => ({ type: 'reference', attrs: { type, id: 'id-1', label } });
		assert.equal(noteJsonToMarkdown(doc(p(chip('user', 'Alice'), ' see ', chip('note', 'Garden plan')))), '@Alice see [[Garden plan]]');
	});

	it('writes lines as lines and blank lines as paragraphs', () => {
		assert.equal(noteJsonToMarkdown(doc(p('Milk'), p('Eggs'), p(), p(), p('Cheese'))), 'Milk  \nEggs\n\nCheese');
	});

	it('writes one line for a checklist item', () => {
		assert.equal(inlineToMarkdown([text('buy', 'bold'), { type: 'hardBreak' }, text('milk')]), '**buy** milk');
	});
});

describe('out and back again', () => {
	it('survives the awkward ones', () => {
		const awkward = [
			doc(p('# not a heading'), p('- not a list'), p('1. nope'), p('> no'), p('---'), p('==='), p('| a | b |'), p('|---|---|')),
			doc(p('before'), p('---'), p('after')),
			doc(p('    four spaces'), p('\ttab')),
			doc(p(text('bo', 'bold'), 'ld')),
			doc(p('a', text('"quoted"', 'bold'), 'b')),
			doc(p(text('bold', 'bold'), text('italic', 'italic'))),
			doc(p(text('both', 'bold', 'italic'), text(' then bold', 'bold'))),
			doc(p(text(' spaced ', 'bold'), 'x')),
			doc(p(text('x', 'strike', 'underline', 'bold', 'italic', { type: 'highlight', attrs: { color: null } }))),
			doc(p(text('half', { type: 'highlight', attrs: { color: null } }), 'word')),
			doc(p(text('a `tick` b', 'code'), ' ', text('``', 'code'), ' ', text(' x ', 'code'))),
			doc(p('[link](not a link) ![nor](this) [[or this]] <b>this</b> &amp; \\* `no`')),
			doc(p('wow!', { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://example.com/a(b)' } }] })),
			doc(p({ type: 'text', text: 'https://example.com/x_y_z', marks: [{ type: 'link', attrs: { href: 'https://example.com/x_y_z' } }] }, '.')),
			doc(p('😀', text('bold', 'bold'), '😀')),
			doc({ type: 'heading', attrs: { level: 2 }, content: [text('C# and F #')] }, p('text')),
			doc({ type: 'codeBlock', attrs: { language: 'js' }, content: [text('```\nconst x = 1;\n\n\tindent')] }),
			doc({ type: 'blockquote', content: [p('one'), p('two'), p(), p('three')] }),
			doc({ type: 'bulletList', content: [li(p('a'))] }, { type: 'bulletList', content: [li(p('b'))] }),
			doc({ type: 'orderedList', attrs: { start: 9 }, content: [li(p('nine')), li(p('ten'), p('more'), { type: 'bulletList', content: [li(p('in'))] })] }),
			doc({ type: 'taskList', content: [todo(true, p('done'), { type: 'taskList', content: [todo(false, p('sub'))] }), todo(false, p())] }),
		];
		for (const note of awkward) {
			// Two lines inside one list item come back as one paragraph with a break. Looks identical.
			if (JSON.stringify(note).includes('"more"')) {
				const back = markdownToNoteJson(noteJsonToMarkdown(note));
				assert.match(shape(back), /orderedList@9\(listItem\(paragraph\(n/);
				assert.match(shape(back), /<hardBreak>m\{\}o\{\}r\{\}e\{\}\) bulletList/);
				continue;
			}
			assertSurvives(note);
		}
	});

	it('survives tables, including bars inside cells', () => {
		const cell = (type, ...content) => ({ type, content });
		const table = doc({
			type: 'table',
			content: [
				{ type: 'tableRow', content: [cell('tableHeader', p('Circuit')), cell('tableHeader', p('Load'))] },
				{ type: 'tableRow', content: [cell('tableCell', p('1|3')), cell('tableCell', p(text('Dryer', 'bold')), p('30 A'))] },
				{ type: 'tableRow', content: [cell('tableCell', p()), cell('tableCell', p('spare'))] },
			],
		});
		assertSurvives(table);
	});

	it('survives a few thousand made-up notes', () => {
		// Small and deliberately nasty: every symbol Markdown cares about, next to every kind of formatting.
		const pieces = ['word', 'a', 'B2', ' ', '  ', '*', '**', '_', '__', '~', '~~', '=', '==', '`', '[', ']', '(', ')', '!', '#', '# ', '- ', '+', '1. ', '2)', '>', '<', '|', '\\', '&', '&lt;', '.', ',', '"', "'", ':', '--', 'é', '日本', '😀', '<u>', '</u>', '[x] ', '[[', ']]', '$', '@'];
		const styles = ['bold', 'italic', 'strike', 'underline', { type: 'highlight', attrs: { color: null } }, { type: 'highlight', attrs: { color: '#aabbcc' } }, { type: 'link', attrs: { href: 'https://example.com/p?q=1&r=2' } }];
		let seed = 20261219;
		const random = (max) => {
			seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
			return (seed >>> 8) % max;
		};
		const line = () => {
			const content = [];
			const runs = 1 + random(4);
			for (let i = 0; i < runs; i += 1) {
				let value = '';
				for (let n = 1 + random(3); n > 0; n -= 1) value += pieces[random(pieces.length)];
				if (random(12) === 0) { content.push(text(value, 'code')); continue; }
				const marks = styles.filter(() => random(6) === 0);
				// One highlight per letter is all the editor allows.
				content.push(text(value, ...marks.filter((mark, index) => marks.findIndex((other) => (other.type ?? other) === (mark.type ?? mark)) === index)));
			}
			return content.some((node) => node.text.trim()) ? content : [text('x')];
		};
		const list = (depth) => {
			const type = ['bulletList', 'orderedList', 'taskList'][random(3)];
			const items = [];
			for (let n = 1 + random(3); n > 0; n -= 1) {
				const content = [p(...line())];
				if (depth < 2 && random(3) === 0) content.push(list(depth + 1));
				items.push(type === 'taskList' ? todo(random(2) === 0, ...content) : li(...content));
			}
			return type === 'orderedList' ? { type, attrs: { start: 1 + random(12) }, content: items } : { type, content: items };
		};
		for (let i = 0; i < 4000; i += 1) {
			const blocks = [];
			for (let n = 1 + random(4); n > 0; n -= 1) {
				const kind = random(8);
				const last = blocks[blocks.length - 1];
				if (kind < 4) {
					if (last?.type === 'paragraph' && random(3) === 0) blocks.push(p());
					blocks.push(p(...line()));
				} else if (kind === 4) blocks.push({ type: 'heading', attrs: { level: 1 + random(6) }, content: line() });
				else if (kind === 5) blocks.push({ type: 'blockquote', content: [p(...line())] });
				else blocks.push(list(0));
			}
			assertSurvives(doc(...blocks));
		}
	});
});

describe('the rest of the app agrees', () => {
	const app = bundleClient(`
		export { renderMarkdownToRichHtml, getSchemaForVariant } from './src/core/richText';
		export { markdownToNoteJson } from './src/core/markdown/fromMarkdown';
	`);

	it('produces notes the editor accepts', () => {
		const schema = app.getSchemaForVariant('full');
		const note = app.markdownToNoteJson([
			'# Title', '', 'line one', 'line ==two== <u>under</u> [[Note]]', '', '1. one', '   > quote', '', '- [ ] task', '  - [x] sub', '- bullet',
			'', '| a | b |', '|---|---|', '| 1 | **2** |', '', '```js', 'code', '```', '', '---', '', '- # heading in a list',
		].join('\n'), { resolveNoteLink: () => ({ id: 'n1' }) });
		schema.nodeFromJSON(note).check();
	});

	it('pastes an exported underline as an underline', () => {
		const exported = noteJsonToMarkdown(doc(p(text('under', 'underline'), ' and ', text('lit', { type: 'highlight', attrs: { color: null } }))));
		assert.equal(app.renderMarkdownToRichHtml(`${exported}\n\n# so it counts as Markdown`).split('\n')[0], '<p><u>under</u> and <mark>lit</mark></p>');
	});

	it('still refuses raw HTML on paste', () => {
		assert.doesNotMatch(createMarkdownParser().render('<script>alert(1)</script> <img src=x onerror=y> <u onclick="x">hi</u>'), /<(script|img)|onclick/);
	});
});
