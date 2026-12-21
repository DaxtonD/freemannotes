'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Notes arriving on a device that has never had them.
//
// December 2026: 1,343 Google Keep notes took seven minutes to appear after an import, a live
// connection each, while the grid drew every one of them (1,057 archived) as a grey card and then
// resized or removed them one by one. These are the rules that replaced that: ask in bulk, what's on
// screen first; don't draw a note until we know what it is; never push down what's already there.
// ─────────────────────────────────────────────────────────────────────────────

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Y = require('yjs');
const { encodeAnswer, readNoteStates } = require('../server/noteStates.js');
const { bundleClient } = require('../scripts/testing/bundleClient.cjs');

const app = bundleClient(`
	export { FirstLoadQueue } from './src/core/firstLoadQueue';
	export { decodeNoteStates } from './src/core/noteStatesApi';
	export { RequestError } from './src/core/patientFetch';
	export { findHeldNotes } from './src/components/NoteGrid/findHeldNotes';
	export { fitNotesToBudget } from './src/core/workspaceRenderSnapshot';
`);

const settle = () => new Promise((resolve) => setImmediate(resolve));

function makeQueue({ wantedFirst = [] } = {}) {
	const requests = [];
	const got = [];
	const refused = [];
	const rank = (id) => (wantedFirst.includes(id) ? wantedFirst.indexOf(id) : wantedFirst.length);
	const queue = new app.FirstLoadQueue({
		load: (ids, signal) => new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(new Error('aborted')));
			requests.push({ ids: [...ids], signal, answer: (later = []) => resolve({ states: new Map(ids.filter((id) => !later.includes(id)).map((id) => [id, new Uint8Array([1])])), later }), fail: reject });
		}),
		compare: (left, right) => rank(left) - rank(right),
		onAnswers: (answers) => got.push(...answers.map((answer) => answer.roomName)),
		onRefused: (ids) => refused.push(...ids),
		onChange: () => {},
	});
	return { queue, requests, got, refused };
}
const ids = (count, prefix = 'n') => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

describe('asking for notes in bulk', () => {
	it('gets 1,343 notes in 15 requests, two at a time, and every note once', async () => {
		const { queue, requests, got } = makeQueue();
		queue.setEnabled(true);
		for (const id of ids(1343)) queue.add(id);
		let answered = 0;
		while (answered < requests.length) {
			assert.ok(requests.length - answered <= 2, 'never more than two in the air');
			requests[answered].answer();
			answered += 1;
			await settle();
		}
		assert.equal(got.length, 1343);
		assert.equal(new Set(got).size, 1343);
		assert.ok(requests.length <= 16, `${requests.length} requests`);
	});

	it('asks for what is on screen first, and the rest in the order of the grid', async () => {
		const { queue, requests } = makeQueue({ wantedFirst: ['n250', 'n251'] });
		for (const id of ids(300)) queue.add(id);
		queue.setEnabled(true);
		assert.deepEqual(requests[0].ids.slice(0, 4), ['n250', 'n251', 'n0', 'n1']);
	});

	it('waits for sign-in, and asks again for what did not fit', async () => {
		const { queue, requests, got } = makeQueue();
		for (const id of ids(3)) queue.add(id);
		assert.equal(requests.length, 0);
		assert.equal(queue.running, false);
		queue.setEnabled(true);
		requests[0].answer(['n2']);
		await settle();
		assert.deepEqual(got, ['n0', 'n1']);
		assert.equal(queue.has('n2'), true);
		assert.deepEqual(requests[1].ids, ['n2']);
	});

	it('keeps everything through a dropped connection, and says it is not getting anywhere', async () => {
		const { queue, requests, got } = makeQueue();
		queue.setEnabled(true);
		queue.add('n0');
		requests[0].fail(new TypeError('Failed to fetch'));
		await settle();
		assert.equal(queue.running, false);
		assert.equal(queue.has('n0'), true);
		queue.retryNow();
		requests[1].answer();
		await settle();
		assert.deepEqual(got, ['n0']);
		assert.equal(queue.running, true);
	});

	it('hands everything back when the server does not do this', async () => {
		const { queue, requests, refused } = makeQueue();
		queue.setEnabled(true);
		for (const id of ids(3)) queue.add(id);
		requests[0].fail(new app.RequestError(404));
		await settle();
		assert.deepEqual(refused, ['n0', 'n1', 'n2']);
		assert.equal(queue.add('n9'), false);
	});

	it('ignores an answer it stopped waiting for', async () => {
		const { queue, requests, got } = makeQueue();
		queue.setEnabled(true);
		queue.add('n0');
		queue.clear();
		assert.equal(requests[0].signal.aborted, true);
		await settle();
		assert.deepEqual(got, []);
		assert.equal(queue.running, true, 'being cancelled is not a failure');
	});
});

