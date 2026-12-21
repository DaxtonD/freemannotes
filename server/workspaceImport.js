'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Importing notes, the server's half.
//
//   1. prepare       makes the labels and collections the notes will need, and says which of the
//                    notes are here already from an earlier import
//   2. batch         saves notes, up to 25 at a time, already encoded by the browser
//   3. files-queued  the browser has those notes' photos safely in its upload queue
//   4. undo          moves an import's notes to the trash and removes the labels it made
//
// Every step can be repeated. A request whose answer got lost is simply sent again: labels are found
// by name, and a note that exists is never written over, because by then somebody may have edited it.
// ─────────────────────────────────────────────────────────────────────────────

const { randomUUID } = require('crypto');
const Y = require('yjs');

const NOTES_REGISTRY_ID = '__notes_registry__';
const LABELS_REGISTRY_ID = '__labels_registry__';
const COLLECTIONS_REGISTRY_ID = '__collections_registry__';

const MAX_NOTES_PER_BATCH = 25;
const MAX_UNDO_PER_REQUEST = 100;
const MAX_SOURCE_KEYS = 50_000;
const MAX_NAMES = 5_000;
const MAX_COLLECTION_DEPTH = 12;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;

class ImportError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

const asText = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const sameName = (value) => String(value ?? '').trim().toLocaleLowerCase();

function addRow(array, fields) {
	const row = new Y.Map();
	for (const [key, value] of Object.entries(fields)) row.set(key, value);
	array.push([row]);
}

/** Finds each label by name, or makes it. Returns ids in the order asked, and which ones are new. */
function ensureLabels(doc, names) {
	const labels = doc.getArray('labels');
	const byName = new Map(labels.toArray().map((row) => [sameName(row.get('name')), String(row.get('id') ?? '')]));
	const created = [];
	const ids = names.map((name) => {
		const known = byName.get(sameName(name));
		if (known) return known;
		const id = randomUUID();
		addRow(labels, { id, name, color: null, createdAt: new Date().toISOString() });
		byName.set(sameName(name), id);
		created.push(id);
		return id;
	});
	return { ids, created };
}

/** The same for collections, given as paths: ["House", "Garden"] is Garden inside House. */
function ensureCollections(doc, paths) {
	const collections = doc.getArray('collections');
	const keyOf = (parentId, name) => `${parentId ?? ''}\n${sameName(name)}`;
	const byPlace = new Map(collections.toArray().map((row) => [keyOf(row.get('parentId'), row.get('name')), String(row.get('id') ?? '')]));
	const created = [];
	const ids = paths.map((path) => {
		let parentId = null;
		for (const name of path) {
			let id = byPlace.get(keyOf(parentId, name));
			if (!id) {
				id = randomUUID();
				const now = new Date().toISOString();
				addRow(collections, { id, name, parentId, createdAt: now, updatedAt: now });
				byPlace.set(keyOf(parentId, name), id);
				created.push(id);
			}
			parentId = id;
		}
		return parentId;
	});
	return { ids, created };
}

/** Which of these notes are in the workspace already and not in the trash. */
async function findExisting({ prisma, records, workspaceId, sourceKeys }) {
	const existing = new Map();
	const found = await records.findBySource(workspaceId, sourceKeys);
	for (let start = 0; start < found.length; start += 200) {
		const batch = found.slice(start, start + 200);
		const rows = await prisma.document.findMany({ where: { docId: { in: batch.map((item) => item.docId) } }, select: { docId: true, state: true } });
		const states = new Map(rows.map((row) => [row.docId, row.state]));
		for (const item of batch) {
			const state = states.get(item.docId);
			if (!state || existing.has(item.sourceKey)) continue;
			const doc = new Y.Doc();
			Y.applyUpdate(doc, new Uint8Array(state));
			// Throwing a note away and importing it again means "give it back".
			if (doc.getMap('metadata').get('trashed') === true) continue;
			existing.set(item.sourceKey, { sourceKey: item.sourceKey, noteId: item.docId.slice(item.docId.indexOf(':') + 1), filesPending: item.filesPending });
		}
	}
	return [...existing.values()];
}

/** A note's creation time in ms, or null. Old notes stored an ISO string, newer ones a number. */
function createdAtOf(doc) {
	const raw = doc.getMap('metadata').get('createdAt');
	const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Date.parse(raw) : NaN;
	return Number.isFinite(value) ? value : null;
}

