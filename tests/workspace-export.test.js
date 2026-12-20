'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Exporting a workspace, server and browser together.
//
// Measured on the demo in December 2026, the old export lost: all formatting (it used the plain-text
// copy), every second note with the same name (Jonah had ten notes, six came out), every shared note
// (one empty "Untitled.md" for all seven), archived notes, and every photo, document, label and
// collection. There's a test here for each of those, run through the real code at both ends with a
// made-up database in the middle.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const JSZip = require('jszip');
const { buildExportManifest, buildExportNotes } = require('../server/workspaceExport.js');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const ME = 'user-me';
const HOME = 'ws-home';
const THEIRS = 'ws-theirs';
const IMAGE_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';

const app = bundleClient(`
	export { buildWorkspaceExport } from './src/core/export/exportWorkspace';
	export { initTextNoteDoc, initChecklistNoteDoc, initDrawingNoteDoc } from './src/core/noteModel';
	export { safeFileName, UniqueNames } from './src/core/export/fileNames';
	export { readFrontMatter, writeFrontMatter, frontMatterList, frontMatterDate } from './src/core/markdown/frontMatter';
`);

const bold = (text) => ({ type: 'text', text, marks: [{ type: 'bold' }] });
const para = (...content) => ({ type: 'paragraph', content });
const chip = (id, label) => ({ type: 'reference', attrs: { type: 'note', id, label, nodeId: `chip-${id}`, editRole: 'EDITOR', noteType: 'text', avatarUrl: null } });

function makeNote(build, metadata = {}) {
	const doc = new Y.Doc();
	build(doc);
	for (const [key, value] of Object.entries(metadata)) doc.getMap('metadata').set(key, value);
	return doc;
}
const textNote = (title, blocks, metadata) => makeNote((doc) => app.initTextNoteDoc(doc, title, '', { type: 'doc', content: blocks }, []), metadata);

function registry(arrayName, rows) {
	const doc = new Y.Doc();
	doc.getArray(arrayName).push(rows.map((row) => {
		if (typeof row === 'string') return row;
		const map = new Y.Map();
		for (const [key, value] of Object.entries(row)) map.set(key, value);
		return map;
	}));
	return doc;
}

/** Just enough Prisma for the export, holding real Yjs states. */
function makeServer() {
	const docs = new Map();
	const images = [];
	const documents = [];
	const placements = [];
	const preferences = { noteColorsByNoteId: {}, notePinsByDocId: {} };
	const reminders = [];
	const live = new Map();
	const prisma = {
		document: { findUnique: async ({ where }) => (docs.has(where.docId) ? { state: Buffer.from(Y.encodeStateAsUpdate(docs.get(where.docId))) } : null) },
		noteSharePlacement: { findMany: async ({ where }) => placements.filter((row) => row.userId === where.userId && row.targetWorkspaceId === where.targetWorkspaceId) },
		userPreference: { findUnique: async () => preferences },
		noteReminder: { findMany: async () => reminders },
		noteImage: { findMany: async ({ where }) => images.filter((row) => row.docId === where.docId) },
		noteDocument: { findMany: async ({ where }) => documents.filter((row) => row.docId === where.docId) },
		$queryRaw: async () => [],
	};
	const persistence = { readLiveDocState: (docId) => (live.has(docId) ? Y.encodeStateAsUpdate(live.get(docId)) : null) };
	const allowed = (docId) => docId.startsWith(`${HOME}:`) || placements.some((row) => row.userId === ME && row.collaborator.docId === docId);
	const files = new Map();
	const answer = async (url, init) => {
		if (url === `/api/workspaces/${HOME}/export/manifest`) return Response.json(await buildExportManifest({ prisma, persistence, userId: ME, workspaceId: HOME }));
		if (url === '/api/export/notes') {
			const { docIds } = JSON.parse(init.body);
			const resolveAccess = async (_prisma, _session, docId) => (docs.has(docId) && allowed(docId) ? { docId } : null);
			return Response.json({ notes: await buildExportNotes({ prisma, persistence, session: { userId: ME }, docIds, resolveAccess }) });
		}
		return files.has(url) ? new Response(files.get(url)) : new Response('', { status: 404 });
	};
	return { docs, images, documents, placements, preferences, reminders, live, files, answer };
}

