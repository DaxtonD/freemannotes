'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// What an access key may do to notes (server/accessKeys.js for the key itself).
//
//   list      the workspace's own notes, in grid order, out of the trash
//   read      one of them: the note as Yjs, so the program turns it into Markdown with the app's own
//             converter, plus its photos (with any text read from them) and document names
//   image     one photo's file
//   create    a new text note or checklist
//   update    change the title, text or checklist of a note this account made
//
// Like the importer, the program builds the note itself (the app's code, run on its side) and the
// server checks what it was sent rather than turning Markdown into a note a second, slightly
// different way. "Checks" means: everything a change adds or removes is looked up in the note and
// has to sit under the title, the text or the checklist. A change that so much as touches the trash
// flag, the labels, the drawings or the sharing is refused whole. So a stolen key can't throw notes
// away or move them, and it can only rewrite notes the key's own account made, which in practice
// means it can't touch the owner's own notes at all.
//
// Notes shared INTO the workspace from somewhere else are never reachable: they belong to another
// workspace, and every docId here is built from the key's own workspace, never taken from a request.
// ─────────────────────────────────────────────────────────────────────────────

const { randomUUID } = require('node:crypto');
const Y = require('yjs');
const { AccessKeyError } = require('./accessKeys');
const { mergeStates, readRoomState } = require('./workspaceExport');

const NOTES_REGISTRY_ID = '__notes_registry__';
const SHARED_NOTE_PREFIX = 'shared-placement:';
const NOTE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LISTED = 2000;
const MAX_STATE_BYTES = 2 * 1024 * 1024;
const CREATED_BY_FIELD = 'createdByUserId';

// Where an update may make changes. `metadata.updatedAt` is there because every edit the app
// makes stamps it; the server stamps it again anyway.
const UPDATE_PLACES = new Set(['title', 'content', 'contentRich', 'checklist', 'metadata.updatedAt']);

// What a new note may arrive with. The metadata is all overwritten below except the type; it's
// listed so the app's own note maker (initTextNoteDoc and friends) passes, and anything else fails.
const CREATE_METADATA = [
	'type', 'createdAt', 'updatedAt', 'trashed', 'trashedAt', 'archived', 'archivedAt', 'colorToken', 'bannerFile',
	'drawingBackgroundColor', 'collectionId', 'labelIds', 'reminderAt', 'isPinned', 'lastAccessedAt', 'urlPreviewLinks',
	CREATED_BY_FIELD,
];
const CREATE_PLACES = new Set(['title', 'content', 'contentRich', 'checklist', 'drawingIds', ...CREATE_METADATA.map((key) => `metadata.${key}`)]);

const fail = (status, code, message) => new AccessKeyError(status, code, message);
const noteNotFound = () => fail(404, 'NOTE_NOT_FOUND', 'No such note in this workspace, or it is in the trash.');

function readState(value) {
	const text = typeof value === 'string' ? value : '';
	// base64 is 4 characters for every 3 bytes.
	if (!text || text.length > Math.ceil(MAX_STATE_BYTES / 3) * 4) throw fail(400, 'BAD_STATE', 'Expected the note as base64-encoded Yjs, up to 2 MB.');
	const bytes = Buffer.from(text, 'base64');
	if (bytes.length === 0) throw fail(400, 'BAD_STATE', 'Expected the note as base64-encoded Yjs, up to 2 MB.');
	return new Uint8Array(bytes);
}

/**
 * Where in the note an item lives: the top-level name ("title", "checklist"), or for a field of the
 * metadata map, "metadata.<field>". Anything nested (a checklist row's text, a paragraph in the
 * text) counts as the top-level thing it's inside.
 */
function placeOf(item) {
	let top = item;
	while (top.parent && top.parent._item) top = top.parent._item;
	const root = top.parent ? Y.findRootTypeKey(top.parent) : '';
	return root === 'metadata' && top.parentSub != null ? `metadata.${top.parentSub}` : root;
}

/** Every place a whole note has anything in. */
function placesIn(doc) {
	const places = new Set();
	for (const structs of doc.store.clients.values()) {
		for (const struct of structs) if (struct instanceof Y.Item) places.add(placeOf(struct));
	}
	return places;
}

/**
 * Every place `update` would add something to or remove something from, worked out on a copy of the
 * note so nothing happens to the real one. An update that doesn't fit the note (it builds on edits
 * the server never had) is refused rather than guessed at.
 */