describe('the server side of it', () => {
	const ME = 'me';
	const HOME = '11111111-1111-4111-8111-111111111111';
	const THEIRS = '22222222-2222-4222-8222-222222222222';
	const stateOf = (title) => { const doc = new Y.Doc(); doc.getText('title').insert(0, title); return Buffer.from(Y.encodeStateAsUpdate(doc)); };
	const titleOf = (state) => { const doc = new Y.Doc(); Y.applyUpdate(doc, state); return doc.getText('title').toString(); };

	function makeServer(rows, shares = []) {
		return {
			workspaceMember: { findFirst: async ({ where }) => (where.workspaceId === HOME && where.userId === ME ? { role: 'VIEWER' } : null) },
			noteCollaborator: { findMany: async ({ where }) => shares.filter((share) => where.docId.in.includes(share.docId) && share.userId === where.userId && share.revokedAt === where.revokedAt) },
			document: { findMany: async ({ where }) => rows.filter((row) => where.docId.in.includes(row.docId)).reverse() },
		};
	}

	it('sends your notes and the ones shared with you, and says nothing about anyone else\'s', async () => {
		const rows = [
			{ docId: `${HOME}:a`, workspaceId: HOME, state: stateOf('mine') },
			{ docId: `${THEIRS}:shared`, workspaceId: THEIRS, state: stateOf('shared with me') },
			{ docId: `${THEIRS}:taken-back`, workspaceId: THEIRS, state: stateOf('not any more') },
			{ docId: `${THEIRS}:private`, workspaceId: THEIRS, state: stateOf('private') },
			{ docId: `${HOME}:wrong`, workspaceId: THEIRS, state: stateOf('filed under the wrong workspace') },
		];
		const shares = [
			{ docId: `${THEIRS}:shared`, userId: ME, revokedAt: null },
			{ docId: `${THEIRS}:taken-back`, userId: ME, revokedAt: new Date() },
			{ docId: `${THEIRS}:private`, userId: 'somebody else', revokedAt: null },
		];
		const asked = [...rows.map((row) => row.docId), `${HOME}:missing`, 'markup:x', 'nonsense'];
		const answer = await readNoteStates({ prisma: makeServer(rows, shares), userId: ME, docIds: asked });
		const read = app.decodeNoteStates(new Uint8Array(encodeAnswer(answer)));
		assert.deepEqual([...read.states.keys()], [`${HOME}:a`, `${THEIRS}:shared`]);
		assert.equal(titleOf(read.states.get(`${THEIRS}:shared`)), 'shared with me');
		assert.deepEqual(read.later, []);
	});

	it('includes what somebody is typing right now', async () => {
		const row = { docId: `${HOME}:a`, workspaceId: HOME, state: stateOf('saved') };
		const live = new Y.Doc();
		Y.applyUpdate(live, row.state);
		live.getText('title').insert(5, ' and live');
		const persistence = { readLiveDocState: (id) => (id === row.docId ? Y.encodeStateAsUpdate(live) : null) };
		const { notes } = await readNoteStates({ prisma: makeServer([row]), persistence, userId: ME, docIds: [row.docId] });
		assert.equal(titleOf(notes[0].state), 'saved and live');
	});

	it('stops when the answer is big enough, but always sends at least one', async () => {
		const rows = ids(5).map((id) => ({ docId: `${HOME}:${id}`, workspaceId: HOME, state: stateOf('x'.repeat(1000)) }));
		const { notes, later } = await readNoteStates({ prisma: makeServer(rows), userId: ME, docIds: rows.map((row) => row.docId), maxBytes: 10 });
		assert.equal(notes.length, 1);
		assert.deepEqual(later, rows.slice(1).map((row) => row.docId));
	});
});

