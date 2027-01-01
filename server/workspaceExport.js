'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Workspace export, the server's half.
//
//   GET  /api/workspaces/:workspaceId/export/manifest
//     What's in the workspace for THIS person: its notes in order, the notes shared into it, and
//     its labels and collections.
//   POST /api/export/notes   { docIds: [...] }
//     The notes themselves, with the addresses of their photos and documents. Not tied to a
//     workspace, because a shared note and its drawings live in somebody else's.
//
// The server used to write the files too, from each note's plain-text copy. That lost every bit of
// formatting, and it was a second idea of what a note looks like in Markdown. Now it hands over the
// notes as they are and the browser writes them with the same converter "Export note" uses
// (src/core/export/).
//
// Notes come in small batches so that a dropped connection costs one batch rather than the export.
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');
const { attachmentNameExtension } = require('./attachmentNames');
const { assertRoomNotEncrypted } = require('./encryptedWorkspaces');
const { loadMarkupState, markupRoomName } = require('./markupRooms');
const { resolveDocAccess } = require('./noteShareRouter');

const NOTES_REGISTRY_ID = '__notes_registry__';
const LABELS_REGISTRY_ID = '__labels_registry__';
const COLLECTIONS_REGISTRY_ID = '__collections_registry__';
const SHARED_NOTE_PREFIX = 'shared-placement:';
const MAX_NOTES_PER_REQUEST = 50;

const uploadUrl = (relativePath) => `/uploads/${String(relativePath || '').replace(/\\/g, '/')}`;
const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * The saved and live copies of a room, together. Either one alone can be behind: the saved copy by
 * a few seconds of typing, the live one while it's still loading. Merging can't get that wrong.
 */
function mergeStates(saved, live) {
	const states = [saved, live].filter((state) => state?.length > 0).map((state) => new Uint8Array(state));
	if (states.length === 0) return null;
	return Buffer.from(states.length === 1 ? states[0] : Y.mergeUpdates(states));
}

async function readRoomState(prisma, persistence, docId) {
	const row = await prisma.document.findUnique({ where: { docId }, select: { state: true } });
	return mergeStates(row?.state, persistence?.readLiveDocState?.(docId));
}

/** What's drawn on a document version, or null when nothing is. */
async function readMarkupState(prisma, persistence, versionId) {
	const saved = await loadMarkupState(prisma, versionId);
	const state = mergeStates(saved?.state, persistence?.readLiveDocState?.(markupRoomName(versionId)));
	// Two bytes is a document nobody ever wrote anything in.
	return state && state.length > 2 ? state : null;
}

async function readRegistryRows(prisma, persistence, workspaceId, registryId, arrayName) {
	const state = await readRoomState(prisma, persistence, `${workspaceId}:${registryId}`);
	const doc = new Y.Doc();
	if (state) Y.applyUpdate(doc, new Uint8Array(state));
	return doc.getArray(arrayName).toArray();
}