function placesTouchedBy(doc, update) {
	const scratch = new Y.Doc({ gc: false });
	Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc));
	let decoded;
	try {
		decoded = Y.decodeUpdate(update);
	} catch {
		throw fail(400, 'BAD_UPDATE', 'That is not a Yjs update.');
	}
	const { structs, ds } = decoded;
	const places = new Set();
	const known = Y.decodeStateVector(Y.encodeStateVector(scratch));

	// Everything an update adds must be written as a Yjs client the note has never seen, which is
	// what the script always does (a fresh copy of the note gets a fresh client id). Two attacks
	// came in through clients the note already had, both found in review before release:
	//   - A struct that starts on clocks the note already has is only partly new. Yjs keeps the new
	//     tail and files it next to that client's LAST item, which can be a metadata field, while
	//     looking the struct up by its first clock finds an old title letter. The check below said
	//     "title" and the change landed in `trashed`.
	//   - Writing as somebody else's client (an owner who had the note open) credits a @mention to
	//     them, and a mention by somebody who can share sends an invitation in their name
	//     (YjsPersistenceAdapter's _authorOfReference). A client nobody has claimed is credited to
	//     nobody, and nobody's mentions invite no one.
	// A struct wholly inside what the note already has changes nothing: that's this same update
	// being applied again when the room writer starts over on a newer copy.
	for (const struct of structs) {
		if (struct instanceof Y.Skip) continue;
		const have = known.get(struct.id.client) ?? 0;
		if (have === 0 || struct.id.clock + struct.length <= have) continue;
		throw fail(400, 'BAD_UPDATE', 'That update writes as somebody who is already in the note. Make the change on a fresh copy of the note.');
	}

	// Removals first, on the note as it is now. An update carries every removal its sender has ever
	// seen, not just new ones, so only something that's still there counts. A removal of something
	// the update itself adds is covered by looking at what it adds, below.
	for (const [client, deletions] of ds.clients) {
		const structsOf = scratch.store.clients.get(client) || [];
		const end = known.get(client) ?? 0;
		for (const { clock, len } of deletions) {
			if (clock >= end) continue;
			let index;
			try {
				index = Y.findIndexSS(structsOf, clock);
			} catch {
				throw fail(400, 'BAD_UPDATE', 'That update removes something this note does not have.');
			}
			for (; index < structsOf.length && structsOf[index].id.clock < clock + len; index += 1) {
				const struct = structsOf[index];
				if (struct instanceof Y.Item && !struct.deleted) places.add(placeOf(struct));
			}
		}
	}

	try {
		Y.applyUpdate(scratch, update);
	} catch {
		throw fail(400, 'BAD_UPDATE', 'That is not a Yjs update.');
	}
	if (scratch.store.pendingStructs || scratch.store.pendingDs) {
		throw fail(409, 'NOTE_CHANGED', 'That update builds on a copy of the note the server does not have. Read the note again and make the change on that.');
	}
	for (const struct of structs) {
		if (!(struct instanceof Y.Item)) continue;
		let found;
		try {
			found = Y.getItem(scratch.store, struct.id);
		} catch {
			throw fail(400, 'BAD_UPDATE', 'That update does not fit this note.');
		}
		// A GC here is something added inside a part that was already removed: it changes nothing.
		if (found instanceof Y.Item) places.add(placeOf(found));
	}
	return places;
}

function refuseOutside(places, allowed, what) {
	const outside = [...places].filter((place) => !allowed.has(place));
	if (outside.length > 0) {
		throw fail(403, 'NOT_ALLOWED', `${what} can only change a note's title, text or checklist. This one also touches: ${outside.slice(0, 8).join(', ')}.`);
	}
}

function noteFacts(doc, userId) {
	const metadata = doc.getMap('metadata');
	const rawType = String(metadata.get('type') ?? 'text');
	const createdAt = metadata.get('createdAt');
	const updatedAt = metadata.get('updatedAt');
	const asIso = (value) => {
		const ms = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
		return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
	};
	return {
		type: rawType === 'checklist' || rawType === 'drawing' ? rawType : 'text',
		title: doc.getText('title').toString().replace(/\s+/g, ' ').trim(),
		createdAt: asIso(createdAt),
		updatedAt: asIso(updatedAt),
		trashed: metadata.get('trashed') === true,
		archived: metadata.get('archived') === true,
		mine: String(metadata.get(CREATED_BY_FIELD) ?? '') === userId,
	};
}

