'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Notes in bulk, for a device that hasn't got them yet.
//
//   POST /api/notes/states   { docIds: [...] }
//
// A note normally arrives over its own live connection, which is right for one you're looking at and
// hopeless for a thousand you aren't: every connection is a handshake, and only a handful of those
// get through per second. Somebody's 1,343 Google Keep notes took seven minutes to show up that way,
// on the same PC as the server. So a device meeting notes for the first time asks for them here, a
// hundred at a time, and keeps live connections for what's on the screen.
//
// What you get is exactly what the live connection would have sent: the note's own history, ready to
// merge into whatever the device has. The access rules are the live connection's too (server.js, "Yjs
// WebSocket setup"), checked once for the whole request rather than once per note.
//
// The answer is binary, because that's what notes are, and squeezed, because phones have two bars:
//
//   version, then how many notes: each its id and its state,
//   then how many ids didn't fit this time, so ask again.
//
// An id that's in neither list has nothing here for you. "Doesn't exist" and "isn't yours" are the
// same answer on purpose. The reader is src/core/noteStatesApi.ts.
// ─────────────────────────────────────────────────────────────────────────────

const { promisify } = require('node:util');
const zlib = require('node:zlib');
const encoding = require('lib0/encoding');
const { splitDocRoomId } = require('./noteShareRouter');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { mergeStates } = require('./workspaceExport');

const gzip = promisify(zlib.gzip);

const ANSWER_VERSION = 1;
const MAX_NOTES_PER_REQUEST = 100;
// Read from the database in slices, so a hundred big drawings can't all be in memory at once.
const NOTES_PER_READ = 20;
/** Once the answer is this big the rest waits for the next one. A bigger note still goes, by itself. */
const MAX_ANSWER_BYTES = 4 * 1024 * 1024;
const MAX_BODY_BYTES = 64 * 1024;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The notes out of these that this person may read, in the order they were asked for. */
async function findReadableRooms(prisma, userId, docIds) {
	const rooms = [...new Set(docIds)].map(splitDocRoomId).filter((room) => room && UUID.test(room.sourceWorkspaceId));
	const workspaceIds = [...new Set(rooms.map((room) => room.sourceWorkspaceId))];
	const memberships = await Promise.all(workspaceIds.map((id) => findLiveWorkspaceMembership(prisma, userId, id, { role: true })));
	const mine = new Set(workspaceIds.filter((_, index) => memberships[index]));
	const elsewhere = rooms.filter((room) => !mine.has(room.sourceWorkspaceId)).map((room) => room.docId);
	const shares = elsewhere.length > 0
		? await prisma.noteCollaborator.findMany({ where: { userId, docId: { in: elsewhere }, revokedAt: null }, select: { docId: true } })
		: [];
	const shared = new Set(shares.map((share) => share.docId));
	return rooms.filter((room) => mine.has(room.sourceWorkspaceId) || shared.has(room.docId));
}

/** @returns {Promise<{ notes: { docId: string, state: Uint8Array }[], later: string[] }>} */
async function readNoteStates({ prisma, persistence, userId, docIds, maxBytes = MAX_ANSWER_BYTES }) {
	const rooms = await findReadableRooms(prisma, userId, docIds);
	const notes = [];
	let bytes = 0;
	for (let start = 0; start < rooms.length; start += NOTES_PER_READ) {
		const slice = rooms.slice(start, start + NOTES_PER_READ);
		const rows = await prisma.document.findMany({
			where: { docId: { in: slice.map((room) => room.docId) } },
			select: { docId: true, workspaceId: true, state: true },
		});
		const saved = new Map(rows.map((row) => [row.docId, row]));
		for (const [index, room] of slice.entries()) {
			const row = saved.get(room.docId);
			if (row && String(row.workspaceId) !== room.sourceWorkspaceId) continue;
			// Live too: a note somebody is typing in right now is a few seconds ahead of its saved copy.
			const state = mergeStates(row?.state, persistence?.readLiveDocState?.(room.docId));
			if (!state) continue;
			if (notes.length > 0 && bytes + state.length > maxBytes) {
				return { notes, later: rooms.slice(start + index).map((unsent) => unsent.docId) };
			}
			notes.push({ docId: room.docId, state });
			bytes += state.length;
		}
	}
	return { notes, later: [] };
}

function encodeAnswer({ notes, later }) {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, ANSWER_VERSION);
	encoding.writeVarUint(encoder, notes.length);
	for (const note of notes) {
		encoding.writeVarString(encoder, note.docId);
		encoding.writeVarUint8Array(encoder, note.state);
	}
	encoding.writeVarUint(encoder, later.length);
	for (const docId of later) encoding.writeVarString(encoder, docId);
	return Buffer.from(encoding.toUint8Array(encoder));
}

async function readDocIds(req) {
	const chunks = [];
	let bytes = 0;
	for await (const chunk of req) {
		bytes += chunk.length;
		if (bytes > MAX_BODY_BYTES) return null;
		chunks.push(chunk);
	}
	let body;
	try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
	const docIds = body?.docIds;
	if (!Array.isArray(docIds) || docIds.length === 0 || docIds.length > MAX_NOTES_PER_REQUEST) return null;
	return docIds.every((docId) => typeof docId === 'string') ? docIds : null;
}

function jsonError(res, status, error) {
	res.statusCode = status;
	res.setHeader('Content-Type', 'application/json');
	res.end(JSON.stringify({ error }));
}

/** Synchronous on purpose, like the other routers: a Promise would look like "handled" to server.js. */
function createNoteStatesRouter(prisma, persistence) {
	async function respond(req, res) {
		try {
			// Somebody's notes shouldn't sit in the service worker's cache, or any other.
			res.setHeader('Cache-Control', 'no-store');
			const userId = req.auth?.userId;
			if (!userId) return jsonError(res, 401, 'Unauthorized');
			const docIds = await readDocIds(req);
			if (!docIds) return jsonError(res, 400, `Ask for 1 to ${MAX_NOTES_PER_REQUEST} notes`);
			const answer = encodeAnswer(await readNoteStates({ prisma, persistence, userId, docIds }));
			const squeeze = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
			res.statusCode = 200;
			res.setHeader('Content-Type', 'application/octet-stream');
			res.setHeader('Vary', 'Accept-Encoding');
			if (squeeze) res.setHeader('Content-Encoding', 'gzip');
			res.end(squeeze ? await gzip(answer) : answer);
		} catch (error) {
			console.error('[note-states] failed:', error);
			if (!res.headersSent) jsonError(res, 500, 'Internal server error');
		}
		return undefined;
	}

	return function handleNoteStatesRequest(req, res) {
		if (req.method !== 'POST' || new URL(req.url, 'http://localhost').pathname !== '/api/notes/states') return false;
		void respond(req, res);
		return true;
	};
}

module.exports = { MAX_NOTES_PER_REQUEST, createNoteStatesRouter, encodeAnswer, readNoteStates };
