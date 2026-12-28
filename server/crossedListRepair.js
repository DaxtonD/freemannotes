'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Repairs note lists that took each other's entries.
//
// The mix-up itself is blocked now (server/registryCrossover.js, src/core/roomNames.ts). This
// undoes what it already did: one workspace's list holding the SAME Yjs items as another's, each
// pointing at a note whose room is empty in the list it doesn't belong to, so every device draws it
// as a skeleton for ever.
//
// The rule, for an entry held by more than one workspace's list:
//   - it belongs to the one workspace where its note's room has content;
//   - it comes out of the others' lists, and their empty rooms for it are deleted;
//   - with content in both, or in neither, it is left exactly as it is and reported.
// Nothing else is touched. A list entry is a Yjs item, so removing one is a deletion that the
// devices pick up when they next sync; the server refuses any device trying to put it back.
//
// It runs as the server starts, before it takes connections: an open room is held in memory and
// written back over the database every few seconds, so a repair written only to the database could
// be undone. Through the room writer, so the Redis copy is replaced too. Once the lists are clean it
// finds nothing to do.
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');

const NOTES_REGISTRY_ID = '__notes_registry__';
const LIST_SUFFIX = `:${NOTES_REGISTRY_ID}`;
const ARRAYS = ['noteOrder', 'notesList'];

function noteIdOf(array, value) {
	if (array === 'noteOrder') return String(value ?? '').trim();
	return String(value && typeof value.get === 'function' ? value.get('id') ?? '' : '').trim();
}

/**
 * Every live entry of a saved note list, with the Yjs item id that identifies it.
 * @returns {Array<{ array: string, entryId: string, noteId: string }>}
 */
function listEntries(state) {
	const doc = new Y.Doc();
	try {
		Y.applyUpdate(doc, new Uint8Array(state));
		const out = [];
		for (const array of ARRAYS) {
			const type = doc.getArray(array);
			for (let item = type._start; item; item = item.right) {
				if (item.deleted || !item.countable) continue;
				item.content.getContent().forEach((value, i) => {
					out.push({ array, entryId: `${item.id.client}:${item.id.clock + i}`, noteId: noteIdOf(array, value) });
				});
			}
		}
		return out;
	} finally {
		doc.destroy();
	}
}

/** Entries held by more than one workspace's list: entryId -> { noteId, workspaces }. */
function findCrossedEntries(lists) {
	const holders = new Map();
	for (const { workspaceId, state } of lists) {
		let entries;
		try {
			entries = listEntries(state);
		} catch {
			// Not a list it can read (damaged, or not plain Yjs). Skipped, never guessed at.
			continue;
		}
		for (const entry of entries) {
			if (!entry.noteId) continue;
			let held = holders.get(entry.entryId);
			if (!held) {
				held = { noteId: entry.noteId, workspaces: new Set() };
				holders.set(entry.entryId, held);
			}
			held.workspaces.add(workspaceId);
		}
	}
	const crossed = new Map();
	for (const [entryId, held] of holders) {
		if (held.workspaces.size > 1) crossed.set(entryId, { noteId: held.noteId, workspaces: [...held.workspaces].sort() });
	}
	return crossed;
}

/** The rooms whose size decides where each crossed entry belongs. */
function roomsToMeasure(crossed) {
	const rooms = new Set();
	for (const { noteId, workspaces } of crossed.values()) {
		for (const workspaceId of workspaces) rooms.add(`${workspaceId}:${noteId}`);
	}
	return [...rooms];
}

/**
 * @param {Map<string, { noteId: string, workspaces: string[] }>} crossed
 * @param {Map<string, number>} sizes  stored bytes per room; a room with no row is absent
 * @returns {{
 *   removals: Array<{ workspaceId: string, entryIds: string[], noteIds: string[], livesIn: Record<string, number>, emptyRooms: number }>,
 *   undecided: Array<{ noteId: string, workspaces: string[], withContent: string[] }>,
 * }}
 *   `livesIn`: for the notes coming out of this list, how many live in each other workspace.
 *   `emptyRooms`: how many of this workspace's rooms for them exist and are empty (deleted on apply).
 */
function planCrossedListRepair(crossed, sizes) {
	const byWorkspace = new Map();
	const undecided = [];
	for (const [entryId, { noteId, workspaces }] of crossed) {
		const withContent = workspaces.filter((workspaceId) => (sizes.get(`${workspaceId}:${noteId}`) ?? 0) > 2);
		if (withContent.length !== 1) {
			undecided.push({ noteId, workspaces, withContent });
			continue;
		}
		const owner = withContent[0];
		for (const workspaceId of workspaces) {
			if (workspaceId === owner) continue;
			let removal = byWorkspace.get(workspaceId);
			if (!removal) {
				removal = { workspaceId, entryIds: new Set(), noteIds: new Set(), ownerOf: new Map() };
				byWorkspace.set(workspaceId, removal);
			}
			removal.entryIds.add(entryId);
			removal.noteIds.add(noteId);
			removal.ownerOf.set(noteId, owner);
		}
	}
	const removals = [...byWorkspace.values()]
		.map((removal) => {
			const livesIn = {};
			for (const owner of removal.ownerOf.values()) livesIn[owner] = (livesIn[owner] ?? 0) + 1;
			const emptyRooms = [...removal.noteIds].filter((noteId) => {
				const room = `${removal.workspaceId}:${noteId}`;
				return sizes.has(room) && sizes.get(room) <= 2;
			}).length;
			return {
				workspaceId: removal.workspaceId,
				entryIds: [...removal.entryIds].sort(),
				noteIds: [...removal.noteIds].sort(),
				livesIn,
				emptyRooms,
			};
		})
		.sort((a, b) => a.workspaceId.localeCompare(b.workspaceId));
	return { removals, undecided };
}

