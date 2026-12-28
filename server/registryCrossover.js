'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// A workspace's lists (notes, labels, collections) only take entries written for them.
//
// A device once synced one workspace's whole note list into another workspace's room, in both
// directions: dozens of notes from someone's Personal workspace turned up in a shared one, titles
// and all (a note-list entry carries the title), and the shared workspace's notes turned up in
// Personal. Each pointed at a room that was empty in its new home, so every device drew them as
// skeletons for ever. Whatever on the device did it, on the wire it always looks the same: an
// update whose entries are the SAME Yjs items another workspace's list already holds.
//
// An entry written for a list (a new note, a note moved in, a reorder) is always a new item, from a
// Y.Doc whose client number nobody else has used: Yjs picks it at random per document and the app
// never sets it. So "these items already exist in another of this person's lists" is the whole
// test. No timing, no thresholds, nothing inferred from how many entries arrived.
//
// The server knows what each list holds by its state vector (per client, how many items it has
// seen). An incoming update whose items for some client start below what another list has already
// seen from that client is carrying items that list has. The person's other workspaces are looked up
// once, when the room is opened; a list that is open right now is read live instead.
//
// What it can't see: a list from a workspace the person is no longer in. Deletions alone are not
// checked either: a delete is how every ordinary removal arrives, and a stale list always carries
// new items too, so it is refused for those.
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');
const { canonicalUuid } = require('./canonicalUuid');

const REGISTRY_IDS = Object.freeze(['__notes_registry__', '__labels_registry__', '__collections_registry__']);

/** The close reason the app knows: throw away the local copy of this list and fetch it again. */
const REGISTRY_CROSSOVER_REASON = 'list-from-another-workspace';

/**
 * Which list a room is, and in which workspace; null for any other room.
 * @param {string} docName
 * @returns {{ workspaceId: string, registryId: string } | null}
 */
function registryRoomOf(docName) {
	const name = String(docName || '');
	const at = name.indexOf(':');
	if (at <= 0) return null;
	const workspaceId = name.slice(0, at);
	const registryId = name.slice(at + 1);
	if (!REGISTRY_IDS.includes(registryId)) return null;
	if (canonicalUuid(workspaceId) !== workspaceId) return null;
	return { workspaceId, registryId };
}

function readVector(bytes) {
	if (!bytes || !bytes.length) return new Map();
	try {
		return Y.decodeStateVector(new Uint8Array(bytes));
	} catch {
		return new Map();
	}
}

/**
 * The same kind of list in every other live workspace this person is in, with what its saved copy
 * has seen. Throws if the database does: the caller treats that like a room that failed to load,
 * rather than opening the room unchecked.
 *
 * @param {{ prisma: any, userId: string, docName: string }} args
 * @returns {Promise<Array<{ docName: string, savedVector: Map<number, number> }>>}
 */
async function loadOtherRegistries({ prisma, userId, docName }) {
	const room = registryRoomOf(docName);
	if (!prisma || !userId || !room) return [];
	const memberships = await prisma.workspaceMember.findMany({
		where: { userId, workspace: { is: { deletedAt: null } } },
		select: { workspaceId: true },
	});
	const names = [...new Set(memberships.map((m) => String(m.workspaceId)))]
		.filter((workspaceId) => workspaceId !== room.workspaceId)
		.map((workspaceId) => `${workspaceId}:${room.registryId}`);
	if (names.length === 0) return [];
	const rows = await prisma.document.findMany({
		where: { docId: { in: names } },
		select: { docId: true, stateVector: true },
	});
	const saved = new Map(rows.map((row) => [row.docId, row.stateVector]));
	return names.map((name) => ({ docName: name, savedVector: readVector(saved.get(name)) }));
}

/**
 * The check for one connection.
 *
 * @param {{ others: Array<{ docName: string, savedVector: Map<number, number> }>, liveDocs?: Map<string, any> }} args
 *   `liveDocs` is the server's map of open rooms; an open list is ahead of its saved copy.
 * @returns {(update: Uint8Array) => ({ from: string, clients: number } | null)}
 *   Null for an update this list may take; otherwise which list already has its items.
 */
function createRegistryCrossoverCheck({ others, liveDocs = null }) {
	const lists = Array.isArray(others) ? others : [];
	return (update) => {
		let meta;
		try {
			meta = Y.parseUpdateMeta(update);
		} catch {
			// Not a readable update. Applying it fails the same way, and is reported there.
			return null;
		}
		if (meta.from.size === 0) return null;
		for (const other of lists) {
			const live = liveDocs && typeof liveDocs.get === 'function' ? liveDocs.get(other.docName) : null;
			const seen = live ? Y.decodeStateVector(Y.encodeStateVector(live)) : other.savedVector;
			if (!seen || seen.size === 0) continue;
			let clients = 0;
			for (const [client, fromClock] of meta.from) {
				if ((seen.get(client) ?? 0) > fromClock) clients += 1;
			}
			if (clients > 0) return { from: other.docName, clients };
		}
		return null;
	};
}

/**
 * Apply a client's update to a list's room, unless it carries another list's entries.
 *
 * @param {{ update: Uint8Array, doc: any, origin: any, check: ((update: Uint8Array) => any) | null }} args
 * @returns {{ applied: boolean, crossed: { from: string, clients: number } | null }}
 */
function applyRegistryUpdate({ update, doc, origin, check }) {
	const crossed = check ? check(update) : null;
	if (crossed) return { applied: false, crossed };
	try {
		Y.applyUpdate(doc, update, origin);
	} catch (error) {
		// What y-protocols' readSyncStep2/readUpdate do with an update that won't apply.
		console.error('Caught error while handling a Yjs update', error);
	}
	return { applied: true, crossed: null };
}

module.exports = {
	REGISTRY_CROSSOVER_REASON,
	REGISTRY_IDS,
	applyRegistryUpdate,
	createRegistryCrossoverCheck,
	loadOtherRegistries,
	registryRoomOf,
};
