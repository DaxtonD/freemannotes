'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Importing, the server's half: labels that stay put while a tab is open, requests sent twice,
// imports run twice, and undo.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { ME, WS, makeWorld } = require('../scripts/testing/importWorld.cjs');
const { importBatch, listImports, markFilesQueued, prepareImport, undoImport } = require('../server/workspaceImport.js');

const IMPORT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const IMPORT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function noteState(title, metadata = {}) {
	const doc = new Y.Doc();
	doc.getText('title').insert(0, title);
	for (const [key, value] of Object.entries({ type: 'text', trashed: false, ...metadata })) doc.getMap('metadata').set(key, value);
	return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
}
const names = (doc, array) => doc.getArray(array).toArray().map((row) => row.get('name'));
const prepare = (world, extra = {}) => prepareImport(world.context({ importId: IMPORT_A, workspaceId: WS, source: 'keep', ...extra }));
const batch = (world, notes, importId = IMPORT_A) => importBatch(world.context({ importId, notes }));

describe('labels and collections', () => {
	it('are made once, found again by name, and come back in the order asked', async () => {
		const world = makeWorld();
		const first = await prepare(world, { labels: ['Home', 'Work', 'home'], collections: [['House', 'Garden'], ['House'], ['garden']] });
		assert.equal(first.labelIds[0], first.labelIds[2]);
		assert.deepEqual(names(world.read(`${WS}:__labels_registry__`), 'labels'), ['Home', 'Work']);
		const rows = world.read(`${WS}:__collections_registry__`).getArray('collections').toArray();
		assert.deepEqual(rows.map((row) => [row.get('name'), row.get('parentId')]), [['House', null], ['Garden', first.collectionIds[1]], ['garden', null]]);
		const again = await prepare(world, { labels: ['WORK'], collections: [['house', 'GARDEN']] });
		assert.equal(again.labelIds[0], first.labelIds[1]);
		assert.equal(again.collectionIds[0], first.collectionIds[0]);
		assert.equal(world.imports.get(IMPORT_A).createdLabelIds.length, 2);
	});

	it('reach a tab that has the list open, and survive that tab saving', async () => {
		const world = makeWorld();
		const open = new Y.Doc();
		const mine = new Y.Map([['id', 'l-mine'], ['name', 'Typed just now']]);
		open.getArray('labels').push([mine]);
		world.live.set(`${WS}:__labels_registry__`, open);
		await prepare(world, { labels: ['Home'] });
		assert.deepEqual(names(open, 'labels'), ['Typed just now', 'Home']);
		assert.deepEqual(names(world.read(`${WS}:__labels_registry__`), 'labels'), ['Typed just now', 'Home']);
	});

	it('are not lost, and not doubled, when somebody else saves at the same moment', async () => {
		const world = makeWorld();
		const id = `${WS}:__labels_registry__`;
		const start = new Y.Doc();
		start.getArray('labels').push([new Y.Map([['id', 'l-1'], ['name', 'First']])]);
		world.save(id, start);
		let interruptions = 2;
		world.hooks.beforeSave = () => {
			if (interruptions === 0) return;
			interruptions -= 1;
			const other = world.read(id);
			other.getArray('labels').push([new Y.Map([['id', `l-other-${interruptions}`], ['name', `Other ${interruptions}`]])]);
			world.save(id, other);
		};
		await prepare(world, { labels: ['Home'] });
		assert.deepEqual(names(world.read(id), 'labels').sort(), ['First', 'Home', 'Other 0', 'Other 1']);
	});

	it('several at once in one room all land', async () => {
		const world = makeWorld();
		await Promise.all(Array.from({ length: 12 }, (_, i) => world.writer.changeRoom(`${WS}:x`, WS, (doc) => { doc.getMap('m').set(`k${i}`, i); })));
		assert.equal(world.read(`${WS}:x`).getMap('m').size, 12);
	});
});

