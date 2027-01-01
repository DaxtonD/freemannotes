const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const Y = require('yjs');
const {
	checkAttachedDrawingTarget,
	describeRoomContents,
	judgeRoomNames,
	readRegistryNoteIds,
} = require('../server/attachedDrawingAccess');
const { createNoteShareRouter, splitDocRoomId } = require('../server/noteShareRouter');

// The hole this pins shut: being given ONE note was enough to be given any other room in the
// same workspace through the attached-drawing route, the note registry included, and from the
// registry every note id in the workspace. See server/attachedDrawingAccess.js.

const WS = '11111111-1111-4111-8111-111111111111';
const OTHER_WS = '22222222-2222-4222-8222-222222222222';
const PARENT = `${WS}:aaaaaaaa-0000-4000-8000-000000000001`;
const DRAWING = `${WS}:aaaaaaaa-0000-4000-8000-000000000002`;
const TEXT_NOTE = `${WS}:aaaaaaaa-0000-4000-8000-000000000003`;
const LISTED_DRAWING = `${WS}:aaaaaaaa-0000-4000-8000-000000000004`;
const UNSAVED_DRAWING = `${WS}:aaaaaaaa-0000-4000-8000-000000000005`;
const REGISTRY = `${WS}:__notes_registry__`;

function noteState(type) {
	const doc = new Y.Doc();
	doc.transact(() => {
		doc.getText('title').insert(0, 'something worth keeping private');
		if (type) doc.getMap('metadata').set('type', type);
	});
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function registryState({ order = [], list = [] }) {
	const doc = new Y.Doc();
	doc.transact(() => {
		doc.getArray('noteOrder').insert(0, order);
		doc.getArray('notesList').insert(0, list.map((id) => {
			const row = new Y.Map();
			row.set('id', id);
			return row;
		}));
	});
	return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function noteIdOf(docId) {
	return splitDocRoomId(docId).sourceNoteId;
}

/** A pretend database: Document rows by docId, plus whatever collaborator rows the test adds. */
function makePrisma({ documents, collaborators = [] }) {
	const upserts = [];
	return {
		upserts,
		document: {
			findUnique: async ({ where }) => documents.get(where.docId) || null,
			create: async ({ data }) => data,
		},
		workspaceMember: { findFirst: async () => null },
		// The route asks whether the workspace is encrypted (server/encryptedWorkspaces.js); here it isn't.
		workspace: { findUnique: async ({ where }) => ({ id: where.id, encrypted: false }) },
		noteCollaborator: {
			findFirst: async ({ where }) => collaborators.find((row) => row.docId === where.docId && row.userId === where.userId && !row.revokedAt) || null,
			findMany: async () => [],
			upsert: async (args) => {
				upserts.push(args);
				return args.create;
			},
		},
		$transaction: async (operations) => Promise.all(operations),
	};
}

function savedDocuments() {
	return new Map([
		[PARENT, { docId: PARENT, workspaceId: WS, state: noteState('text') }],
		[DRAWING, { docId: DRAWING, workspaceId: WS, state: noteState('drawing') }],
		[TEXT_NOTE, { docId: TEXT_NOTE, workspaceId: WS, state: noteState('text') }],
		[LISTED_DRAWING, { docId: LISTED_DRAWING, workspaceId: WS, state: noteState('drawing') }],
		[REGISTRY, {
			docId: REGISTRY,
			workspaceId: WS,
			state: registryState({ order: [noteIdOf(PARENT), noteIdOf(TEXT_NOTE)], list: [noteIdOf(LISTED_DRAWING)] }),
		}],
	]);
}

const parentRoom = splitDocRoomId(PARENT);

test('room names: system rooms, other workspaces, the parent itself and non-note ids are refused before any read', () => {
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(REGISTRY)).ok, false);
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(`${WS}:__labels_registry__`)).ok, false);
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(`${WS}:__collections_registry__`)).ok, false);
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(`${OTHER_WS}:${noteIdOf(DRAWING)}`)).reason, 'other-workspace');
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(PARENT)).reason, 'parent-note');
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(`${WS}:${OTHER_WS}:note`)).reason, 'not-a-note-room');
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(`${WS}:shared-placement:abc`)).reason, 'not-a-note-room');
	assert.equal(judgeRoomNames(parentRoom, null).ok, false);
	assert.equal(judgeRoomNames(parentRoom, splitDocRoomId(DRAWING)).ok, true);
});