function docFrom(state) {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, new Uint8Array(state));
	return doc;
}

async function readRegistryOrder(prisma, persistence, workspaceId) {
	const state = await readRoomState(prisma, persistence, `${workspaceId}:${NOTES_REGISTRY_ID}`);
	if (!state) return [];
	return docFrom(state).getArray('noteOrder').toArray().map(String);
}

async function listNotes({ prisma, persistence, userId, workspaceId }) {
	const order = (await readRegistryOrder(prisma, persistence, workspaceId))
		.filter((noteId) => noteId && !noteId.startsWith(SHARED_NOTE_PREFIX) && NOTE_ID_PATTERN.test(noteId));
	const noteIds = [...new Set(order)].slice(0, MAX_LISTED);
	const notes = [];
	for (let start = 0; start < noteIds.length; start += 200) {
		const docIds = noteIds.slice(start, start + 200).map((noteId) => `${workspaceId}:${noteId}`);
		const [rows, images] = await Promise.all([
			prisma.document.findMany({ where: { docId: { in: docIds } }, select: { docId: true, state: true } }),
			prisma.noteImage.findMany({ where: { docId: { in: docIds }, deletedAt: null }, select: { docId: true } }),
		]);
		const stateOf = new Map(rows.map((row) => [row.docId, row.state]));
		const imageCount = new Map();
		for (const { docId } of images) imageCount.set(docId, (imageCount.get(docId) ?? 0) + 1);
		for (const docId of docIds) {
			const state = mergeStates(stateOf.get(docId), persistence?.readLiveDocState?.(docId));
			if (!state) continue;
			let facts;
			try {
				facts = noteFacts(docFrom(state), userId);
			} catch {
				continue;
			}
			if (facts.trashed) continue;
			const { trashed, ...shown } = facts;
			notes.push({ noteId: docId.slice(workspaceId.length + 1), ...shown, imageCount: imageCount.get(docId) ?? 0 });
		}
	}
	return { workspaceId, notes };
}

async function readNoteDoc(prisma, persistence, workspaceId, noteId) {
	if (!NOTE_ID_PATTERN.test(String(noteId ?? ''))) throw noteNotFound();
	const docId = `${workspaceId}:${noteId}`;
	const state = await readRoomState(prisma, persistence, docId);
	if (!state) throw noteNotFound();
	return { docId, state, doc: docFrom(state) };
}