async function runExport(server) {
	const progress = [];
	globalThis.fetch = server.answer;
	const result = await app.buildWorkspaceExport({ workspaceId: HOME, workspaceName: 'Home: Maya', t: (key) => key.split('.').pop(), onProgress: (p) => progress.push(p) });
	const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
	const paths = Object.values(zip.files).filter((file) => !file.dir).map((file) => file.name.replace(/^Home_ Maya\//, '')).sort();
	return { ...result, paths, progress, read: (path) => zip.file(`Home_ Maya/${path}`).async('string') };
}

before(() => {
	// JSZip reads a Blob with the browser's FileReader, which Node doesn't have.
	globalThis.FileReader = class {
		readAsArrayBuffer(blob) { blob.arrayBuffer().then((result) => this.onload({ target: { result } }), (error) => this.onerror({ target: { error } })); }
	};
});

describe('exporting a workspace', () => {
	it('keeps formatting, links, labels, collections, colours, pins and dates', async () => {
		const server = makeServer();
		const created = Date.UTC(2021, 4, 3, 10);
		server.docs.set(`${HOME}:n1`, textNote('Garden plan', [para({ type: 'text', text: 'Plant ' }, bold('tomatoes')), para(chip('n2', 'the list'))], { createdAt: created, updatedAt: created + 1000, labelIds: ['l1', 'l2'], collectionId: 'c2' }));
		server.docs.set(`${HOME}:n2`, textNote('Shopping', [para({ type: 'text', text: 'Milk' })]));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n1', 'n2']));
		server.docs.set(`${HOME}:__labels_registry__`, registry('labels', [{ id: 'l1', name: 'House' }, { id: 'l2', name: 'to: do' }]));
		server.docs.set(`${HOME}:__collections_registry__`, registry('collections', [{ id: 'c1', name: 'House' }, { id: 'c2', name: 'Garden', parentId: 'c1' }]));
		server.preferences.noteColorsByNoteId = { n1: 'green' };
		server.preferences.notePinsByDocId = { [`${HOME}:n1`]: true };
		const result = await runExport(server);
		assert.deepEqual(result.paths, ['House/Garden/Garden plan.md', 'Shopping.md']);
		assert.equal(await result.read('House/Garden/Garden plan.md'), [
			'---', 'title: Garden plan', 'created: 2021-05-03T10:00:00.000Z', 'updated: 2021-05-03T10:00:01.000Z',
			'tags:', '  - House', '  - "to: do"', 'color: green', 'pinned: true', '---', '',
			'# Garden plan', '', 'Plant **tomatoes**  ', '[[Shopping|the list]]', '',
		].join('\n'));
		assert.equal(result.noteCount, 2);
		assert.deepEqual(result.missing, []);
	});

	it('never lets one note replace another', async () => {
		const server = makeServer();
		['Shopping', 'shopping', 'Shopping', 'CON', 'a/b?'].forEach((title, i) => server.docs.set(`${HOME}:n${i}`, textNote(title, [para({ type: 'text', text: `body ${i}` })])));
		server.docs.set(`${HOME}:n5`, textNote('', [para({ type: 'text', text: 'Call the plumber about the kitchen sink before Friday, please' })]));
		server.docs.set(`${HOME}:n6`, textNote('', [{ type: 'paragraph' }]));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6']));
		const result = await runExport(server);
		assert.deepEqual(result.paths, ['CON_.md', 'Call the plumber about the kitchen sink before.md', 'Shopping (3).md', 'Shopping.md', 'a_b_.md', 'shopping (2).md', 'untitledFile.md']);
		assert.match(await result.read('Shopping (3).md'), /body 2/);
		assert.match(await result.read('untitledFile.md'), /^---\ntitle: ""\n/, 'a note with no title has to come back with no title');
	});

	it('includes notes shared into the workspace, with the labels you gave them, and nobody else\'s', async () => {
		const server = makeServer();
		server.docs.set(`${THEIRS}:s1`, textNote('Their recipe', [para({ type: 'text', text: 'Flour' })], { labelIds: ['not-yours'], collectionId: 'not-yours' }));
		server.docs.set(`${THEIRS}:s2`, textNote('Not shared with you', [para({ type: 'text', text: 'secret' })]));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['shared-placement:p1', 'shared-placement:somebody-elses']));
		server.docs.set(`${HOME}:__labels_registry__`, registry('labels', [{ id: 'l1', name: 'Food' }]));
		server.placements.push({ id: 'p1', userId: ME, targetWorkspaceId: HOME, collectionId: null, labelIds: ['l1'], collaborator: { docId: `${THEIRS}:s1` } });
		server.placements.push({ id: 'somebody-elses', userId: 'user-other', targetWorkspaceId: HOME, collectionId: null, labelIds: [], collaborator: { docId: `${THEIRS}:s2` } });
		const result = await runExport(server);
		assert.deepEqual(result.paths, ['Their recipe.md']);
		assert.match(await result.read('Their recipe.md'), /tags:\n {2}- Food\n/);
		assert.match(await result.read('Their recipe.md'), /Flour/);
	});

	it('keeps archived notes in their own folder and leaves the trash behind', async () => {
		const server = makeServer();
		server.docs.set(`${HOME}:n1`, textNote('Old', [para({ type: 'text', text: 'x' })], { archived: true }));
		server.docs.set(`${HOME}:n2`, textNote('Gone', [para({ type: 'text', text: 'x' })], { trashed: true }));
		server.docs.set(`${HOME}:n3`, new Y.Doc());
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n1', 'n2', 'n3', 'never-existed']));
		const result = await runExport(server);
		assert.deepEqual(result.paths, ['archiveFolder/Old.md']);
		assert.match(await result.read('archiveFolder/Old.md'), /archived: true/);
	});

	it('brings photos, documents and drawings, and links them from the note', async () => {
		const server = makeServer();
		server.docs.set(`${HOME}:n1`, makeNote((doc) => {
			app.initTextNoteDoc(doc, 'Trip (2021)', '', { type: 'doc', content: [para({ type: 'text', text: 'Days out' })] }, ['https://example.com/hotel']);
			doc.getArray('drawingIds').push(['d1']);
		}, { collectionId: 'c1' }));
		server.docs.set(`${HOME}:d1`, makeNote((doc) => app.initDrawingNoteDoc(doc, 'Map')));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n1', 'd1']));
		server.docs.set(`${HOME}:__collections_registry__`, registry('collections', [{ id: 'c1', name: 'Trips' }]));
		const image = (path) => ({ docId: `${HOME}:n1`, id: IMAGE_ID, fileName: 'beach day.jpg', mimeType: 'image/webp', byteSize: 5, originalPath: path });
		server.images.push(image('users/me/notes/one/original.webp'), image('users/me/notes/two/original.webp'), image('users/me/notes/gone/original.webp'));
		server.files.set('/uploads/users/me/notes/one/original.webp', 'first');
		server.files.set('/uploads/users/me/notes/two/original.webp', 'second');
		server.documents.push({ docId: `${HOME}:n1`, id: 'doc-1', displayName: 'Tickets', versions: [{ id: VERSION_ID, fileName: 'scan0001.pdf', mimeType: 'application/pdf', byteSize: 3, originalPath: 'users/me/documents/v/original.pdf' }] });
		server.files.set('/uploads/users/me/documents/v/original.pdf', 'pdf');
		const result = await runExport(server);
		assert.deepEqual(result.paths, [
			'Map.pdf',
			'Trips/Trip (2021).md',
			'attachments/Map/Map.drawing.json',
			'attachments/Trip (2021)/Tickets.pdf',
			'attachments/Trip (2021)/beach day (2).webp',
			'attachments/Trip (2021)/beach day.webp',
			'missingFilesName.txt',
		]);
		const note = await result.read('Trips/Trip (2021).md');
		assert.match(note, /!\[beach day\]\(\.\.\/attachments\/Trip%20%282021%29\/beach%20day\.webp\)/);
		assert.match(note, /\[Tickets\.pdf\]\(\.\.\/attachments\/Trip%20%282021%29\/Tickets\.pdf\)/);
		assert.match(note, /\[Map\]\(\.\.\/Map\.pdf\)/);
		assert.match(note, /<https:\/\/example\.com\/hotel>/);
		assert.equal(await result.read('attachments/Trip (2021)/beach day (2).webp'), 'second');
		assert.match(await result.read('Map.pdf'), /^%PDF/);
		// The third photo is gone from the server. The ZIP says so instead of pretending.
		assert.deepEqual(result.missing, ['Trip (2021): beach day.jpg']);
		assert.match(await result.read('missingFilesName.txt'), /Trip \(2021\): beach day\.jpg/);
	});

	it('writes nested checklists, with what is ticked and how many', async () => {
		const server = makeServer();
		const item = (id, text, extra = {}) => ({ id, text, completed: false, parentId: null, ...extra });
		server.docs.set(`${HOME}:n1`, makeNote((doc) => app.initChecklistNoteDoc(doc, 'Packing', [
			item('a', 'clothes'), item('b', 'socks', { parentId: 'a', completed: true, countValue: 3 }), item('c', '1. not a number'), item('d', 'lost', { parentId: 'nobody' }),
		], [])));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n1']));
		const file = await (await runExport(server)).read('Packing.md');
		assert.match(file, /type: checklist/);
		assert.match(file, /# Packing\n\n- \[ \] clothes\n {2}- \[x\] 3 - socks\n- \[ \] 1\. not a number\n- \[ \] lost\n/);
	});

	it('includes what was typed a second ago, and is never fooled by a room that is still loading', async () => {
		const server = makeServer();
		const saved = textNote('Live', [para({ type: 'text', text: 'saved' })]);
		server.docs.set(`${HOME}:n1`, saved);
		const open = new Y.Doc();
		Y.applyUpdate(open, Y.encodeStateAsUpdate(saved));
		open.getText('title').insert(4, ' and typing');
		server.live.set(`${HOME}:n1`, open);
		server.docs.set(`${HOME}:n2`, textNote('Loading', [para({ type: 'text', text: 'all here' })]));
		server.live.set(`${HOME}:n2`, new Y.Doc());
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ['n1', 'n2']));
		const result = await runExport(server);
		assert.deepEqual(result.paths, ['Live and typing.md', 'Loading.md']);
		assert.match(await result.read('Loading.md'), /all here/);
	});

	it('asks for notes in batches and picks itself up when the connection drops', async () => {
		const server = makeServer();
		const ids = Array.from({ length: 120 }, (_, i) => `n${i}`);
		for (const id of ids) server.docs.set(`${HOME}:${id}`, textNote(`Note ${id}`, [para({ type: 'text', text: id })]));
		server.docs.set(`${HOME}:__notes_registry__`, registry('noteOrder', ids));
		const sizes = [];
		let drops = 1;
		const answer = server.answer;
		server.answer = async (url, init) => {
			if (url === '/api/export/notes') {
				if (drops > 0) { drops -= 1; throw new TypeError('Failed to fetch'); }
				sizes.push(JSON.parse(init.body).docIds.length);
			}
			return answer(url, init);
		};
		const result = await runExport(server);
		assert.deepEqual(sizes, [50, 50, 20]);
		assert.equal(result.paths.length, 120);
		assert.deepEqual(result.progress.filter((p) => p.step === 'notes').map((p) => p.done), [50, 100, 120]);
	});
});