/**
 * Take the given entries out of a note list doc. Safe to run again: an entry already gone is
 * simply not found. Returns how many it removed.
 */
function removeEntries(doc, entryIds) {
	const wanted = entryIds instanceof Set ? entryIds : new Set(entryIds);
	let removed = 0;
	doc.transact(() => {
		for (const array of ARRAYS) {
			const type = doc.getArray(array);
			const indices = [];
			let index = 0;
			for (let item = type._start; item; item = item.right) {
				if (item.deleted || !item.countable) continue;
				const length = item.content.getContent().length;
				for (let i = 0; i < length; i += 1) {
					if (wanted.has(`${item.id.client}:${item.id.clock + i}`)) indices.push(index);
					index += 1;
				}
			}
			for (const at of indices.reverse()) type.delete(at, 1);
			removed += indices.length;
		}
	});
	return removed;
}

function listedNoteIds(state) {
	return new Set(listEntries(state).map((entry) => entry.noteId));
}

async function loadLists(prisma) {
	const rows = await prisma.document.findMany({
		where: { docId: { endsWith: LIST_SUFFIX } },
		select: { docId: true, state: true },
	});
	return rows
		.filter((row) => row.state && row.state.length > 0)
		.map((row) => ({ workspaceId: row.docId.slice(0, -LIST_SUFFIX.length), state: row.state }));
}

async function measureRooms(prisma, docIds) {
	if (docIds.length === 0) return new Map();
	const rows = await prisma.$queryRaw`SELECT doc_id AS "docId", octet_length(state)::int AS bytes FROM document WHERE doc_id = ANY(${docIds})`;
	return new Map(rows.map((row) => [row.docId, Number(row.bytes)]));
}

/**
 * Find crossed entries and, with `apply`, take them out and delete their empty rooms.
 *
 * @param {{ prisma: any, writer?: { changeRoom: Function }, apply?: boolean, log?: (line: string) => void }} args
 * @returns {Promise<{ removals: any[], undecided: any[], entriesRemoved: number, roomsDeleted: number }>}
 */
async function repairCrossedLists({ prisma, writer = null, apply = false, log = () => {} }) {
	const lists = await loadLists(prisma);
	const crossed = findCrossedEntries(lists);
	if (crossed.size === 0) return { removals: [], undecided: [], entriesRemoved: 0, roomsDeleted: 0 };
	const sizes = await measureRooms(prisma, roomsToMeasure(crossed));
	const { removals, undecided } = planCrossedListRepair(crossed, sizes);
	for (const item of undecided) {
		log(`[crossed-lists] left alone: note ${item.noteId} is listed in ${item.workspaces.length} workspaces and has content in ${item.withContent.length} of them`);
	}
	let entriesRemoved = 0;
	let roomsDeleted = 0;
	if (!apply || !writer) return { removals, undecided, entriesRemoved, roomsDeleted };

	for (const removal of removals) {
		const listRoom = `${removal.workspaceId}${LIST_SUFFIX}`;
		const removedHere = await writer.changeRoom(listRoom, removal.workspaceId, (doc) => removeEntries(doc, new Set(removal.entryIds)));
		entriesRemoved += removedHere;
		// An empty room for a note this list no longer names. One still named by another entry of
		// this list stays, empty or not.
		const after = await prisma.document.findUnique({ where: { docId: listRoom }, select: { state: true } });
		const stillListed = after?.state ? listedNoteIds(after.state) : new Set();
		const emptyRooms = removal.noteIds.filter((noteId) => !stillListed.has(noteId)).map((noteId) => `${removal.workspaceId}:${noteId}`);
		if (emptyRooms.length > 0) {
			roomsDeleted += Number(await prisma.$executeRaw`DELETE FROM document WHERE doc_id = ANY(${emptyRooms}) AND octet_length(state) <= 2`);
		}
		log(`[crossed-lists] ${listRoom}: removed ${removedHere} entries for ${removal.noteIds.length} notes that live in another workspace`);
	}
	return { removals, undecided, entriesRemoved, roomsDeleted };
}

module.exports = {
	findCrossedEntries,
	listEntries,
	planCrossedListRepair,
	removeEntries,
	repairCrossedLists,
	roomsToMeasure,
};
