'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Who has the drawings attached to a note, and which rooms may be handed out as one.
//
// A drawing attached to a note lives in a room of its own, so sharing the note doesn't share the
// drawing. POST /api/note-shares/attached-drawing-access closes that gap: it gives everybody on
// the note a collaborator row on the drawing's room. Those rows are "bare": no invitation behind
// them, because nobody was invited to the drawing, only to the note.
//
// HANDING OUT. The route used to take the drawing's id on trust; any room in the same workspace
// would do. So anyone with ONE shared note could name the workspace's note registry, or any other
// note in it, and be handed that room too. We judge what the target room IS, never when things
// happened:
//   - not a system room (the registries are `__…__`, and nothing with a ':' in its id is a note)
//   - not the parent note itself
//   - not a note in the workspace's own list. Attached drawings never go into the registry; you
//     only reach them through their parent's `drawingIds`. That's true when they're created and
//     when a note is moved (apiRouter.js keeps them out of the target registry), and the orphan
//     audit relies on the same rule.
//   - a drawing, or never written to at all. An empty room has nothing in it to give away, and a
//     drawing saved offline legitimately asks for access before its first sync reaches us.
//
// Deliberately NOT checked: that the parent's `drawingIds` lists the drawing. The client writes
// that list over the note's websocket and asks for access over HTTP straight after, and nothing
// orders those two connections. On a phone with two bars the request can arrive first, and we
// would refuse a perfectly good drawing. It wouldn't stop anyone either: a person who can edit the
// parent can put any id they like into that list before asking.
//
// TAKING BACK. Access to a drawing follows access to its note, so it has to end with it too. It
// didn't: taking somebody off a note left them on every drawing in it. See findDrawingsHeldThrough.
//
// AT WHAT ROLE. The same as on the note, and "view only" wins when two notes disagree. Because the
// list above can't be trusted, somebody who may only look at a drawing through one note could put it
// in another note they can edit, and be handed it as an editor. See findViewOnlyDrawings.
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');

const NOTES_REGISTRY_ID = '__notes_registry__';

// Note ids are UUIDs (or `<prefix>-<time>-<random>` where crypto.randomUUID is missing, see
// makeNoteId in src/core/noteModel.ts). Anything else is not a note we'd ever attach.
const NOTE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

// workspaceExport requires noteShareRouter while it loads, and noteShareRouter requires this file,
// so a top-level require would hand workspaceExport a half-built noteShareRouter with no
// resolveDocAccess in it. By the time anybody calls these, everything has loaded.
const roomStates = () => require('./workspaceExport');

function refuse(reason) {
	return { ok: false, reason };
}

/** Decode a saved room, look at it, and always let go of it again. */
function withDoc(state, read) {
	const doc = new Y.Doc();
	try {
		Y.applyUpdate(doc, new Uint8Array(state));
		return read(doc);
	} finally {
		doc.destroy();
	}
}

/**
 * The checks that need nothing but the two room names. Cheap, so they run before anything is
 * read from the database.
 *
 * @param {{ sourceWorkspaceId: string, sourceNoteId: string | null }} parentRoom
 * @param {{ docId: string, sourceWorkspaceId: string, sourceNoteId: string } | null} drawingRoom
 */
function judgeRoomNames(parentRoom, drawingRoom) {
	if (!parentRoom || !drawingRoom) return refuse('invalid-room');
	if (String(drawingRoom.sourceWorkspaceId) !== String(parentRoom.sourceWorkspaceId)) return refuse('other-workspace');
	const noteId = String(drawingRoom.sourceNoteId || '');
	if (!NOTE_ID_PATTERN.test(noteId)) return refuse('not-a-note-room');
	if (parentRoom.sourceNoteId && noteId === String(parentRoom.sourceNoteId)) return refuse('parent-note');
	return { ok: true };
}