describe('notes', () => {
	it('arrive in order, at the top of the list, including in an open tab', async () => {
		const world = makeWorld();
		const open = new Y.Doc();
		open.getArray('noteOrder').push(['old']);
		world.live.set(`${WS}:__notes_registry__`, open);
		await prepare(world);
		// The browser sends the last batch first, so each lands above the one before it.
		await batch(world, [{ noteId: 'n3', sourceKey: 'c', title: '', state: noteState('C') }]);
		const result = await batch(world, [{ noteId: 'n1', sourceKey: 'a', state: noteState('A') }, { noteId: 'n2', sourceKey: 'b', state: noteState('B') }]);
		assert.deepEqual(result, { savedNoteIds: ['n1', 'n2'], errors: [] });
		assert.deepEqual(open.getArray('noteOrder').toArray(), ['n1', 'n2', 'n3', 'old']);
		assert.equal(world.read(`${WS}:n1`).getText('title').toString(), 'A');
	});

	it('slot in among the notes already there by date, not all on top', async () => {
		// Reported December 2026: after a Keep import, a Keep note from August sat above the note
		// written in Freeman on October 1st, because every import went in at the very top.
		const world = makeWorld();
		const day = (n) => Date.UTC(2026, 0, 1) + n * 86_400_000;
		const existing = (id, createdAt) => {
			const doc = new Y.Doc();
			Y.applyUpdate(doc, Buffer.from(noteState(id, { createdAt }), 'base64'));
			world.save(`${WS}:${id}`, doc);
		};
		existing('oct', day(273));
		existing('jun', day(160));
		const registry = new Y.Doc();
		// A note made seconds ago, not saved yet: no date known, so nothing may be put above it.
		registry.getArray('noteOrder').push(['fresh', 'oct', 'jun']);
		world.save(`${WS}:__notes_registry__`, registry);
		await prepare(world, { importId: IMPORT_B });
		// Sent in an awkward order on purpose: placing by date must not care.
		await batch(world, [{ noteId: 'jan', sourceKey: 'j', state: noteState('J', { createdAt: day(5) }) }], IMPORT_B);
		await batch(world, [
			{ noteId: 'aug', sourceKey: 'a', state: noteState('A', { createdAt: day(215) }) },
			{ noteId: 'nov', sourceKey: 'n', state: noteState('N', { createdAt: day(310) }) },
		], IMPORT_B);
		assert.deepEqual(
			world.read(`${WS}:__notes_registry__`).getArray('noteOrder').toArray(),
			['fresh', 'nov', 'oct', 'aug', 'jun', 'jan'],
		);
	});

	it('reads an older note whose date was stored as text', async () => {
		const { placeByDate } = require('../server/workspaceImport.js');
		const dates = new Map([['old', Date.parse('2026-03-01T00:00:00Z')]]);
		assert.deepEqual(
			placeByDate(['old'], (id) => dates.get(id) ?? null, [{ noteId: 'new', createdAt: Date.parse('2026-04-01T00:00:00Z') }]),
			[[0, 'new']],
		);
	});

	it('are never written over when a request is sent twice', async () => {
		const world = makeWorld();
		await prepare(world);
		const note = { noteId: 'n1', sourceKey: 'a', state: noteState('As imported') };
		await batch(world, [note]);
		const edited = world.read(`${WS}:n1`);
		edited.getText('title').insert(0, 'Edited. ');
		world.save(`${WS}:n1`, edited);
		assert.deepEqual((await batch(world, [note])).savedNoteIds, ['n1']);
		assert.equal(world.read(`${WS}:n1`).getText('title').toString(), 'Edited. As imported');
		assert.deepEqual(world.read(`${WS}:__notes_registry__`).getArray('noteOrder').toArray(), ['n1']);
	});

	it('one bad note does not take the others with it', async () => {
		const world = makeWorld();
		await prepare(world);
		const result = await batch(world, [
			{ noteId: 'good', sourceKey: 'a', state: noteState('Good') },
			{ noteId: 'bad', sourceKey: 'b', state: 'bm90IHlqcw==' },
			{ noteId: '../../etc', sourceKey: 'c', state: noteState('x') },
			{ noteId: '__notes_registry__', sourceKey: 'd', state: noteState('x') },
		]);
		assert.deepEqual(result.savedNoteIds, ['good']);
		assert.deepEqual(result.errors.map((error) => error.noteId), ['bad', '../../etc', '__notes_registry__']);
	});

	it('belong to the person importing', async () => {
		const world = makeWorld();
		await prepare(world);
		await assert.rejects(importBatch({ ...world.context({ importId: IMPORT_A, notes: [{}] }), userId: 'somebody-else' }), /No such import/);
		await assert.rejects(undoImport({ ...world.context({ importId: IMPORT_A }), userId: 'somebody-else' }), /No such import/);
	});
});