/**
 * Where each imported note goes in the grid order: just above the first note that's older than it.
 *
 * Imports used to go in at the very top, so a Keep note from August sat above the note you wrote in
 * Freeman on October 1st. Placing by date instead slots the two histories together the way you'd
 * expect, and it doesn't care which batch arrives first. A note whose date we don't know (one
 * made seconds ago that hasn't been saved yet, a shared note) is never treated as older, so
 * nothing gets pushed above it.
 *
 * Returns [index, noteId] inserts, to be applied in order.
 */
function placeByDate(order, dateOf, added) {
	const list = [...order];
	const inserts = [];
	const put = (index, noteId) => {
		list.splice(index, 0, noteId);
		inserts.push([index, noteId]);
	};
	// No date to go by (a hand-made Markdown file with no dates, say): on top, in the order sent,
	// which is what every import did before.
	added.filter((note) => note.createdAt == null).forEach((note, index) => put(index, note.noteId));
	const dated = added.filter((note) => note.createdAt != null).sort((left, right) => right.createdAt - left.createdAt);
	for (const { noteId, createdAt } of dated) {
		const older = list.findIndex((id) => {
			const date = dateOf(id);
			// Ties go above: of two notes from the same moment, the one arriving now is the newer arrival.
			return date != null && date <= createdAt;
		});
		put(older === -1 ? list.length : older, noteId);
	}
	return inserts;
}

/**
 * Creation dates of every note already in the workspace, read once per import and then kept: an
 * import of a thousand notes comes in forty batches, and re-reading the whole workspace for each
 * would be forty times the work for an answer that doesn't change.
 */
// Per database as well as per import: one server has one, but tests make a fresh one each time.
const workspaceDatesByDatabase = new WeakMap();
const MAX_CACHED_IMPORTS = 8;

async function workspaceNoteDates(prisma, importId, workspaceId) {
	let workspaceDatesByImport = workspaceDatesByDatabase.get(prisma);
	if (!workspaceDatesByImport) {
		workspaceDatesByImport = new Map();
		workspaceDatesByDatabase.set(prisma, workspaceDatesByImport);
	}
	const cached = workspaceDatesByImport.get(importId);
	if (cached) return cached;
	const dates = new Map();
	let cursor = '';
	for (;;) {
		const rows = await prisma.document.findMany({
			where: { workspaceId, docId: { gt: cursor } },
			select: { docId: true, state: true },
			orderBy: { docId: 'asc' },
			take: 200,
		});
		for (const row of rows) {
			try {
				const doc = new Y.Doc();
				Y.applyUpdate(doc, new Uint8Array(row.state));
				dates.set(row.docId.slice(row.docId.indexOf(':') + 1), createdAtOf(doc));
			} catch {
				// An unreadable doc just has no date, which places nothing above it.
			}
		}
		if (rows.length < 200) break;
		cursor = rows[rows.length - 1].docId;
	}
	workspaceDatesByImport.set(importId, dates);
	if (workspaceDatesByImport.size > MAX_CACHED_IMPORTS) workspaceDatesByImport.delete(workspaceDatesByImport.keys().next().value);
	return dates;
}

async function readOwnImport(records, importId, userId) {
	if (!UUID_PATTERN.test(String(importId ?? ''))) throw new ImportError(400, 'importId must be a UUID');
	const record = await records.read(importId);
	if (!record || record.userId !== userId) throw new ImportError(404, 'No such import');
	return record;
}

