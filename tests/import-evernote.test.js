'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Evernote's .enex export. Made-up notes, laid out the way Evernote writes them, including both of
// the ways it has written to-dos and code blocks over the years, since real exports mix the two.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { parseImport } from './src/core/import/parseImport';
	export { enmlToMarkdown } from './src/core/import/platforms/enml';
`);

const file = (path, content) => ({ path, file: new File([content], path.split('/').pop()) });
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b20000000049454e44ae426082', 'hex').toString('base64');

function note({ title, body, created = '20230105T093000Z', updated = '20230210T120000Z', tags = [], resources = '', attributes = '' }) {
	return `<note><title>${title}</title><content><![CDATA[<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">
<en-note>${body}</en-note>]]></content><created>${created}</created><updated>${updated}</updated>${tags.map((tag) => `<tag>${tag}</tag>`).join('')}<note-attributes>${attributes}</note-attributes>${resources}</note>`;
}
const enex = (...notes) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">
<en-export export-date="20240101T000000Z" application="Evernote" version="10.0">
${notes.join('\n')}
</en-export>`;
const resource = (mime, name, data = PNG) => `<resource><data encoding="base64">
${data.replace(/(.{60})/g, '$1\n')}
</data><mime>${mime}</mime><width>1</width><height>1</height><resource-attributes>${name ? `<file-name>${name}</file-name>` : ''}</resource-attributes></resource>`;

const md = (body) => app.enmlToMarkdown(`<en-note>${body}</en-note>`);
const textOf = (note) => (note.richContent.content ?? []).map((block) => JSON.stringify(block)).join('\n');

describe('Evernote: the words', () => {
	it('keeps lines as lines, with empty lines where Evernote has them', () => {
		assert.equal(md('<div>Milk</div><div>Eggs</div><div><br/></div><div>Ask about cheese</div>'), 'Milk\nEggs\n\nAsk about cheese');
	});

	it('keeps bold, italic, underline, strike, highlights and links', () => {
		assert.equal(
			md('<div><b>Bold</b> <i>it</i> <u>under</u> <s>gone</s> <span style="--en-highlight:yellow;background-color: rgb(255, 250, 165);">look</span> <a href="https://example.com/a(b)">here</a></div>'),
			'**Bold** *it* <u>under</u> ~~gone~~ ==look== [here](https://example.com/a%28b%29)',
		);
	});

	it('does not invent formatting out of ordinary punctuation', () => {
		assert.equal(md('<div>*not bold* and_snake_case</div><div># not a heading</div><div>1. not a list</div><div>- nor this</div>'),
			'\\*not bold\\* and\\_snake\\_case\n\\# not a heading\n1\\. not a list\n\\- nor this');
	});

	it('reads headings, nested lists and numbered lists', () => {
		assert.equal(
			md('<h2>Trip</h2><ul><li><div>Pack</div><ul><li><div>Socks</div></li></ul></li><li><div>Go</div></li></ul><ol><li>One</li><li>Two</li></ol>'),
			'## Trip\n- Pack\n    - Socks\n- Go\n1. One\n2. Two',
		);
	});

	it('reads the old to-dos and the new ones', () => {
		assert.equal(md('<div><en-todo checked="true"/>Milk</div><div><en-todo checked="false"/>Eggs<br/><en-todo/>Bread</div>'), '- [x] Milk\n- [ ] Eggs\n- [ ] Bread');
		assert.equal(
			md('<ul style="--en-todo:true;"><li style="--en-checked:true;"><div>Milk</div></li><li style="--en-checked:false;"><div>Eggs</div></li></ul>'),
			'- [x] Milk\n- [ ] Eggs',
		);
	});

	it('keeps code exactly, both kinds of code block', () => {
		assert.equal(md('<pre>if (a &lt; b) {\n  go();\n}</pre>'), '```\nif (a < b) {\n  go();\n}\n```');
		assert.equal(md('<div style="--en-codeblock:true;"><div>x = 1</div><div>  y = *2</div></div><div>after</div>'), '```\nx = 1\n  y = *2\n```\nafter');
	});

	it('turns a table into a Markdown table', () => {
		assert.equal(md('<table><tr><td><div>Item</div></td><td>Cost</td></tr><tr><td>Milk</td><td><b>2</b></td></tr></table>'),
			'| Item | Cost |\n| --- | --- |\n| Milk | **2** |');
	});

	it('leaves out encrypted text and the pictures, which come along as files instead', () => {
		assert.equal(md('<div>Before<en-media type="image/png" hash="abc"/></div><en-crypt cipher="AES">secret</en-crypt><div>After</div>'), 'Before\nAfter');
	});

	it('does not swallow the text after a list into the last item', () => {
		assert.equal(md('<ul><li>One</li></ul><div>Then this</div>'), '- One\n\nThen this');
	});
});