test('room contents: empty is empty, a type is read, content without a type is "untyped"', () => {
	assert.equal(describeRoomContents(null), 'empty');
	assert.equal(describeRoomContents(Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()))), 'empty');
	assert.equal(describeRoomContents(noteState('drawing')), 'drawing');
	assert.equal(describeRoomContents(noteState('checklist')), 'checklist');
	assert.equal(describeRoomContents(noteState(null)), 'untyped');
});

test('the registry is read from both noteOrder and notesList', () => {
	const ids = readRegistryNoteIds(registryState({ order: ['a'], list: ['b'] }));
	assert.deepEqual([...ids].sort(), ['a', 'b']);
	assert.equal(readRegistryNoteIds(null).size, 0);
});

test('only a drawing that is not a listed note, or a room nobody has written to, may be handed out', async () => {
	const prisma = makePrisma({ documents: savedDocuments() });
	const check = (docId) => checkAttachedDrawingTarget({ prisma, parentRoom, drawingRoom: splitDocRoomId(docId) });
	assert.deepEqual(await check(DRAWING), { ok: true, empty: false });
	assert.deepEqual(await check(UNSAVED_DRAWING), { ok: true, empty: true });
	assert.equal((await check(TEXT_NOTE)).reason, 'listed-note');
	assert.equal((await check(LISTED_DRAWING)).reason, 'listed-note');
	assert.equal((await check(REGISTRY)).ok, false);
});

test('a text note that has fallen out of the registry is still refused: it is not a drawing', async () => {
	const documents = savedDocuments();
	documents.set(REGISTRY, { docId: REGISTRY, workspaceId: WS, state: registryState({ order: [noteIdOf(PARENT)] }) });
	const prisma = makePrisma({ documents });
	const verdict = await checkAttachedDrawingTarget({ prisma, parentRoom, drawingRoom: splitDocRoomId(TEXT_NOTE) });
	assert.equal(verdict.reason, 'not-a-drawing');
});

test('live rooms count: a note created seconds ago is already "listed", and an open drawing is already a drawing', async () => {
	const documents = savedDocuments();
	documents.delete(REGISTRY);
	const prisma = makePrisma({ documents });
	const live = new Map([
		[REGISTRY, registryState({ order: [noteIdOf(TEXT_NOTE)] })],
		[UNSAVED_DRAWING, noteState('drawing')],
	]);
	const persistence = { readLiveDocState: (docId) => live.get(docId) || null };
	const check = (docId) => checkAttachedDrawingTarget({ prisma, persistence, parentRoom, drawingRoom: splitDocRoomId(docId) });
	assert.equal((await check(TEXT_NOTE)).reason, 'listed-note');
	assert.deepEqual(await check(UNSAVED_DRAWING), { ok: true, empty: false });
});

// ── The route itself, driven the way the attack drove it ──────────────────────────────────────

async function callRoute(prisma, session, body) {
	const router = createNoteShareRouter({ prisma });
	const req = Readable.from([Buffer.from(JSON.stringify(body))]);
	req.method = 'POST';
	req.url = '/api/note-shares/attached-drawing-access';
	req.headers = { host: 'notes.test', origin: 'http://notes.test' };
	req.auth = session;
	return new Promise((resolve) => {
		const res = {
			statusCode: 0,
			headersSent: false,
			writableEnded: false,
			setHeader() {},
			writeHead(status) {
				this.statusCode = status;
				this.headersSent = true;
			},
			end(text) {
				this.writableEnded = true;
				resolve({ status: this.statusCode, body: text ? JSON.parse(text) : null });
			},
		};
		assert.equal(router(req, res), true);
	});
}