async function prepareImport({ prisma, records, writer, userId, body }) {
	const importId = String(body.importId ?? '');
	const workspaceId = String(body.workspaceId ?? '');
	if (!UUID_PATTERN.test(importId)) throw new ImportError(400, 'importId must be a UUID');
	const labelNames = (Array.isArray(body.labels) ? body.labels : []).map((name) => asText(name, 120));
	const collectionPaths = (Array.isArray(body.collections) ? body.collections : [])
		.map((path) => (Array.isArray(path) ? path.slice(0, MAX_COLLECTION_DEPTH).map((name) => asText(name, 120)).filter(Boolean) : []));
	const sourceKeys = [...new Set((Array.isArray(body.sourceKeys) ? body.sourceKeys : []).map((key) => String(key).slice(0, 500)))];
	if (labelNames.length > MAX_NAMES || collectionPaths.length > MAX_NAMES || sourceKeys.length > MAX_SOURCE_KEYS) {
		throw new ImportError(413, 'That is more than one import can hold');
	}
	if (labelNames.some((name) => !name)) throw new ImportError(400, 'A label needs a name');

	await records.create({ id: importId, userId, workspaceId, source: asText(body.source, 40) || 'files' });
	const record = await readOwnImport(records, importId, userId);
	if (record.workspaceId !== workspaceId || record.undoneAt) throw new ImportError(409, 'That import is already finished');

	const existing = await findExisting({ prisma, records, workspaceId, sourceKeys });
	const labels = labelNames.length > 0
		? await writer.changeRoom(`${workspaceId}:${LABELS_REGISTRY_ID}`, workspaceId, (doc) => ensureLabels(doc, labelNames))
		: { ids: [], created: [] };
	const collections = collectionPaths.length > 0
		? await writer.changeRoom(`${workspaceId}:${COLLECTIONS_REGISTRY_ID}`, workspaceId, (doc) => ensureCollections(doc, collectionPaths))
		: { ids: [], created: [] };
	await records.addCreated(importId, { labelIds: labels.created, collectionIds: collections.created });
	return { labelIds: labels.ids, collectionIds: collections.ids, existing };
}

async function importBatch({ prisma, persistence, records, writer, userId, body }) {
	const notes = Array.isArray(body.notes) ? body.notes : [];
	if (notes.length === 0 || notes.length > MAX_NOTES_PER_BATCH) throw new ImportError(400, `A batch is 1 to ${MAX_NOTES_PER_BATCH} notes`);
	const record = await readOwnImport(records, body.importId, userId);
	if (record.undoneAt) throw new ImportError(409, 'That import was undone');
	const { workspaceId } = record;

	const saved = [];
	const errors = [];
	for (const note of notes) {
		const noteId = String(note?.noteId ?? '');
		try {
			if (!NOTE_ID_PATTERN.test(noteId)) throw new Error('Invalid note id');
			const state = Buffer.from(String(note.state ?? ''), 'base64');
			const doc = new Y.Doc();
			Y.applyUpdate(doc, new Uint8Array(state));
			if (!doc.getMap('metadata').get('type')) throw new Error('Not a note');
			const docId = `${workspaceId}:${noteId}`;
			try {
				await prisma.document.create({ data: { docId, workspaceId, state, stateVector: Buffer.from(Y.encodeStateVector(doc)) } });
			} catch (error) {
				// Here already: our own earlier request whose answer never arrived. Leave it be, it may
				// have been opened and edited since.
				if (error?.code !== 'P2002') throw error;
			}
			await records.addItem({ importId: record.id, docId, sourceKey: String(note.sourceKey ?? '').slice(0, 500), filesPending: note.hasFiles === true });
			// Links between notes are normally noticed when a note is saved by its room. These never had one.
			await persistence?.recordReferences?.(docId, doc, workspaceId);
			saved.push({ noteId, title: doc.getText('title').toString().trim(), createdAt: createdAtOf(doc) });
		} catch (error) {
			console.error(`[import] could not save note ${noteId}:`, error?.message);
			errors.push({ noteId, error: String(error?.message || 'Could not be saved') });
		}
	}

	if (saved.length > 0) {
		const dates = await workspaceNoteDates(prisma, record.id, workspaceId);
		for (const { noteId, createdAt } of saved) dates.set(noteId, createdAt);
		await writer.changeRoom(`${workspaceId}:${NOTES_REGISTRY_ID}`, workspaceId, (doc) => {
			const list = doc.getArray('notesList');
			const order = doc.getArray('noteOrder');
			const listed = new Set(list.toArray().map((row) => String(row.get('id') ?? '')));
			const ordered = new Set(order.toArray().map(String));
			for (const { noteId, title } of saved) if (!listed.has(noteId)) addRow(list, { id: noteId, title });
			const added = saved.filter(({ noteId }) => !ordered.has(noteId));
			const current = order.toArray().map(String);
			for (const [index, noteId] of placeByDate(current, (id) => dates.get(id) ?? null, added)) order.insert(index, [noteId]);
		});
	}
	return { savedNoteIds: saved.map(({ noteId }) => noteId), errors };
}

async function markFilesQueued({ records, userId, body }) {
	const record = await readOwnImport(records, body.importId, userId);
	const noteIds = (Array.isArray(body.noteIds) ? body.noteIds : []).map(String).filter((id) => NOTE_ID_PATTERN.test(id));
	await records.markFilesQueued(userId, noteIds.map((noteId) => `${record.workspaceId}:${noteId}`));
	return { ok: true };
}