describe('which notes the grid leaves out', () => {
	const hold = (input) => [...app.findHeldNotes({
		orderedIds: ['a', 'b', 'c', 'd'], settled: new Set(), importing: new Set(), topDown: true,
		isKnown: () => true, wasHereBefore: () => false, isArriving: () => true, ...input,
	})];

	it('draws what it knows', () => assert.deepEqual(hold({}), []));
	it('grows from the top down', () => assert.deepEqual(hold({ isKnown: (id) => id !== 'b' }), ['b', 'c', 'd']));
	it('only leaves out the missing ones when sorted some other way', () => assert.deepEqual(hold({ isKnown: (id) => id !== 'b', topDown: false }), ['b']));
	it('never takes away a note that is already there', () => {
		assert.deepEqual(hold({ isKnown: (id) => id !== 'a', settled: new Set(['b', 'c', 'd']) }), ['a']);
		assert.deepEqual(hold({ isKnown: (id) => id !== 'a', wasHereBefore: (id) => id !== 'a' }), ['a']);
	});
	it('does not wait for a note that is not coming', () => assert.deepEqual(hold({ isKnown: () => false, isArriving: () => false }), []));
	it('brings an import in all at once, and leaves the rest alone', () => assert.deepEqual(hold({ importing: new Set(['a', 'b']) }), ['a', 'b']));
});

describe('the saved snapshot', () => {
	const note = (id, extra) => ({ id, title: 'x'.repeat(100), archived: false, trashed: false, ...extra });

	it('keeps a big workspace within its budget, and remembers what is hidden', () => {
		const notes = [...ids(50, 'old').map((id) => note(id, { archived: true })), note('bin', { trashed: true }), ...ids(5).map((id) => note(id))];
		const fitted = app.fitNotesToBudget(notes, 1200);
		assert.deepEqual(fitted.notes.slice(0, 5).map((entry) => entry.id), ids(5), 'what the grid draws goes first');
		assert.equal(fitted.notes.length + fitted.archivedIds.length + fitted.trashedIds.length, 56);
		assert.deepEqual(fitted.trashedIds, ['bin']);
		assert.ok(JSON.stringify(fitted.notes).length <= 1300);
	});

	it('keeps pinned notes even when a big import pushed them to the back', () => {
		// New notes go in at the FRONT of the stored order, so an import buries old pinned notes at
		// the end. The grid draws them at the top, so they have to survive the budget, or every
		// cold start draws the grid without them and pops them in above it later.
		const notes = [...ids(40, 'imported').map((id) => note(id)), note('pinned-old', { isPinned: true })];
		const fitted = app.fitNotesToBudget(notes, 1200);
		assert.equal(fitted.notes[0].id, 'pinned-old');
		assert.ok(fitted.notes.length < notes.length, 'the budget still bites');
	});

	it('a pinned note that is archived or trashed gets no special treatment', () => {
		const notes = [...ids(40, 'live').map((id) => note(id)), note('pinned-binned', { isPinned: true, trashed: true })];
		const fitted = app.fitNotesToBudget(notes, 1200);
		assert.ok(!fitted.notes.some((entry) => entry.id === 'pinned-binned'));
		assert.deepEqual(fitted.trashedIds, ['pinned-binned']);
	});

	it('keeps a normal workspace whole', () => {
		assert.deepEqual(app.fitNotesToBudget(ids(90).map((id) => note(id))).archivedIds, []);
	});
});