// Bob is not in the workspace. He was shared one note, view-only.
const BOB = { userId: '33333333-3333-4333-8333-333333333333', workspaceId: OTHER_WS };
const bobOnParent = [{ id: 'collab-1', docId: PARENT, userId: BOB.userId, role: 'VIEWER', revokedAt: null }];

test('route: a view-only collaborator asking for the note registry is refused, and nothing is granted', async () => {
	const prisma = makePrisma({ documents: savedDocuments(), collaborators: bobOnParent });
	const result = await callRoute(prisma, BOB, { parentDocId: PARENT, drawingDocId: REGISTRY });
	assert.equal(result.status, 403);
	assert.equal(prisma.upserts.length, 0);
});

test('route: asking for another note in the workspace is refused, and nothing is granted', async () => {
	const prisma = makePrisma({ documents: savedDocuments(), collaborators: bobOnParent });
	for (const drawingDocId of [TEXT_NOTE, LISTED_DRAWING]) {
		const result = await callRoute(prisma, BOB, { parentDocId: PARENT, drawingDocId });
		assert.equal(result.status, 403, drawingDocId);
	}
	assert.equal(prisma.upserts.length, 0);
});

test('route: a real attached drawing is still granted, at the role Bob has on the parent', async () => {
	const prisma = makePrisma({ documents: savedDocuments(), collaborators: bobOnParent });
	const result = await callRoute(prisma, BOB, { parentDocId: PARENT, drawingDocId: DRAWING });
	assert.equal(result.status, 200);
	assert.equal(prisma.upserts.length, 1);
	assert.equal(prisma.upserts[0].create.docId, DRAWING);
	assert.equal(prisma.upserts[0].create.userId, BOB.userId);
	assert.equal(prisma.upserts[0].create.role, 'VIEWER');
});

test('audit: a system room is flagged, a plain note needs a look, a drawing no note lists is "not attached"', async () => {
	const { auditAttachedDrawingGrants } = require('../server/auditAttachedDrawingGrants');
	const documents = savedDocuments();
	// The parent lists DRAWING as its attached drawing.
	const parentDoc = new Y.Doc();
	Y.applyUpdate(parentDoc, new Uint8Array(documents.get(PARENT).state));
	parentDoc.getArray('drawingIds').insert(0, [noteIdOf(DRAWING)]);
	documents.set(PARENT, { docId: PARENT, workspaceId: WS, state: Buffer.from(Y.encodeStateAsUpdate(parentDoc)) });
	const loose = `${WS}:aaaaaaaa-0000-4000-8000-000000000006`;
	documents.set(loose, { docId: loose, workspaceId: WS, state: noteState('drawing') });
	const grant = (id, docId) => ({ id, docId, userId: BOB.userId, role: 'VIEWER', createdAt: new Date(0), user: null });
	const prisma = {
		noteCollaborator: {
			findMany: async ({ where }) => {
				assert.equal(where.invitationId, null);
				return [grant('g1', REGISTRY), grant('g2', TEXT_NOTE), grant('g3', DRAWING), grant('g4', loose)];
			},
		},
		document: {
			findUnique: async ({ where }) => documents.get(where.docId) || null,
			findMany: async ({ where }) => [...documents.values()].filter((row) => row.workspaceId === where.workspaceId),
		},
	};
	const verdicts = Object.fromEntries((await auditAttachedDrawingGrants(prisma)).map((finding) => [finding.row.id, finding.verdict]));
	assert.deepEqual(verdicts, { g1: 'SHOULD NOT EXIST', g2: 'CHECK', g3: 'ok', g4: 'NOT ATTACHED' });
});

test('route: without access to the parent nothing is checked or granted at all', async () => {
	const prisma = makePrisma({ documents: savedDocuments() });
	const result = await callRoute(prisma, BOB, { parentDocId: PARENT, drawingDocId: DRAWING });
	assert.equal(result.status, 403);
	assert.equal(prisma.upserts.length, 0);
});