async function buildExportManifest({ prisma, persistence, userId, workspaceId }) {
	const [order, labelRows, collectionRows, placements, preferences, reminders] = await Promise.all([
		readRegistryRows(prisma, persistence, workspaceId, NOTES_REGISTRY_ID, 'noteOrder'),
		readRegistryRows(prisma, persistence, workspaceId, LABELS_REGISTRY_ID, 'labels'),
		readRegistryRows(prisma, persistence, workspaceId, COLLECTIONS_REGISTRY_ID, 'collections'),
		prisma.noteSharePlacement.findMany({
			where: { userId, targetWorkspaceId: workspaceId, deletedAt: null, collaborator: { revokedAt: null } },
			include: { collaborator: true },
			orderBy: { createdAt: 'desc' },
		}),
		prisma.userPreference.findUnique({ where: { userId }, select: { noteColorsByNoteId: true, notePinsByDocId: true } }),
		prisma.noteReminder.findMany({ where: { userId, fired: false }, select: { docId: true, reminderAt: true } }),
	]);

	const colors = asObject(preferences?.noteColorsByNoteId);
	const pins = asObject(preferences?.notePinsByDocId);
	const reminderByDocId = new Map(reminders.map((row) => [row.docId, row.reminderAt]));
	const placementByAlias = new Map(placements.map((placement) => [`${SHARED_NOTE_PREFIX}${placement.id}`, placement]));

	const notes = [];
	const seen = new Set();
	const add = (noteId, docId, placement) => {
		if (seen.has(docId)) return;
		seen.add(docId);
		notes.push({
			noteId,
			docId,
			// Undefined means "ask the note". A null colour is somebody saying "no colour", on purpose.
			color: Object.hasOwn(colors, noteId) ? colors[noteId] : undefined,
			pinned: pins[docId] === true,
			reminderAt: reminderByDocId.get(docId)?.toISOString() ?? null,
			// A shared note keeps its labels and collection on the share, because those belong to the
			// person it was shared with and not to the note.
			shared: placement ? {
				collectionId: placement.collectionId || null,
				labelIds: Array.isArray(placement.labelIds) ? placement.labelIds.map(String) : [],
			} : null,
		});
	};
	for (const entry of order.map(String)) {
		if (!entry.startsWith(SHARED_NOTE_PREFIX)) {
			if (entry) add(entry, `${workspaceId}:${entry}`, null);
			continue;
		}
		// Somebody else's share can sit in a workspace's order. It isn't ours to export.
		const placement = placementByAlias.get(entry);
		if (placement) add(entry, placement.collaborator.docId, placement);
	}
	// A share can exist before the order has caught up with it.
	for (const [alias, placement] of placementByAlias) add(alias, placement.collaborator.docId, placement);

	const rowsOf = (rows, read) => rows.map(read).filter((row) => row.id && row.name);
	return {
		notes,
		labels: rowsOf(labelRows, (row) => ({ id: asText(row.get('id')), name: asText(row.get('name')) })),
		collections: rowsOf(collectionRows, (row) => ({
			id: asText(row.get('id')),
			name: asText(row.get('name')),
			parentId: asText(row.get('parentId')) || null,
		})),
	};
}

async function readDocuments(prisma, persistence, docId) {
	const documents = await prisma.noteDocument.findMany({
		where: { docId, deletedAt: null },
		include: { versions: { where: { deletedAt: null }, orderBy: { versionNumber: 'desc' }, take: 1 } },
		orderBy: { createdAt: 'asc' },
	});
	return Promise.all(documents.filter((document) => document.versions[0]).map(async (document) => {
		const latest = document.versions[0];
		const markup = await readMarkupState(prisma, persistence, latest.id);
		return {
			id: document.id,
			fileName: document.displayName ? `${document.displayName}${attachmentNameExtension(latest.fileName)}` : latest.fileName,
			mimeType: latest.mimeType,
			byteSize: latest.byteSize,
			url: uploadUrl(latest.originalPath),
			// An office file is marked up on its PDF copy, so that's what the marks have to be drawn on.
			pdfUrl: latest.viewPdfPath ? uploadUrl(latest.viewPdfPath) : latest.mimeType === 'application/pdf' ? uploadUrl(latest.originalPath) : null,
			markup: markup ? markup.toString('base64') : null,
		};
	}));
}

/**
 * Notes this person may open, with their files. Anything they can't is left out without a word:
 * the same answer for "not yours" and "doesn't exist".
 */
async function buildExportNotes({ prisma, persistence, session, docIds, resolveAccess = resolveDocAccess }) {
	const notes = [];
	for (const docId of docIds) {
		const access = await resolveAccess(prisma, session, docId);
		if (!access) continue;
		// After the access check, so it tells nobody anything about a note they can't open, and on
		// the resolved id, so an unprefixed one is checked too. The device exports encrypted notes.
		await assertRoomNotEncrypted(prisma, access.docId, 'export its notes (export them from the app instead)');
		const [state, images, documents] = await Promise.all([
			readRoomState(prisma, persistence, access.docId),
			prisma.noteImage.findMany({ where: { docId: access.docId, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
			readDocuments(prisma, persistence, access.docId),
		]);
		if (!state) continue;
		notes.push({
			docId: access.docId,
			state: state.toString('base64'),
			images: images.map((image) => ({
				id: image.id,
				fileName: image.fileName || '',
				mimeType: image.mimeType,
				byteSize: image.byteSize,
				url: uploadUrl(image.originalPath),
			})),
			documents,
		});
	}
	return notes;
}

module.exports = { MAX_NOTES_PER_REQUEST, buildExportManifest, buildExportNotes, mergeStates, readRoomState };