describe('importing the same thing again', () => {
	it('says what is here already, and which of it still needs its photos', async () => {
		const world = makeWorld();
		await prepare(world);
		await batch(world, [
			{ noteId: 'n1', sourceKey: 'a', state: noteState('A'), hasFiles: true },
			{ noteId: 'n2', sourceKey: 'b', state: noteState('B'), hasFiles: true },
			{ noteId: 'n3', sourceKey: 'c', state: noteState('C') },
		]);
		await markFilesQueued(world.context({ importId: IMPORT_A, noteIds: ['n1'] }));
		const trashed = world.read(`${WS}:n3`);
		trashed.getMap('metadata').set('trashed', true);
		world.save(`${WS}:n3`, trashed);
		const { existing } = await prepare(world, { importId: IMPORT_B, sourceKeys: ['a', 'b', 'c', 'new', '__proto__'] });
		assert.deepEqual(existing, [
			{ sourceKey: 'a', noteId: 'n1', filesPending: false },
			{ sourceKey: 'b', noteId: 'n2', filesPending: true },
		], 'a note in the trash gets imported again');
	});
});

describe('undo', () => {
	it('moves the notes to the trash and removes only what nobody else uses', async () => {
		const world = makeWorld();
		const made = await prepare(world, { labels: ['Only here', 'Used elsewhere'], collections: [['Empty'], ['Kept', 'Inner']] });
		const [onlyHere, elsewhere] = made.labelIds;
		await batch(world, [{ noteId: 'n1', sourceKey: 'a', state: noteState('A', { labelIds: [onlyHere, elsewhere], collectionId: made.collectionIds[0] }) }]);
		const mine = new Y.Doc();
		mine.getMap('metadata').set('type', 'text');
		mine.getMap('metadata').set('labelIds', [elsewhere]);
		mine.getMap('metadata').set('collectionId', made.collectionIds[1]);
		world.save(`${WS}:mine`, mine);

		assert.deepEqual(await undoImport(world.context({ importId: IMPORT_A })), { remaining: 0 });
		const meta = world.read(`${WS}:n1`).getMap('metadata');
		assert.equal(meta.get('trashed'), true);
		assert.equal(meta.get('trashedByUserId'), ME);
		assert.equal(world.read(`${WS}:mine`).getMap('metadata').get('trashed'), undefined);
		assert.deepEqual(names(world.read(`${WS}:__labels_registry__`), 'labels'), ['Used elsewhere']);
		assert.deepEqual(names(world.read(`${WS}:__collections_registry__`), 'collections'), ['Kept', 'Inner'], 'a collection that still holds one in use stays');
		const { imports } = await listImports(world.context({}));
		assert.ok(imports[0].undoneAt);
		await assert.rejects(batch(world, [{ noteId: 'late', sourceKey: 'z', state: noteState('late') }]), /undone/);
	});

	it('works through a big import in pieces', async () => {
		const world = makeWorld();
		await prepare(world);
		for (let i = 0; i < 250; i += 25) await batch(world, Array.from({ length: 25 }, (_, n) => ({ noteId: `n${i + n}`, sourceKey: `${i + n}`, state: noteState(`N${i + n}`) })));
		const left = [];
		for (;;) {
			const { remaining } = await undoImport(world.context({ importId: IMPORT_A }));
			left.push(remaining);
			if (remaining === 0) break;
		}
		assert.deepEqual(left, [150, 50, 0]);
	});
});