async function listImports({ records, userId }) {
	const imports = await records.listForUser(userId, 20);
	return {
		imports: imports
			// An import that never got as far as a note isn't worth a line.
			.filter((record) => record.noteCount > 0 || record.undoneCount > 0)
			.map((record) => ({
				id: record.id,
				source: record.source,
				workspaceId: record.workspaceId,
				workspaceName: record.workspaceName,
				noteCount: record.noteCount,
				createdAt: record.createdAt.toISOString(),
				undoneAt: record.undoneAt ? record.undoneAt.toISOString() : null,
			})),
	};
}

/** Every label and collection that a note outside the trash still uses. */
async function readNamesInUse(prisma, workspaceId) {
	const labels = new Set();
	const collections = new Set();
	let after = '';
	for (;;) {
		const rows = await prisma.document.findMany({
			where: { workspaceId, docId: { gt: after } },
			select: { docId: true, state: true },
			orderBy: { docId: 'asc' },
			take: 200,
		});
		for (const row of rows) {
			if (row.docId.includes(':__')) continue;
			const doc = new Y.Doc();
			Y.applyUpdate(doc, new Uint8Array(row.state));
			const meta = doc.getMap('metadata');
			if (meta.get('trashed') === true) continue;
			for (const id of meta.get('labelIds') ?? []) labels.add(String(id));
			if (meta.get('collectionId')) collections.add(String(meta.get('collectionId')));
		}
		if (rows.length < 200) return { labels, collections };
		after = rows[rows.length - 1].docId;
	}
}

/** Take the listed rows out of a registry, except those in use or with something inside them. */
function removeRows(array, ids, keep) {
	const doomed = new Set(ids.filter((id) => !keep.has(id)));
	const rows = array.toArray();
	const parentOf = new Map(rows.map((row) => [String(row.get('id') ?? ''), row.get('parentId') || null]));
	for (const id of parentOf.keys()) {
		if (doomed.has(id)) continue;
		const seen = new Set();
		for (let parent = parentOf.get(id); parent && !seen.has(parent); parent = parentOf.get(parent)) {
			seen.add(parent);
			doomed.delete(parent);
		}
	}
	for (let index = rows.length - 1; index >= 0; index -= 1) {
		if (doomed.has(String(rows[index].get('id') ?? ''))) array.delete(index, 1);
	}
}

/**
 * Moves an import's notes to the trash, some at a time, and says how many are left. To the trash and
 * not deleted, because by now some of them may have been edited, and the trash can give them back.
 */
async function undoImport({ prisma, records, writer, userId, body }) {
	const record = await readOwnImport(records, body.importId, userId);
	const { workspaceId } = record;
	for (const docId of await records.takeItems(record.id, MAX_UNDO_PER_REQUEST)) {
		await writer.changeRoom(docId, workspaceId, (doc) => {
			const meta = doc.getMap('metadata');
			// setNoteTrashed in src/core/noteModel.ts, word for word.
			if (meta.size === 0 || meta.get('trashed') === true) return;
			meta.set('trashed', true);
			meta.set('trashedAt', new Date().toISOString());
			meta.set('archived', false);
			meta.set('archivedAt', null);
			meta.set('trashedByUserId', userId);
			meta.set('updatedAt', Date.now());
		});
		await records.finishItem(record.id, docId);
	}
	const remaining = await records.countItems(record.id);
	if (remaining === 0 && !record.undoneAt) {
		if (record.createdLabelIds.length > 0 || record.createdCollectionIds.length > 0) {
			const inUse = await readNamesInUse(prisma, workspaceId);
			const tidy = (registryId, arrayName, ids, keep) => (ids.length > 0
				? writer.changeRoom(`${workspaceId}:${registryId}`, workspaceId, (doc) => removeRows(doc.getArray(arrayName), ids, keep))
				: undefined);
			await tidy(LABELS_REGISTRY_ID, 'labels', record.createdLabelIds, inUse.labels);
			await tidy(COLLECTIONS_REGISTRY_ID, 'collections', record.createdCollectionIds, inUse.collections);
		}
		await records.markUndone(record.id);
	}
	return { remaining };
}

module.exports = { ImportError, importBatch, listImports, markFilesQueued, placeByDate, prepareImport, readOwnImport, undoImport };
