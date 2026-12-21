'use strict';

/**
 * One request for the photos (or documents) of many notes at once.
 *
 * The Images and Documents galleries used to ask for every note in the workspace one request at a
 * time, six at once, and a note showed nothing until its turn came. After a Keep import that's a
 * thousand-odd round trips through Cloudflare on every open, so 75 photos took 20 seconds to appear,
 * and the same again on the next open. Offline it was instant, because offline skipped the asking.
 *
 * Access is still decided by the real per-note check (ensureMediaAccess), never re-derived here:
 * that rule is the one place that knows about workspace membership, collaborators and moved notes,
 * and a second copy of it is how notes leak. The trick is only WHICH notes get checked. The rows
 * are fetched first, and only notes that actually have something are checked, so a workspace of a
 * thousand notes with photos in fifty costs fifty checks instead of a thousand requests.
 *
 * A note with nothing comes back as an empty list without a check. That reveals nothing: the
 * answer for a note you can't open and a note that doesn't exist is the same empty list, and
 * room ids carry a random note id nobody can guess.
 */

const LIST_MANY_MAX_DOCS = 200;
const MAX_DOC_ID_LENGTH = 300;

/** The docIds from a request body, deduplicated. null when the body is malformed or too long. */
function readListManyDocIds(body) {
	if (!body || typeof body !== 'object' || !Array.isArray(body.docIds)) return null;
	const ids = [];
	const seen = new Set();
	for (const value of body.docIds) {
		if (typeof value !== 'string') continue;
		const trimmed = value.trim();
		if (!trimmed || trimmed.length > MAX_DOC_ID_LENGTH || seen.has(trimmed)) continue;
		seen.add(trimmed);
		ids.push(trimmed);
	}
	if (ids.length > LIST_MANY_MAX_DOCS) return null;
	return ids;
}

/**
 * @param {object} args
 * @param {string[]} args.rawDocIds          what the client asked for
 * @param {(rawDocId: string) => string|null} args.resolveRoomId  same normalisation the single route uses
 * @param {(roomIds: string[]) => Promise<Array<{docId: string}>>} args.findRows  rows for those rooms
 * @param {(rawDocId: string) => Promise<boolean>} args.canRead  the real access check
 * @param {(row: any) => any} args.mapRow
 * @returns {Promise<{ byDocId: Record<string, any[]>, denied: string[] }>}
 *   keyed by the id the client SENT, so it never has to know how the server normalised it.
 *   `denied` means the same as a 403 from the single route: keep what you have.
 */
async function listForManyDocs({ rawDocIds, resolveRoomId, findRows, canRead, mapRow }) {
	const byDocId = {};
	const denied = [];
	const rawIdsByRoom = new Map();
	for (const rawDocId of rawDocIds) {
		const roomId = resolveRoomId(rawDocId);
		if (!roomId) {
			// The single route answers this with a 403, so say the same thing.
			denied.push(rawDocId);
			continue;
		}
		byDocId[rawDocId] = [];
		const existing = rawIdsByRoom.get(roomId);
		if (existing) existing.push(rawDocId);
		else rawIdsByRoom.set(roomId, [rawDocId]);
	}
	if (rawIdsByRoom.size === 0) return { byDocId, denied };

	const rows = await findRows(Array.from(rawIdsByRoom.keys()));
	const rowsByRoom = new Map();
	for (const row of rows) {
		const list = rowsByRoom.get(row.docId);
		if (list) list.push(row);
		else rowsByRoom.set(row.docId, [row]);
	}

	await Promise.all(Array.from(rowsByRoom.entries()).map(async ([roomId, roomRows]) => {
		const rawIds = rawIdsByRoom.get(roomId) || [];
		if (rawIds.length === 0) return;
		const allowed = await canRead(rawIds[0]).catch(() => false);
		if (!allowed) {
			for (const rawDocId of rawIds) {
				delete byDocId[rawDocId];
				denied.push(rawDocId);
			}
			return;
		}
		const mapped = roomRows.map(mapRow).filter(Boolean);
		for (const rawDocId of rawIds) byDocId[rawDocId] = mapped;
	}));

	return { byDocId, denied };
}

module.exports = {
	LIST_MANY_MAX_DOCS,
	listForManyDocs,
	readListManyDocIds,
};
