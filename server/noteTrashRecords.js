'use strict';

// When an ordinary note went into the trash, and who put it there, as the server saw it happen.
//
// The trash auto-delete (trashCleanup.js) used to go by `trashed` and `trashedAt` inside the note.
// The date there is whatever the last device to write it said: a phone with its clock wrong, a copy
// that was offline for a month. Deleting something for good is too final to hang on that.
//
// So the server keeps its own row (note_trash): the time it saw the note go into the trash, from its
// own clock, and the person whose connection delivered that change. The scheduler goes by the row,
// and only acts on a trash by someone who can edit the workspace's notes as a member of it. Someone a
// single note is shared with leaves it rather than trashing it (that's what trashing a shared note
// does in the app), so a trashed flag from them isn't the workspace's decision to make.
//
// How a change is judged:
//   - Only a change to `trashed` counts, read from the change itself (action/oldValue), never from
//     the value alone: a note loading from storage "adds" trashed:true exactly like a live trash
//     would. See tests/yjs-metadata-change-semantics.test.js.
//   - Into the trash: recorded only when a person's connection delivered it (the transaction origin
//     is their socket). Anything else (loading from storage, the import, a server-side writer) is
//     left to the scheduler, which stamps a note it finds in the trash with no row as of that
//     moment, so it gets its full retention from then.
//   - Out of the trash: the row goes, whoever did it. Keeping a note is always the safe direction.
//
// Writes for one note run in order, so a quick trash-then-restore can't land the other way round, and
// a newer change replaces one still waiting, since only the latest state matters.

/**
 * @param {object} deps
 * @param {any} deps.prisma
 * @param {(origin: unknown) => string | null} deps.connectionUserId  Who a transaction origin signed in as.
 * @param {() => number} [deps.now]
 */
function createNoteTrashRecorder({ prisma, connectionUserId, now = Date.now }) {
	const watched = new WeakSet();
	/**
	 * Per note: the write in flight, and the one to run after it. Only the latest state matters, so a
	 * newer change replaces a write that hasn't started: flipping a note in and out of the trash as
	 * fast as a connection allows costs at most two writes in hand, not one queued per flip.
	 * @type {Map<string, { running: Promise<void> | null, next: (() => Promise<unknown>) | null }>}
	 */
	const pending = new Map();

	function pump(docId, entry) {
		const write = entry.next;
		entry.next = null;
		entry.running = Promise.resolve()
			.then(write)
			.catch((err) => {
				console.warn(`[note-trash] Failed to record trash state for ${docId}:`, err && err.message ? err.message : String(err));
			})
			.then(() => {
				entry.running = null;
				if (entry.next) pump(docId, entry);
				else pending.delete(docId);
			});
	}

	function enqueue(docId, write) {
		let entry = pending.get(docId);
		if (!entry) {
			entry = { running: null, next: null };
			pending.set(docId, entry);
		}
		entry.next = write;
		if (!entry.running) pump(docId, entry);
	}

	/**
	 * Starts watching a note room's doc. Safe to call more than once for the same doc.
	 * @param {import('yjs').Doc} doc
	 * @param {string} docName  `<workspaceId>:<noteId>`
	 */
	function watch(doc, docName) {
		if (!doc || watched.has(doc)) return;
		const separator = typeof docName === 'string' ? docName.indexOf(':') : -1;
		if (separator <= 0) return;
		const workspaceId = docName.slice(0, separator);
		const noteId = docName.slice(separator + 1);
		if (!noteId || noteId.startsWith('__')) return;
		watched.add(doc);

		const metadata = doc.getMap('metadata');
		metadata.observe((event) => {
			const change = event.changes.keys.get('trashed');
			if (!change) return;
			const wasTrashed = change.oldValue === true;
			const isTrashed = metadata.get('trashed') === true;
			if (wasTrashed === isTrashed) return;
			if (isTrashed) {
				let userId = null;
				try {
					userId = connectionUserId(event.transaction.origin) || null;
				} catch {
					userId = null;
				}
				if (!userId) return;
				const trashedAt = new Date(now());
				enqueue(docName, () =>
					prisma.noteTrash.upsert({
						where: { docId: docName },
						create: { docId: docName, workspaceId, trashedAt, trashedByUserId: userId },
						update: { trashedAt, trashedByUserId: userId },
					})
				);
			} else {
				enqueue(docName, () => prisma.noteTrash.deleteMany({ where: { docId: docName } }));
			}
		});
	}

	/** Resolves once every write queued so far has finished. For tests and shutdown. */
	async function settled() {
		while (pending.size > 0) {
			await Promise.all([...pending.values()].map((entry) => entry.running));
		}
	}

	return { watch, settled };
}

module.exports = { createNoteTrashRecorder };