async function readNote({ prisma, persistence, userId, workspaceId, noteId }) {
	const { docId, state, doc } = await readNoteDoc(prisma, persistence, workspaceId, noteId);
	const facts = noteFacts(doc, userId);
	if (facts.trashed) throw noteNotFound();
	const [images, documents] = await Promise.all([
		prisma.noteImage.findMany({ where: { docId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
		prisma.noteDocument.findMany({ where: { docId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
	]);
	const { trashed, ...shown } = facts;
	return {
		noteId,
		...shown,
		state: state.toString('base64'),
		images: images.map((image) => ({
			id: image.id,
			fileName: image.fileName || '',
			mimeType: image.mimeType,
			byteSize: image.byteSize,
			ocrText: image.ocrText || null,
			createdAt: image.createdAt.toISOString(),
		})),
		// Names only for now. Reading a document's contents is a bigger job than a photo's.
		documents: documents.map((document) => ({ id: document.id, name: document.displayName || null })),
	};
}

/** The file behind one of the workspace's photos, for the router to send. */
async function findImage({ prisma, workspaceId, imageId }) {
	if (!UUID_PATTERN.test(String(imageId ?? ''))) return null;
	const image = await prisma.noteImage.findUnique({ where: { id: imageId } });
	if (!image || image.deletedAt || !String(image.docId).startsWith(`${workspaceId}:`)) return null;
	// Photos only. An SVG is a page that can run script, so it's never handed out, even as a download.
	const mimeType = String(image.mimeType || '').toLowerCase();
	if (!/^image\/[a-z0-9.+-]+$/.test(mimeType) || mimeType.includes('svg')) return null;
	return { relativePath: image.originalPath, mimeType: image.mimeType, fileName: image.fileName || 'image' };
}

async function createNote({ prisma, persistence, writer, userId, workspaceId, body }) {
	const doc = new Y.Doc({ gc: false });
	try {
		Y.applyUpdate(doc, readState(body.state));
	} catch (error) {
		if (error instanceof AccessKeyError) throw error;
		throw fail(400, 'BAD_STATE', 'That is not a Yjs note.');
	}
	if (doc.store.pendingStructs || doc.store.pendingDs) throw fail(400, 'BAD_STATE', 'That note is missing parts of itself.');
	refuseOutside(placesIn(doc), CREATE_PLACES, 'A new note');
	const metadata = doc.getMap('metadata');
	const type = metadata.get('type');
	if (type !== 'text' && type !== 'checklist') throw fail(400, 'BAD_TYPE', 'A key can make text notes and checklists.');
	// Attached drawings carry their own access rules (server/attachedDrawingAccess.js). Not via a key.
	if (doc.getArray('drawingIds').length > 0) throw fail(400, 'NOT_ALLOWED', 'A key cannot attach drawings.');

	// Everything but the type and the words is ours to say. In particular nothing is trashed,
	// labelled, filed or pinned, and no link is fetched for a preview on the key's say-so.
	const now = Date.now();
	doc.transact(() => {
		metadata.set('createdAt', now);
		metadata.set('updatedAt', now);
		metadata.set('trashed', false);
		metadata.set('trashedAt', null);
		metadata.set('archived', false);
		metadata.set('archivedAt', null);
		metadata.set('colorToken', null);
		metadata.set('bannerFile', null);
		metadata.set('collectionId', null);
		metadata.set('labelIds', []);
		metadata.set('reminderAt', null);
		metadata.set('isPinned', false);
		metadata.set('lastAccessedAt', new Date(now).toISOString());
		metadata.set('urlPreviewLinks', []);
		metadata.set(CREATED_BY_FIELD, userId);
		if (!metadata.has('drawingBackgroundColor')) metadata.set('drawingBackgroundColor', '#ffffff');
	});

	const noteId = randomUUID();
	const docId = `${workspaceId}:${noteId}`;
	await prisma.document.create({
		data: { docId, workspaceId, state: Buffer.from(Y.encodeStateAsUpdate(doc)), stateVector: Buffer.from(Y.encodeStateVector(doc)) },
	});
	// Links between notes are normally noticed when a note's room saves it. This one never had a room.
	await persistence?.recordReferences?.(docId, doc, workspaceId);
	const title = doc.getText('title').toString().replace(/\s+/g, ' ').trim();
	await writer.changeRoom(`${workspaceId}:${NOTES_REGISTRY_ID}`, workspaceId, (registry) => {
		const list = registry.getArray('notesList');
		const order = registry.getArray('noteOrder');
		if (!list.toArray().some((row) => String(row.get('id') ?? '') === noteId)) {
			const row = new Y.Map();
			row.set('id', noteId);
			row.set('title', title);
			list.push([row]);
		}
		// On top, where a note made in the app goes.
		if (!order.toArray().map(String).includes(noteId)) order.insert(0, [noteId]);
	});
	return { noteId, title, type };
}

async function updateNote({ prisma, persistence, writer, userId, workspaceId, noteId, body }) {
	const update = readState(body.update);
	const { docId, doc } = await readNoteDoc(prisma, persistence, workspaceId, noteId);
	checkUpdatable(noteFacts(doc, userId));
	let changed = null;
	await writer.changeRoom(docId, workspaceId, (current) => {
		// Again on the newest copy: this can run more than once (server/roomWriter.js).
		checkUpdatable(noteFacts(current, userId));
		refuseOutside(placesTouchedBy(current, update), UPDATE_PLACES, 'A key');
		Y.applyUpdate(current, update);
		current.getMap('metadata').set('updatedAt', Date.now());
		changed = current;
	});
	await persistence?.recordReferences?.(docId, changed, workspaceId);
	return { noteId, title: changed.getText('title').toString().replace(/\s+/g, ' ').trim() };
}

function checkUpdatable(facts) {
	if (facts.trashed) throw noteNotFound();
	if (facts.type !== 'text' && facts.type !== 'checklist') throw fail(400, 'BAD_TYPE', 'A key can change text notes and checklists.');
	if (!facts.mine) {
		throw fail(403, 'NOT_YOUR_NOTE', "A key can only change notes its own account made. Anybody else's notes it can read, not change.");
	}
}

module.exports = { MAX_STATE_BYTES, UPDATE_PLACES, createNote, findImage, listNotes, placesTouchedBy, readNote, updateNote };