/** Every note id the workspace's registry lists, from both of its arrays. */
function readRegistryNoteIds(state) {
	const ids = new Set();
	if (!state || state.length === 0) return ids;
	withDoc(state, (doc) => {
		for (const value of doc.getArray('noteOrder').toArray()) {
			const id = String(value ?? '').trim();
			if (id) ids.add(id);
		}
		for (const item of doc.getArray('notesList').toArray()) {
			const id = item && typeof item.get === 'function' ? String(item.get('id') ?? '').trim() : '';
			if (id) ids.add(id);
		}
	});
	return ids;
}

/** The ids a note lists in its top-level `drawingIds`. A room we can't decode lists nothing. */
function readAttachedDrawingIds(state) {
	if (!state || state.length === 0) return [];
	try {
		return withDoc(state, (doc) => [...new Set(doc.getArray('drawingIds').toArray()
			.map((value) => String(value ?? '').trim())
			.filter(Boolean))]);
	} catch {
		return [];
	}
}

/**
 * 'empty' when nobody has ever written to the room, its note type when it has one, and
 * 'untyped' for a room with content but no type, which is not something we attach.
 */
function describeRoomContents(state) {
	if (!state || state.length === 0) return 'empty';
	return withDoc(state, (doc) => {
		// Every write leaves its client id in the store, so no clients means no writes ever.
		if (doc.store.clients.size === 0) return 'empty';
		const type = doc.getMap('metadata').get('type');
		return typeof type === 'string' && type ? type : 'untyped';
	});
}

/** The checks that need the rooms' contents. */
function judgeRoomContents(noteId, { registryNoteIds, targetState }) {
	if (registryNoteIds.has(String(noteId))) return refuse('listed-note');
	const contents = describeRoomContents(targetState);
	if (contents === 'empty') return { ok: true, empty: true };
	if (contents !== 'drawing') return refuse(contents === 'untyped' ? 'untyped-room' : 'not-a-drawing');
	return { ok: true, empty: false };
}

function readRegistry(prisma, persistence, workspaceId) {
	return roomStates().readRoomState(prisma, persistence, `${workspaceId}:${NOTES_REGISTRY_ID}`).then(readRegistryNoteIds);
}

/**
 * May `drawingRoom` be handed out as a drawing attached to `parentRoom`?
 *
 * Reads saved and live state together (a room somebody has open is a few seconds ahead of
 * PostgreSQL), so a note created a moment ago is already in the registry as far as this is
 * concerned.
 *
 * @returns {Promise<{ ok: true, empty: boolean } | { ok: false, reason: string }>}
 */
async function checkAttachedDrawingTarget({ prisma, persistence = null, parentRoom, drawingRoom }) {
	const byName = judgeRoomNames(parentRoom, drawingRoom);
	if (!byName.ok) return byName;
	const [registryNoteIds, targetState] = await Promise.all([
		readRegistry(prisma, persistence, drawingRoom.sourceWorkspaceId),
		roomStates().readRoomState(prisma, persistence, drawingRoom.docId),
	]);
	return judgeRoomContents(drawingRoom.sourceNoteId, { registryNoteIds, targetState });
}

/** Which of these rooms pass for an attached drawing. Rooms with no saved row are left out. */
async function keepDrawingRooms({ prisma, persistence, parentRoom, rooms }) {
	const named = rooms.filter((room) => judgeRoomNames(parentRoom, room).ok);
	if (named.length === 0) return [];
	const [registryNoteIds, rows] = await Promise.all([
		readRegistry(prisma, persistence, parentRoom.sourceWorkspaceId),
		prisma.document.findMany({ where: { docId: { in: named.map((room) => room.docId) } }, select: { docId: true, state: true } }),
	]);
	const saved = new Map(rows.map((row) => [row.docId, row.state]));
	return named.filter((room) => {
		if (!saved.has(room.docId)) return false;
		try {
			const targetState = roomStates().mergeStates(saved.get(room.docId), persistence?.readLiveDocState?.(room.docId));
			return judgeRoomContents(room.sourceNoteId, { registryNoteIds, targetState }).ok;
		} catch {
			// Can't be decoded, so we can't say it's a drawing.
			return false;
		}
	});
}

