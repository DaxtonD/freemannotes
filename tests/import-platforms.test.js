'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Reading other apps' exports. The files here are made up, but laid out the way each app does it.
// Most of these are things the first version of the importer got wrong when it was measured on
// 2026-12-19.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { parseImport } from './src/core/import/parseImport';
	export { getSchemaForVariant } from './src/core/richText';
`);

const file = (path, content) => ({ path, file: new File([content], path.split('/').pop()) });
const folder = (files) => app.parseImport(Object.entries(files).map(([path, content]) => file(path, content)));
async function zip(files) {
	const archive = new JSZip();
	for (const [path, content] of Object.entries(files)) archive.file(path, content);
	const bytes = await archive.generateAsync({ type: 'nodebuffer' });
	// JSZip can't read a Blob in Node, so hand it one that gives up its bytes the way a File does.
	return { path: 'export.zip', file: Object.assign(bytes, { name: 'export.zip' }) };
}
/** A tar the way GNU tar writes one: 512-byte headers, octal numbers, and an "L" entry for a long name. */
function tar(files) {
	const blocks = [];
	const header = (name, size, type) => {
		const block = Buffer.alloc(512);
		block.write(name.slice(0, 100), 0);
		block.write('0000644\0', 100);
		block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
		block.write(`${Math.floor(Date.UTC(2021, 4, 3) / 1000).toString(8).padStart(11, '0')}\0`, 136);
		block.write(type, 156);
		block.write('ustar  \0', 257);
		block.fill(32, 148, 156);
		let sum = 0;
		for (const byte of block) sum += byte;
		block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
		return block;
	};
	const body = (bytes) => Buffer.concat([bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
	for (const [name, content] of Object.entries(files)) {
		const bytes = Buffer.from(content);
		if (name.length > 100) {
			const longName = Buffer.from(`${name}\0`);
			blocks.push(header('././@LongLink', longName.length, 'L'), body(longName));
		}
		blocks.push(header(name, bytes.length, '0'), body(bytes));
	}
	return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
const textOf = (note) => (note.richContent.content ?? []).map((block) => (block.content ?? []).map((node) => node.text ?? (node.type === 'reference' ? `<${node.attrs.label}>` : '/')).join('')).join('\n');
const byTitle = (result, title) => result.notes.find((note) => note.title === title);
const USEC = Date.UTC(2021, 4, 3) * 1000;
const keepNote = (extra) => JSON.stringify({ color: 'DEFAULT', isTrashed: false, isPinned: false, isArchived: false, title: '', userEditedTimestampUsec: USEC, createdTimestampUsec: USEC, ...extra });

describe('Google Keep', () => {
	it('brings text as it was typed, with labels, photos, colour, pin, archive and dates', async () => {
		const result = await app.parseImport([await zip({
			'Takeout/Keep/Shopping.json': keepNote({
				title: 'Shopping', color: 'CERULEAN', isPinned: true, textContent: 'Milk\nEggs\n\nAsk about the *good* cheese', userEditedTimestampUsec: USEC + 864e11,
				labels: [{ name: 'Home' }, { name: 'To do' }], attachments: [{ filePath: 'a.jpg', mimetype: 'image/jpeg' }, { filePath: 'voice.3gp', mimetype: 'audio/3gpp' }, { filePath: 'lost.png', mimetype: 'image/png' }],
				annotations: [{ source: 'WEBLINK', url: 'https://example.com' }],
			}),
			'Takeout/Keep/a.jpeg': 'jpeg bytes',
			'Takeout/Keep/voice.3gp': 'sound',
			'Takeout/Keep/Shopping.html': '<html></html>',
			'Takeout/Keep/Old.json': keepNote({ title: 'Old', isArchived: true, createdTimestampUsec: USEC + 1, listContent: [{ text: 'One', isChecked: true }, { text: 'Two\nlines', isChecked: false }] }),
			'Takeout/Keep/Gone.json': keepNote({ title: 'Gone', isTrashed: true }),
			'Takeout/Keep/Nothing.json': keepNote({ createdTimestampUsec: USEC + 2 }),
			'Takeout/Keep/broken.json': '{',
			'Takeout/Keep/Labels.txt': 'Home',
			'Takeout/Tasks/Tasks.json': '{"items":[]}',
		})]);
		assert.equal(result.platform, 'keep');
		assert.equal(result.suggestedName, 'Google Keep');
		assert.deepEqual(result.notes.map((note) => note.title), ['Shopping', 'Old']);
		const [shopping, old] = result.notes;
		assert.equal(textOf(shopping), 'Milk\nEggs\n\nAsk about the *good* cheese');
		assert.deepEqual([shopping.labels, shopping.colorToken, shopping.pinned, shopping.archived], [['Home', 'To do'], 'blue', true, false]);
		assert.deepEqual([shopping.createdAt, shopping.updatedAt], [USEC / 1000, USEC / 1000 + 864e8]);
		assert.deepEqual(shopping.files.map((item) => [item.name, item.kind]), [['a.jpeg', 'image']], 'Keep said .jpg and saved .jpeg');
		assert.equal((await shopping.files[0].file.blob()).type, 'image/jpeg');
		assert.deepEqual(shopping.webLinks, ['https://example.com']);
		assert.deepEqual(old.items.map((item) => [item.text, item.completed]), [['One', true], ['Two\nlines', false]]);
		assert.equal(old.archived, true);
		assert.deepEqual(result.leftovers, { unreadable: ['broken.json'], missingFiles: ['lost.png'], unsupportedFiles: ['voice.3gp'], trashed: 1, empty: 1 });
	});

	it('keeps bold text and headings, and drops formatting that does not match the words', async () => {
		const html = '<br /><h1 dir="ltr"><span style="font-weight:700;">Plan &ldquo;B&rdquo;</span></h1><br /><br /><p dir="ltr"><span style="font-weight:400;">Call </span><span style="font-weight:700;font-style:italic;">Sam</span></p><p><br /></p><p>end</p>';
		const text = '\nPlan \u201cB\u201d\n\n\nCall Sam\n\nend';
		const result = await folder({
			'Keep/a.json': keepNote({ title: 'Same', textContent: text, textContentHtml: html }),
			'Keep/b.json': keepNote({ title: 'Different', createdTimestampUsec: USEC + 1, textContent: 'Call Sam today', textContentHtml: html }),
			'Keep/c.json': keepNote({ title: 'List', createdTimestampUsec: USEC + 2, listContent: [{ text: 'bold one', textHtml: '<p><span style="font-weight:700">bold</span> one</p>', isChecked: false }] }),
		});
		const same = byTitle(result, 'Same');
		assert.equal(textOf(same), text);
		assert.deepEqual(same.richContent.content[1], { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Plan \u201cB\u201d' }] });
		assert.deepEqual(same.richContent.content[4].content, [{ type: 'text', text: 'Call ' }, { type: 'text', text: 'Sam', marks: [{ type: 'bold' }, { type: 'italic' }] }]);
		assert.equal(textOf(byTitle(result, 'Different')), 'Call Sam today');
		assert.equal(byTitle(result, 'List').items[0].richContent.content[0].content[0].marks[0].type, 'bold');
	});

	it('is recognised from any folder, in any language', async () => {
		assert.equal((await folder({ 'Notizen/x.json': keepNote({ title: 'x' }) })).platform, 'keep');
		assert.equal((await folder({ 'x.json': keepNote({ title: 'x' }) })).platform, 'keep');
	});

	it('gives a note the same key in every export, even after its title and file name change', async () => {
		const key = async (name, title) => (await folder({ [`Keep/${name}.json`]: keepNote({ title }) })).notes[0].sourceKey;
		assert.equal(await key('Shopping', 'Shopping'), await key('Groceries', 'Groceries'));
	});
});

describe('a folder of Markdown', () => {
	it('reads an Obsidian vault: links, tags, photos, nested lists, folders', async () => {
		const result = await app.parseImport([await zip({
			'My Vault/.obsidian/app.json': '{}',
			'My Vault/Home.md': '---\ntags:\n  - project\n  - home\naliases: []\n---\n# Home\n\nSee [[Garden plan|the garden]] and __bold__. #inline not #1\n\n- one\n  - nested\n\n![[photo.png]]\n\n`#code`',
			'My Vault/Projects/2026/Garden plan.md': '- [ ] dig\n  - [x] rent a tiller\n- [ ] **plant**',
			'My Vault/files/photo.png': 'png',
		})]);
		assert.equal(result.platform, 'obsidian');
		assert.equal(result.suggestedName, 'My Vault');
		const home = byTitle(result, 'Home');
		const garden = byTitle(result, 'Garden plan');
		assert.deepEqual(home.labels, ['project', 'home', 'inline']);
		assert.equal(textOf(home).split('\n')[0], 'See <the garden> and bold. #inline not #1');
		assert.equal(home.richContent.content[0].content[1].attrs.id, garden.noteId);
		assert.deepEqual(home.files.map((item) => item.name), ['photo.png']);
		assert.deepEqual(garden.collectionPath, ['Projects', '2026']);
		assert.equal(garden.type, 'checklist');
		const [dig, rent, plant] = garden.items;
		assert.equal(rent.parentId, dig.id);
		assert.deepEqual([dig.completed, rent.completed, plant.parentId], [false, true, null]);
		assert.equal(plant.richContent.content[0].content[0].marks[0].type, 'bold');
	});

	it('reads Bear TextBundles: the folder is the note, named after it, with its pictures', async () => {
		const result = await app.parseImport([await zip({
			'Bear/Recipes/Pancakes.textbundle/text.md': '# Pancakes\n\nFlour and eggs.\n\n![](assets/batter.png)',
			'Bear/Recipes/Pancakes.textbundle/info.json': '{"version":2,"type":"net.daringfireball.markdown"}',
			'Bear/Recipes/Pancakes.textbundle/assets/batter.png': 'png',
			'Bear/Shopping.textbundle/text.md': '- [ ] milk',
		})]);
		const pancakes = byTitle(result, 'Pancakes');
		assert.ok(pancakes, `titles were ${result.notes.map((item) => item.title).join(', ')}`);
		assert.deepEqual(pancakes.collectionPath, ['Recipes'], 'the bundle folder is the note, not a collection');
		assert.deepEqual(pancakes.files.map((item) => item.name), ['batter.png']);
		assert.equal(textOf(pancakes), 'Flour and eggs.');
		assert.equal(byTitle(result, 'Shopping').type, 'checklist');
		assert.equal(result.suggestedName, 'Bear');
	});

	it('reads a Notion export even as a ZIP inside a ZIP, without the ids in the names', async () => {
		const id = (char) => char.repeat(32);
		const inner = (await zip({
			[`Trip ${id('a')}.md`]: `# Trip\n\nSee [Packing](Trip%20${id('a')}/Packing%20${id('b')}.md)\n\n![pic](Trip%20${id('a')}/pic.png)`,
			[`Trip ${id('a')}/Packing ${id('b')}.md`]: '# Packing\n\n- [ ] socks',
			[`Trip ${id('a')}/pic.png`]: 'png',
		})).file;
		const result = await app.parseImport([await zip({ 'ExportBlock-1-Part-1.zip': Buffer.from(inner) })]);
		assert.equal(result.platform, 'notion');
		const trip = byTitle(result, 'Trip');
		assert.equal(textOf(trip).trim(), 'See <Packing>');
		assert.deepEqual(trip.files.map((item) => item.name), ['pic.png']);
		assert.deepEqual(byTitle(result, 'Packing').collectionPath, ['Trip']);
	});

	it('reads a Joplin RAW export, where the details are at the bottom', async () => {
		const id = (n) => String(n).padStart(32, '0');
		const at = 'created_time: 2021-05-03T10:00:00.000Z\nupdated_time: 2021-05-04T10:00:00.000Z';
		const result = await folder({
			[`j/${id(1)}.md`]: `Work\n\nid: ${id(1)}\nparent_id: \ntype_: 2`,
			[`j/${id(2)}.md`]: `Meeting notes\n\nTalked about the *plan*. ![](:/${id(5)}) [more](:/${id(6)})\n\nid: ${id(2)}\nparent_id: ${id(1)}\n${at}\nis_todo: 0\ntype_: 1`,
			[`j/${id(3)}.md`]: `urgent\n\nid: ${id(3)}\ntype_: 5`,
			[`j/${id(4)}.md`]: `id: ${id(4)}\nnote_id: ${id(2)}\ntag_id: ${id(3)}\ntype_: 6`,
			[`j/${id(5)}.md`]: `whiteboard.png\n\nid: ${id(5)}\nfile_extension: png\ntype_: 4`,
			[`j/resources/${id(5)}.png`]: 'png',
			[`j/${id(6)}.md`]: `Call Sam\n\nid: ${id(6)}\nparent_id: \n${at}\nis_todo: 1\ntodo_completed: 1620000000000\ntype_: 1`,
		});
		assert.equal(result.platform, 'joplin');
		assert.deepEqual(result.notes.map((note) => note.title).sort(), ['Call Sam', 'Meeting notes']);
		const meeting = byTitle(result, 'Meeting notes');
		assert.equal(textOf(meeting).replace(/ +/g, ' '), 'Talked about the plan. <more>');
		assert.deepEqual([meeting.labels, meeting.collectionPath, meeting.createdAt], [['urgent'], ['Work'], Date.UTC(2021, 4, 3, 10)]);
		assert.deepEqual(meeting.files.map((item) => item.name), ['whiteboard.png']);
		assert.equal(byTitle(result, 'Call Sam').archived, true);
	});

	it('opens a Joplin JEX, which is the RAW export rolled into a tar', async () => {
		const id = (n) => String(n).padStart(32, '0');
		const at = 'created_time: 2021-05-03T10:00:00.000Z\nupdated_time: 2021-05-04T10:00:00.000Z';
		const longName = `${'deep/'.repeat(25)}${id(9)}.md`;
		const jex = tar({
			[`${id(1)}.md`]: `Groceries\n\n- [ ] Milk\n- [x] Eggs\n\nid: ${id(1)}\nparent_id: \n${at}\nis_todo: 0\ntype_: 1`,
			[`${id(2)}.md`]: `Diagram\n\n![](:/${id(3)})\n\nid: ${id(2)}\nparent_id: \n${at}\nis_todo: 0\ntype_: 1`,
			// Joplin really does leave file_extension blank for some, while the file on disk has one.
			[`${id(3)}.md`]: `chart.png\n\nid: ${id(3)}\nmime: image/png\nfile_extension: \ntype_: 4`,
			[`resources/${id(3)}.png`]: 'png',
			// Past 100 characters a name needs its own "L" entry, the way GNU tar writes it.
			[longName]: `Far away\n\nHello\n\nid: ${id(9)}\nparent_id: \n${at}\nis_todo: 0\ntype_: 1`,
		});
		const result = await app.parseImport([{ path: 'export.jex', file: new File([jex], 'export.jex') }]);
		assert.equal(result.platform, 'joplin');
		assert.deepEqual(result.notes.map((note) => note.title).sort(), ['Diagram', 'Far away', 'Groceries']);
		const groceries = byTitle(result, 'Groceries');
		assert.equal(groceries.type, 'checklist', 'a note of nothing but checkboxes is a checklist');
		assert.deepEqual(groceries.items.map((item) => item.completed), [false, true]);
		assert.deepEqual(byTitle(result, 'Diagram').files.map((item) => item.name), ['chart.png']);
		assert.equal(result.leftovers.missingFiles.length, 0);
	});

	it('a .jex that is not a tar comes in as an ordinary file', async () => {
		const result = await folder({ 'notes.jex': 'not a tar at all', 'a.md': 'hello' });
		assert.deepEqual(result.notes.map((note) => note.title), ['a']);
	});

	it('leaves a .txt file exactly as it is', async () => {
		const result = await folder({ 'todo.txt': '# not a heading\n\n* star *\n- [ ] dash' });
		assert.equal(result.notes[0].type, 'text');
		assert.equal(textOf(result.notes[0]), '# not a heading\n\n* star *\n- [ ] dash');
	});

	it('every kind of note is one the editor accepts', async () => {
		const result = await folder({
			'a.md': '# Other title\n\ntext\n\n1. a\n   - b\n\n> q\n\n| x |\n|---|\n| y |',
			'b.md': '',
			'c.md': '- [ ] \n- [x] done',
		});
		for (const note of result.notes) {
			if (note.type === 'text') app.getSchemaForVariant('full').nodeFromJSON(note.richContent).check();
			else for (const item of note.items) app.getSchemaForVariant('minimal').nodeFromJSON(item.richContent).check();
		}
		assert.equal(byTitle(result, 'a').richContent.content[0].type, 'heading', 'a heading that is not the title stays');
	});
});