describe('Evernote: an export', () => {
	it('brings notes with dates, tags, files and web pages, and says what it left behind', async () => {
		const result = await app.parseImport([file('Recipes.enex', enex(
			note({
				title: 'Pancakes &amp; syrup',
				body: '<div>Flour</div><div><en-media type="image/png" hash="1"/></div>',
				tags: ['Food', 'Breakfast'],
				resources: resource('image/png', 'batter.png') + resource('application/pdf', 'card.pdf', Buffer.from('%PDF-1.4').toString('base64')) + resource('audio/amr', 'memo.amr'),
				attributes: '<source-url>https://example.com/pancakes</source-url>',
			}),
			note({ title: '', body: '<div><br/></div>' }),
		))]);
		assert.equal(result.platform, 'evernote');
		assert.equal(result.suggestedName, 'Recipes');
		assert.equal(result.notes.length, 1);
		assert.equal(result.leftovers.empty, 1);
		assert.deepEqual(result.leftovers.unsupportedFiles, ['memo.amr']);
		const [pancakes] = result.notes;
		assert.equal(pancakes.title, 'Pancakes & syrup');
		assert.deepEqual(pancakes.labels, ['Food', 'Breakfast']);
		assert.deepEqual(pancakes.collectionPath, [], 'one notebook names the workspace instead');
		assert.equal(pancakes.createdAt, Date.UTC(2023, 0, 5, 9, 30));
		assert.equal(pancakes.updatedAt, Date.UTC(2023, 1, 10, 12));
		assert.deepEqual(pancakes.webLinks, ['https://example.com/pancakes']);
		assert.deepEqual(pancakes.files.map((item) => [item.name, item.kind]), [['batter.png', 'image'], ['card.pdf', 'document']]);
		const bytes = Buffer.from(await (await pancakes.files[0].file.blob()).arrayBuffer());
		assert.equal(bytes.toString('base64'), PNG, 'the picture survives the trip through base64, line breaks and all');
		assert.equal((await pancakes.files[0].file.blob()).type, 'image/png');
		assert.match(textOf(pancakes), /Flour/);
	});

	it('makes a note that is only to-dos a checklist', async () => {
		const result = await app.parseImport([file('Home.enex', enex(note({
			title: 'Groceries',
			body: '<div><en-todo checked="true"/>Milk</div><div><en-todo/>Eggs</div>',
		})))]);
		const [groceries] = result.notes;
		assert.equal(groceries.type, 'checklist');
		assert.deepEqual(groceries.items.map((item) => item.completed), [true, false]);
	});

	it('turns several notebooks into collections, newest note first', async () => {
		const result = await app.parseImport([
			file('export/Work.enex', enex(note({ title: 'Old', body: '<div>a</div>', created: '20200101T000000Z' }))),
			file('export/Home.enex', enex(note({ title: 'New', body: '<div>b</div>', created: '20240101T000000Z' }))),
		]);
		assert.equal(result.suggestedName, 'Evernote');
		assert.deepEqual(result.notes.map((item) => [item.title, item.collectionPath]), [['New', ['Home']], ['Old', ['Work']]]);
	});

	it('names a file that had no name after what it is', async () => {
		const result = await app.parseImport([file('N.enex', enex(note({ title: 'Scan', body: '', resources: resource('image/jpeg', '') })))]);
		assert.deepEqual(result.notes[0].files.map((item) => item.name), ['attachment-1.jpg']);
	});

	it('recognises the same note in a second export', async () => {
		const once = await app.parseImport([file('Home.enex', enex(note({ title: 'Keys', body: '<div>hook</div>' })))]);
		const twice = await app.parseImport([file('Home.enex', enex(note({ title: 'Keys', body: '<div>hook, edited</div>' })))]);
		assert.equal(once.notes[0].sourceKey, twice.notes[0].sourceKey);
	});
});