/** The drawings attached to a note, as rooms. */
async function findNoteDrawings({ prisma, persistence = null, parentRoom }) {
	const workspaceId = parentRoom.sourceWorkspaceId;
	const ids = readAttachedDrawingIds(await roomStates().readRoomState(prisma, persistence, parentRoom.docId));
	return keepDrawingRooms({
		prisma,
		persistence,
		parentRoom,
		rooms: ids.map((id) => ({ docId: `${workspaceId}:${id}`, sourceWorkspaceId: workspaceId, sourceNoteId: id })),
	});
}

/**
 * Who may only look at which of these drawings, going by the OTHER notes they're on: a note they
 * can only view lists the drawing. That list can be relied on where the one they're asking through
 * can't, because somebody who can only view a note can't have changed it.
 *
 * A drawing that was shared with somebody by name, view-only, counts too.
 *
 * @returns {Promise<(userId: string, drawing: { docId: string }) => boolean>}
 */
async function findViewOnlyDrawings({ prisma, persistence = null, userIds, drawings, exceptDocId }) {
	const held = new Set();
	const isHeld = (userId, drawing) => held.has(`${userId} ${drawing.docId}`);
	if (userIds.length === 0 || drawings.length === 0) return isHeld;
	const rows = await prisma.noteCollaborator.findMany({
		where: {
			userId: { in: userIds },
			sourceWorkspaceId: drawings[0].sourceWorkspaceId,
			role: 'VIEWER',
			revokedAt: null,
			docId: { not: exceptDocId },
		},
		select: { userId: true, docId: true, invitationId: true },
	});
	const byRoom = new Map(drawings.map((room) => [room.docId, room]));
	const listedBy = new Map();
	for (const row of rows) {
		if (byRoom.has(row.docId)) {
			if (row.invitationId) held.add(`${row.userId} ${row.docId}`);
			continue;
		}
		if (!listedBy.has(row.docId)) {
			listedBy.set(row.docId, new Set(readAttachedDrawingIds(await roomStates().readRoomState(prisma, persistence, row.docId))));
		}
		const listed = listedBy.get(row.docId);
		for (const room of drawings) if (listed.has(room.sourceNoteId)) held.add(`${row.userId} ${room.docId}`);
	}
	return isHeld;
}

/** Give each of a note's drawings the role this person gets on it, now that they have `role` on the note. */
async function withDrawingRoles({ prisma, persistence = null, parentRoom, userId, role, drawings }) {
	const mayOnlyLook = role === 'EDITOR'
		? await findViewOnlyDrawings({ prisma, persistence, userIds: [userId], drawings, exceptDocId: parentRoom.docId })
		: () => true;
	return drawings.map((room) => ({ ...room, role: mayOnlyLook(userId, room) ? 'VIEWER' : role }));
}

/** A note's drawings, each with the role this person gets on it along with the note. */
async function planNoteDrawings({ prisma, persistence = null, parentRoom, userId, role }) {
	const drawings = await findNoteDrawings({ prisma, persistence, parentRoom });
	return withDrawingRoles({ prisma, persistence, parentRoom, userId, role, drawings });
}

/**
 * The drawings somebody has because they're on a note: what they lose with it, and what follows
 * when their role on it changes.
 *
 *   drawings      the ones the note lists.
 *   strayRowIds   bare rows on drawings that no OTHER note they're still on accounts for. An
 *                 editor can take a drawing off the note's list, so going by the list alone would
 *                 let them unlist one, be removed, and keep it.
 *
 * Only bare rows on real drawings are ever touched. A row can also be bare because the person who
 * sent its invitation has had their account deleted, and that one is somebody's genuine share.
 */
