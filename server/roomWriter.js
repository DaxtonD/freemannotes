'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Changing a Yjs room from the server, safely, whether or not anybody has it open.
//
// There are two copies of a room: the saved one in PostgreSQL and, while a tab is connected, a live
// one in memory that gets written over the saved one every few seconds. Writing only to the
// database is how the importer's new labels used to vanish: any open tab's copy had never heard of
// them, and the next save put the old list back.
//
// So a change is made on top of both copies merged, handed to the live room as an update (its
// clients see it straight away), and saved only if nobody else saved in the meantime. If somebody
// did, the whole thing runs again on the newer copy. That means a `change` can run more than once:
// it has to be the "make sure X is there" kind, not the "add one more X" kind.
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');
const { assertRoomNotEncrypted, assertWorkspaceNotEncrypted } = require('./encryptedWorkspaces');

const MAX_ATTEMPTS = 8;

function createRoomWriter({ prisma, persistence }) {
	// Two writes to one room from this process take turns instead of making each other start over.
	const queues = new Map();

	async function apply(docId, workspaceId, change) {
		// This builds the change as plaintext Yjs, which an encrypted room must never hold. Both ids are
		// checked: the room's own prefix and the workspace the caller says it's writing into.
		await assertRoomNotEncrypted(prisma, docId, 'change a note itself');
		await assertWorkspaceNotEncrypted(prisma, workspaceId, 'change a note itself');
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
			const row = await prisma.document.findUnique({ where: { docId }, select: { state: true, stateVector: true } });
			const doc = new Y.Doc();
			if (row?.state?.length > 0) Y.applyUpdate(doc, new Uint8Array(row.state));
			const live = persistence?.readLiveDocState?.(docId);
			if (live) Y.applyUpdate(doc, live);

			const before = Y.encodeStateVector(doc);
			let result;
			doc.transact(() => { result = change(doc); });
			const update = Y.encodeStateAsUpdate(doc, before);
			persistence?.applyExternalUpdate?.(docId, update);

			const state = Buffer.from(Y.encodeStateAsUpdate(doc));
			const stateVector = Buffer.from(Y.encodeStateVector(doc));
			if (!(await save(docId, workspaceId, row, state, stateVector))) continue;
			// Again, for a tab that connected while we were saving and loaded the copy from before.
			// Applying an update twice does nothing the second time.
			persistence?.applyExternalUpdate?.(docId, update);
			await persistence?.writeDocToCache?.(docId, workspaceId, state);
			return result;
		}
		throw new Error(`Could not save ${docId}: somebody else kept saving it first`);
	}

	/** True if saved, false if the row isn't the one we read any more. */
	async function save(docId, workspaceId, row, state, stateVector) {
		if (row) {
			const { count } = await prisma.document.updateMany({
				where: { docId, stateVector: row.stateVector },
				data: { state, stateVector },
			});
			return count > 0;
		}
		try {
			await prisma.document.create({ data: { docId, workspaceId, state, stateVector } });
			return true;
		} catch (error) {
			if (error?.code === 'P2002') return false;
			throw error;
		}
	}

	/**
	 * @template T
	 * @param {string} docId
	 * @param {string} workspaceId
	 * @param {(doc: import('yjs').Doc) => T} change - May run more than once. See the top of this file.
	 * @returns {Promise<T>}
	 */
	function changeRoom(docId, workspaceId, change) {
		const previous = queues.get(docId) ?? Promise.resolve();
		const work = previous.catch(() => undefined).then(() => apply(docId, workspaceId, change));
		queues.set(docId, work);
		const forget = () => { if (queues.get(docId) === work) queues.delete(docId); };
		work.then(forget, forget);
		return work;
	}

	return { changeRoom };
}

module.exports = { createRoomWriter };
