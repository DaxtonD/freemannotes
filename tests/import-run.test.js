'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// A whole import, from the files somebody picked to the notes in the database, with the real code at
// both ends. Then the parts that only matter when something goes wrong half way.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { ME, WS, makeWorld } = require('../scripts/testing/importWorld.cjs');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');
const { ImportError, importBatch, markFilesQueued, prepareImport, undoImport } = require('../server/workspaceImport.js');

const app = bundleClient(`
	export { parseImport } from './src/core/import/parseImport';
	export { runImport } from './src/core/import/runImport';
	export { undoImport } from './src/core/import/importApi';
	export { readNoteFromDoc } from './src/core/noteModel';
	export { noteBodyToMarkdown } from './src/core/export/noteFile';
	export { readChecklist } from './src/core/import/platforms/markdownNote';
`);

const USEC = Date.UTC(2021, 4, 3) * 1000;
const keepFile = (name, extra) => ({ path: `Keep/${name}.json`, file: new File([JSON.stringify({ title: name, isTrashed: false, isArchived: false, createdTimestampUsec: USEC, userEditedTimestampUsec: USEC, ...extra })], `${name}.json`) });
const photo = (name) => ({ path: `Keep/${name}`, file: new File(['photo'], name) });

function makeApp() {
	const world = makeWorld();
	const queued = [];
	const prefs = { colors: [], pins: [] };
	let ids = 0;
	const state = { colorCount: 0, dieBeforeFilesAreMarked: false, loseAnswerOnce: '' };
	const steps = { '/api/import/prepare': prepareImport, '/api/import/batch': importBatch, '/api/import/files-queued': markFilesQueued, '/api/import/undo': undoImport };
	const requests = [];
	globalThis.fetch = async (url, init) => {
		requests.push(url);
		if (url === '/api/import/files-queued' && state.dieBeforeFilesAreMarked) return Response.json({ error: 'gone' }, { status: 410 });
		try {
			const answer = await steps[url](world.context(JSON.parse(init.body)));
			if (state.loseAnswerOnce === url) { state.loseAnswerOnce = ''; throw new TypeError('Failed to fetch'); }
			return Response.json(answer);
		} catch (error) {
			if (error instanceof ImportError) return Response.json({ error: error.message }, { status: error.status });
			throw error;
		}
	};
	const services = {
		newId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(ids += 1).padStart(12, '0')}`,
		createWorkspace: async () => WS,
		queueFiles: async ({ docId, files }) => { queued.push(...files.map((item) => `${docId.split(':')[1]} ${item.name}`)); return { queued: files.length, leftOut: [] }; },
		savePreferences: ({ colors, pinnedDocIds }) => { prefs.colors.push(...colors); prefs.pins.push(...pinnedDocIds); },
		colorCount: () => state.colorCount,
	};
	const run = async (picked, extra = {}) => app.runImport({ parsed: await app.parseImport(picked), target: { kind: 'existing', workspaceId: WS }, userId: ME, deviceId: 'device', ...extra }, services);
	const order = () => world.read(`${WS}:__notes_registry__`).getArray('noteOrder').toArray();
	const note = (noteId) => app.readNoteFromDoc(world.read(`${WS}:${noteId}`), noteId);
	return { world, queued, prefs, state, requests, run, order, note };
}

describe('an import', () => {
	it('arrives with its labels attached, its photos queued and its dates kept', async () => {
		const test = makeApp();
		const result = await test.run([
			keepFile('Shopping', { textContent: 'Milk\nEggs', labels: [{ name: 'Home' }], attachments: [{ filePath: 'a.jpg' }], color: 'GREEN', isPinned: true }),
			keepFile('Old', { isArchived: true, createdTimestampUsec: USEC + 1e6, userEditedTimestampUsec: USEC + 2e6, listContent: [{ text: 'One', isChecked: true }, { text: 'Two' }], labels: [{ name: 'home' }] }),
			photo('a.jpg'),
		]);
		assert.deepEqual([result.saved, result.alreadyHere, result.failed, result.filesQueued], [2, 0, [], 1]);
		const notes = test.order().map(test.note);
		assert.deepEqual(notes.map((note) => note.title), ['Old', 'Shopping'], 'last edited first');
		const [old, shopping] = notes;
		const labels = test.world.read(`${WS}:__labels_registry__`).getArray('labels').toArray();
		assert.deepEqual(labels.map((label) => label.get('name')), ['home'], 'Home and home are one label, spelled as in the latest note');
		assert.deepEqual(shopping.labelIds, [labels[0].get('id')]);
		assert.deepEqual(old.labelIds, shopping.labelIds);
		assert.equal(shopping.content, 'Milk\nEggs');
		assert.deepEqual([shopping.createdAt, shopping.archived, old.archived, old.updatedAt], [USEC / 1000, false, true, USEC / 1000 + 2000]);
		assert.deepEqual(old.items.map((item) => [item.text, item.completed, item.completed && item.completedAt]), [['One', true, USEC / 1000 + 2000], ['Two', false, false]]);
		assert.deepEqual(test.queued, [`${shopping.id} a.jpg`]);
		assert.deepEqual(test.prefs, { colors: [{ noteId: shopping.id, color: 'green' }], pins: [`${WS}:${shopping.id}`] });
		assert.equal(shopping.colorToken, null, 'a colour is personal, so it stays out of the shared note');
	});

	it('keeps the order of a big one, batch after batch: newest made first', async () => {
		// By when each note was MADE, not last edited, because that's how Freeman places its own
		// notes (a new one goes on top, editing doesn't move it) and the two have to slot together.
		const test = makeApp();
		const progress = [];
		const picked = Array.from({ length: 60 }, (_, i) => keepFile(`n${String(i).padStart(2, '0')}`, { textContent: 'x', createdTimestampUsec: USEC - i * 1e6, userEditedTimestampUsec: USEC + i * 1e6 }));
		await test.run(picked, { onProgress: (step) => progress.push(step.done) });
		assert.deepEqual(test.order().map((id) => test.note(id).title), picked.map((item) => item.file.name.replace('.json', '')));
		assert.deepEqual(progress, [0, 25, 50, 60]);
	});

	it('can label every note with where it came from, alongside the labels it brought', async () => {
		const test = makeApp();
		await test.run(
			[keepFile('Shopping', { textContent: 'x', labels: [{ name: 'Home' }] }), keepFile('Ideas', { textContent: 'y' })],
			{ target: { kind: 'existing', workspaceId: WS, sourceLabel: '  From Google Keep ' } },
		);
		const labels = test.world.read(`${WS}:__labels_registry__`).getArray('labels').toArray();
		const idOf = (name) => labels.find((row) => row.get('name') === name)?.get('id');
		assert.ok(idOf('From Google Keep'), 'the label is made, trimmed');
		for (const id of test.order()) assert.ok(test.note(id).labelIds.includes(idOf('From Google Keep')));
		const shopping = test.order().map(test.note).find((note) => note.title === 'Shopping');
		assert.ok(shopping.labelIds.includes(idOf('Home')), 'and keeps its own');
	});

	it('puts colours in the notes when there would be too many for preferences', async () => {
		const test = makeApp();
		test.state.colorCount = 900;
		await test.run([keepFile('a', { textContent: 'x', color: 'RED' })]);
		assert.deepEqual(test.prefs.colors, []);
		assert.equal(test.note(test.order()[0]).colorToken, 'red');
	});
});

describe('importing twice', () => {
	const picked = () => [keepFile('One', { textContent: 'x', attachments: [{ filePath: 'a.jpg' }] }), keepFile('Two', { textContent: 'y', createdTimestampUsec: USEC + 1 }), photo('a.jpg')];

	it('the source label goes on new notes only, and is not made when nothing is new', async () => {
		const test = makeApp();
		await test.run(picked());
		const labelNames = () => (test.world.rows.has(`${WS}:__labels_registry__`) ? test.world.read(`${WS}:__labels_registry__`).getArray('labels').toArray().map((row) => row.get('name')) : []);
		const nothingNew = await test.run(picked(), { target: { kind: 'existing', workspaceId: WS, sourceLabel: 'Keep' } });
		assert.equal(nothingNew.saved, 0);
		assert.deepEqual(labelNames(), [], 'a label on nothing is not made');

		await test.run([...picked(), keepFile('Three', { textContent: 'z', createdTimestampUsec: USEC + 2 })], { target: { kind: 'existing', workspaceId: WS, sourceLabel: 'Keep' } });
		const keepId = test.world.read(`${WS}:__labels_registry__`).getArray('labels').toArray().find((row) => row.get('name') === 'Keep').get('id');
		const labelled = test.order().map(test.note).filter((note) => note.labelIds.includes(keepId)).map((note) => note.title);
		assert.deepEqual(labelled, ['Three'], 'notes that were here already are left alone');
	});

	it('adds only what is new', async () => {
		const test = makeApp();
		await test.run(picked());
		const result = await test.run([...picked(), keepFile('Three', { textContent: 'z', createdTimestampUsec: USEC + 2 })]);
		assert.deepEqual([result.saved, result.alreadyHere, result.filesQueued], [1, 2, 0]);
		assert.equal(test.order().length, 3);
		assert.equal(test.queued.length, 1, 'the photo is not added a second time');
	});

	it('finishes the photos of an import that was cut off', async () => {
		const test = makeApp();
		test.state.dieBeforeFilesAreMarked = true;
		await assert.rejects(test.run(picked()), /gone/);
		test.queued.length = 0;
		test.state.dieBeforeFilesAreMarked = false;
		const result = await test.run(picked());
		assert.equal(result.alreadyHere, 2);
		assert.equal(test.queued.length, 1);
		assert.ok(test.order().includes(test.queued[0].split(' ')[0]), 'for the note that is already there');
	});

	it('does not double anything when an answer gets lost on the way back', async () => {
		const test = makeApp();
		test.state.loseAnswerOnce = '/api/import/batch';
		const result = await test.run(picked());
		assert.equal(result.saved, 2);
		assert.equal(test.order().length, 2);
		assert.equal(test.requests.filter((url) => url === '/api/import/batch').length, 2);
	});

	it('points new links at the notes that are here already', async () => {
		const test = makeApp();
		const md = (name, content) => ({ path: `v/${name}.md`, file: new File([content], `${name}.md`) });
		await test.run([md('Garden', 'soil')]);
		const garden = test.order()[0];
		await test.run([md('Garden', 'soil'), md('Home', 'see [[Garden]]')]);
		const home = test.world.read(`${WS}:${test.order()[0]}`);
		const { prosemirrorToYXmlFragment: _unused, yXmlFragmentToProsemirrorJSON } = require('y-prosemirror');
		assert.match(JSON.stringify(yXmlFragmentToProsemirrorJSON(home.getXmlFragment('contentRich'))), new RegExp(`"id":"${garden}"`));
	});
});

describe('undoing it', () => {
	it('puts the notes in the trash, and they can be imported again', async () => {
		const test = makeApp();
		const picked = () => [keepFile('One', { textContent: 'x', labels: [{ name: 'Home' }] })];
		const first = await test.run(picked());
		await app.undoImport(first.importId);
		const [id] = test.order();
		assert.equal(test.note(id).trashed, true);
		assert.equal(test.world.read(`${WS}:__labels_registry__`).getArray('labels').length, 0);
		const again = await test.run(picked());
		assert.deepEqual([again.saved, again.alreadyHere], [1, 0]);
	});
});

describe('our own export', () => {
	it('comes back as the same note', async () => {
		const test = makeApp();
		const exported = ['---', 'title: Garden plan', 'created: 2021-05-03T10:00:00.000Z', 'updated: 2021-05-04T10:00:00.000Z', 'tags:', '  - House', 'color: green', 'pinned: true', 'archived: true', '---', '', '# Garden plan', '', 'Plant **tomatoes**  ', '<u>soon</u>', '', '![beach](../attachments/Garden%20plan/beach.webp)', ''].join('\n');
		await test.run([
			{ path: 'Home/House/Garden plan.md', file: new File([exported], 'Garden plan.md') },
			{ path: 'Home/attachments/Garden plan/beach.webp', file: new File(['x'], 'beach.webp') },
		]);
		const [id] = test.order();
		const note = test.note(id);
		assert.deepEqual([note.title, note.archived, new Date(note.updatedAt).toISOString()], ['Garden plan', true, '2021-05-04T10:00:00.000Z']);
		assert.equal(app.noteBodyToMarkdown(test.world.read(`${WS}:${id}`)), 'Plant **tomatoes**  \n<u>soon</u>');
		assert.deepEqual(test.prefs, { colors: [{ noteId: id, color: 'green' }], pins: [`${WS}:${id}`] });
		assert.deepEqual(test.queued, [`${id} beach.webp`]);
		const [house] = test.world.read(`${WS}:__collections_registry__`).getArray('collections').toArray();
		assert.deepEqual([house.get('name'), note.collectionId], ['House', house.get('id')]);
	});
});