async function findDrawingsHeldThrough({ prisma, persistence = null, userId, parentRoom }) {
	const [drawings, rows] = await Promise.all([
		findNoteDrawings({ prisma, persistence, parentRoom }),
		prisma.noteCollaborator.findMany({
			where: { userId, sourceWorkspaceId: parentRoom.sourceWorkspaceId, revokedAt: null },
			select: { id: true, docId: true, sourceWorkspaceId: true, sourceNoteId: true, invitationId: true },
		}),
	]);
	const listed = new Set(drawings.map((room) => room.docId));
	const others = rows.filter((row) => row.docId !== parentRoom.docId && !listed.has(row.docId));
	const candidates = await keepDrawingRooms({ prisma, persistence, parentRoom, rooms: others.filter((row) => !row.invitationId) });
	if (candidates.length === 0) return { drawings, strayRowIds: [] };
	const isCandidate = new Set(candidates.map((row) => row.id));
	const accountedFor = new Set();
	for (const row of others) {
		if (isCandidate.has(row.id)) continue;
		for (const id of readAttachedDrawingIds(await roomStates().readRoomState(prisma, persistence, row.docId))) accountedFor.add(id);
	}
	return { drawings, strayRowIds: candidates.filter((row) => !accountedFor.has(row.sourceNoteId)).map((row) => row.id) };
}

/**
 * Take the drawings away. Leaves a revoked row on every one the note lists, including those this
 * person never had a row for: the route won't let somebody from outside the workspace bring a
 * revoked row back, so they can't ask for the drawing again through another note they're still on.
 */
async function revokeDrawings(tx, { userId, role, drawings, strayRowIds, revokedAt }) {
	if (strayRowIds.length > 0) {
		await tx.noteCollaborator.updateMany({ where: { id: { in: strayRowIds }, userId }, data: { revokedAt } });
	}
	if (drawings.length === 0) return;
	await tx.noteCollaborator.updateMany({
		where: { userId, docId: { in: drawings.map((room) => room.docId) }, invitationId: null, revokedAt: null },
		data: { revokedAt },
	});
	await tx.noteCollaborator.createMany({
		data: drawings.map((room) => ({
			docId: room.docId,
			sourceWorkspaceId: room.sourceWorkspaceId,
			sourceNoteId: room.sourceNoteId,
			userId,
			role,
			revokedAt,
		})),
		skipDuplicates: true,
	});
}

/** `drawings` come from planNoteDrawings, so each one says what role it gets. */
async function writeDrawingRoles(tx, { userId, drawings, where, data }) {
	for (const role of ['VIEWER', 'EDITOR']) {
		const docIds = drawings.filter((room) => room.role === role).map((room) => room.docId);
		if (docIds.length === 0) continue;
		await tx.noteCollaborator.updateMany({
			where: { userId, docId: { in: docIds }, invitationId: null, ...where },
			data: { ...data, role },
		});
	}
}

/** The other half: somebody let back onto a note gets its drawings back with it. */
async function restoreDrawings(tx, { userId, drawings }) {
	await writeDrawingRoles(tx, { userId, drawings, where: {}, data: { revokedAt: null } });
}

/**
 * Somebody's role on the note changed, so it changes on its drawings. Never gives anything back:
 * rows that were taken away stay that way.
 *
 * Going down to view-only also covers the stray ones, or an editor could take a drawing off the
 * note's list first and go on editing it.
 */
async function changeDrawingRoles(tx, { userId, role, drawings, strayRowIds }) {
	await writeDrawingRoles(tx, { userId, drawings, where: { revokedAt: null }, data: {} });
	if (role === 'VIEWER' && strayRowIds.length > 0) {
		await tx.noteCollaborator.updateMany({ where: { id: { in: strayRowIds }, userId, revokedAt: null }, data: { role } });
	}
}

module.exports = {
	changeDrawingRoles,
	checkAttachedDrawingTarget,
	describeRoomContents,
	findDrawingsHeldThrough,
	findNoteDrawings,
	findViewOnlyDrawings,
	judgeRoomContents,
	judgeRoomNames,
	planNoteDrawings,
	readAttachedDrawingIds,
	readRegistryNoteIds,
	restoreDrawings,
	revokeDrawings,
	withDrawingRoles,
};