describe('front matter', () => {
	it('reads what other apps write', () => {
		const { meta, body } = app.readFrontMatter([
			'---', 'Title: "Plan: B"', "author: 'It''s me'", 'tags:', '  - home', '  - "two words"', 'aliases: []', 'inline: [a, "b, c", d]',
			'created: 2021-05-03 10:00:00Z # when', 'nested:', '  key: value', 'url: https://example.com/#top', '---', '', '# Heading',
		].join('\r\n'));
		assert.deepEqual(meta, {
			title: 'Plan: B', author: "It's me", tags: ['home', 'two words'], aliases: [], inline: ['a', 'b, c', 'd'],
			created: '2021-05-03 10:00:00Z', nested: '', url: 'https://example.com/#top',
		});
		assert.equal(body, '# Heading');
		assert.equal(app.frontMatterDate(meta.created), Date.UTC(2021, 4, 3, 10));
		assert.deepEqual(app.frontMatterList('home, two words'), ['home', 'two words']);
	});

	it('leaves a file alone when it only starts with a line across the page', () => {
		for (const text of ['---\njust a rule above\n\nand text', '---\n\nText\n\n---\n\nMore', 'no rule: at all', '']) {
			assert.deepEqual(app.readFrontMatter(text), { meta: {}, body: text });
		}
	});

	it('reads back what it wrote, whatever the text', () => {
		for (const value of ['plain', 'true', '2021', 'a: b', '"quoted"', '- dash', '#tag', ' spaced ', 'C:\\x', 'line\nbreak', '[x]', 'ünï 日本', "it's", '3.5', 'null', 'a #b']) {
			const { meta } = app.readFrontMatter(`${app.writeFrontMatter({ title: value, tags: [value, 'x'] })}\nbody`);
			assert.deepEqual(meta, { title: value, tags: [value, 'x'] });
		}
	});
});

describe('file names', () => {
	it('are safe on every system', () => {
		assert.equal(app.safeFileName('What? "Yes": a/b\\c|d*'), 'What_ _Yes__ a_b_c_d_');
		assert.equal(app.safeFileName('...hidden'), '_hidden');
		assert.equal(app.safeFileName('ends with dots...  '), 'ends with dots');
		assert.equal(app.safeFileName('nul'), 'nul_');
		assert.equal(app.safeFileName('   '), 'Untitled');
		assert.equal(app.safeFileName('😀'.repeat(200)).length, 200, 'cut between emoji, never through one');
	});
});
