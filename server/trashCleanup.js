'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// trashCleanup.js – Server-side automatic cleanup of expired trashed notes.
//
// Every workspace, each by its owner's "delete after" preference (Preferences > Trash). A note in the
// trash longer than that is deleted for good: its rows, its share links, and its place in the
// workspace's note list, which changes in the open copy too so anyone looking sees it go.
//
// It runs every hour (and 30 seconds after the server starts).
//
// What this used to do, and why it's written down: it cleaned ONE workspace, the persistence adapter's
// legacy default, so nobody's real workspace was ever cleaned and trashed notes stayed on the server
// for ever. It also read a stored 0 ("never") as "use the 30-day default", looked for the note list
// under a name without its workspace, and cleared the cache under the wrong key. The same rules as
// "Empty trash now" (POST /api/trash/empty) now apply, plus the delete route's tombstone, so a note
// open somewhere can't be written straight back after it's deleted.
//
// WHEN a note went into the trash comes from the server's own record (note_trash, written by
// noteTrashRecords.js as it sees the change arrive), never from the trashed date inside the note,
// which is whatever the last device to write it said. And only a trash by someone who can edit the
// workspace's notes as a member counts: someone a single note is shared with leaves it rather than
// trashing it, so a trashed flag from them isn't the workspace's decision. Such a note stays in the
// owner's trash until somebody restores it or empties the trash.
//
// A note found in the trash with no record (trashed before the record existed, or by the import) is
// stamped then, and gets its full retention from that moment. So the first run after this arrived
// deletes nothing that was already in the trash; that comes one retention period later.
//
// Dependencies:
//   - @prisma/client (PostgreSQL ORM)
//   - yjs (for decoding binary doc state to read metadata)
//   - ioredis (optional — used to invalidate Redis cache entries)
// ─────────────────────────────────────────────────────────────────────────────

const Y = require('yjs');
const { docs: liveDocs } = require('y-websocket/bin/utils');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { canEditWorkspaceContent } = require('./workspaceRoles');

// ── Configuration constants ─────────────────────────────────────────────────

/** Default cleanup interval in milliseconds (60 minutes). */
const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/** Delay before first cleanup run after server boot (30 seconds). */
const INITIAL_DELAY_MS = 30 * 1000;

/** The registry rooms (must match DocumentManager). None of them is a note. */
const NOTES_REGISTRY_ID = '__notes_registry__';
const REGISTRY_IDS = ['__notes_registry__', '__collections_registry__', '__labels_registry__'];

/** Default retention period if no user preference exists (30 days). */
const DEFAULT_DELETE_AFTER_DAYS = 30;

/** Persisted sentinel for "never auto-delete trashed notes". */
const NEVER_DELETE_AFTER_DAYS = 0;

/** Maximum time (ms) to wait for a Redis operation before giving up. */
const REDIS_TIMEOUT_MS = 3000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The trash retention for a workspace, from its owner's preference: days, or NEVER_DELETE_AFTER_DAYS
 * for "never". No preference means the default. 0 is how "never" is stored (preferencesRouter.js),
 * so it has to be read as never, not as "missing".
 */
async function readDeleteAfterDays(prisma, workspaceId) {
	const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } });
	const ownerUserId = ws?.ownerUserId || null;
	const pref = ownerUserId
		? await prisma.userPreference.findUnique({ where: { userId: ownerUserId }, select: { deleteAfterDays: true } })
		: null;
	if (!pref || typeof pref.deleteAfterDays !== 'number' || !Number.isInteger(pref.deleteAfterDays) || pref.deleteAfterDays < 0) {
		return DEFAULT_DELETE_AFTER_DAYS;
	}
	return pref.deleteAfterDays;
}

/**
 * Deletes encrypted notes whose time in the trash has run out (encrypted-workspaces-plan.md, decision
 * 45d). The server can't read an encrypted note, so it goes by the time it stamped when the device
 * said "trashed" (encrypted_note_trash, server/encryptedNoteFacts.js). Each note is tombstoned in the
 * same transaction as its rows go, so no copy still open can write it back, and
 * `onEncryptedRoomDeleted` closes those copies; their devices then take it out of the note list, which
 * only a device can edit.
 *
 * @returns {Promise<number>} Notes deleted.
 */
async function purgeExpiredEncryptedTrash({ prisma, onEncryptedRoomDeleted = null, now = Date.now() }) {
	if (!prisma.encryptedNoteTrash) return 0;
	const workspaces = await prisma.encryptedNoteTrash.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } });
	let deleted = 0;
	for (const { workspaceId } of workspaces) {
		let days;
		try {
			days = await readDeleteAfterDays(prisma, workspaceId);
		} catch (err) {
			console.warn(`[trash-cleanup] could not read the retention for encrypted workspace ${workspaceId}, skipping it:`, err.message);
			continue;
		}
		if (days <= NEVER_DELETE_AFTER_DAYS) continue;
		const cutoff = new Date(now - days * DAY_MS);
		const expired = await prisma.encryptedNoteTrash.findMany({
			where: { workspaceId, trashedAt: { lt: cutoff } },
			select: { docId: true },
		});
		for (const { docId } of expired) {
			try {
				await prisma.$transaction(async (tx) => {
					await tx.deletedEncryptedRoom.upsert({ where: { docId }, create: { docId, workspaceId }, update: {} });
					await tx.shareAccessToken.deleteMany({ where: { entityType: 'NOTE', entityId: docId } });
					// Cascades to the trash row and everything the relay stored.
					await tx.document.deleteMany({ where: { docId, workspaceId } });
				});
			} catch (err) {
				console.warn(`[trash-cleanup] could not delete expired encrypted note ${docId}:`, err.message);
				continue;
			}
			deleted += 1;
			if (typeof onEncryptedRoomDeleted === 'function') {
				try {
					onEncryptedRoomDeleted(docId);
				} catch (err) {
					console.warn('[trash-cleanup] could not close a deleted room on the relay:', err.message);
				}
			}
		}
	}
	if (deleted > 0) console.info(`[trash-cleanup] deleted ${deleted} expired encrypted note(s)`);
	return deleted;
}

/**
 * Is the note in the trash? Only that, from the note: when it went there comes from the server's own
 * record, never from the note's trashedAt, which is whatever the last device to write it said.
 */
function isTrashed(doc) {
	return doc.getMap('metadata').get('trashed') === true;
}

/** Removes these note ids from a registry doc's notesList and noteOrder. Returns whether it changed. */
function removeNotesFromRegistry(doc, noteIds) {
	const remove = new Set(noteIds);
	let changed = false;
	doc.transact(() => {
		const notesList = doc.getArray('notesList');
		for (let index = notesList.length - 1; index >= 0; index -= 1) {
			const item = notesList.get(index);
			const id = typeof item?.get === 'function' ? String(item.get('id') ?? '').trim() : String(item ?? '').trim();
			if (remove.has(id)) {
				notesList.delete(index, 1);
				changed = true;
			}
		}
		const noteOrder = doc.getArray('noteOrder');
		for (let index = noteOrder.length - 1; index >= 0; index -= 1) {
			if (remove.has(String(noteOrder.get(index) ?? '').trim())) {
				noteOrder.delete(index, 1);
				changed = true;
			}
		}
	});
	return changed;
}

/**
 * Wraps a promise with a timeout so Redis calls don't hang indefinitely.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error('Redis operation timed out')), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Creates and starts the trash cleanup scheduler.
 *
 * @param {object} deps — Injected dependencies.
 * @param {import('@prisma/client').PrismaClient} deps.prisma — Prisma client.
 * @param {import('./YjsPersistenceAdapter').YjsPersistenceAdapter} [deps.adapter] — Persistence adapter (for its Redis cache keys).
 * @param {import('ioredis').Redis | null} [deps.redis] — Optional Redis client for cache invalidation.
 * @param {number} [deps.intervalMs] — Cleanup interval in ms (default: 60 min).
 * @param {(docId: string) => void} [deps.onNoteDocumentDeleted] — Tombstones a note so a live room can't write it back.
 * @param {() => number} [deps.now] — The clock, for tests.
 * @returns {{ stop: () => void, runNow: () => Promise<number> }}
 */
function createTrashCleanup({ prisma, adapter = null, redis = null, intervalMs = DEFAULT_CLEANUP_INTERVAL_MS, onNoteDocumentDeleted = null, onEncryptedRoomDeleted = null, now = Date.now }) {
	/** @type {ReturnType<typeof setInterval> | null} */
	let intervalTimer = null;

	/** @type {ReturnType<typeof setTimeout> | null} */
	let initialTimer = null;

	/** The adapter's cache keys for a doc, in both of the forms it may have written. */
	function cacheKeys(docId, workspaceId) {
		if (!adapter || typeof adapter._redisKey !== 'function') return [];
		return [...new Set([adapter._redisKey(docId, workspaceId), adapter._redisKey(docId, null)])];
	}

	async function dropFromCache(docIds, workspaceId) {
		if (!redis) return;
		for (const docId of docIds) {
			for (const key of cacheKeys(docId, workspaceId)) {
				try {
					await withTimeout(redis.del(key), REDIS_TIMEOUT_MS);
				} catch (err) {
					console.warn(`[trash-cleanup] Failed to invalidate Redis cache for ${key}:`, err.message);
				}
			}
		}
	}

	/** Cleans one workspace. Returns the number of notes deleted. */
	async function cleanWorkspace(workspaceId, cycleStart) {
		const deleteAfterDays = await readDeleteAfterDays(prisma, workspaceId);
		if (deleteAfterDays <= NEVER_DELETE_AFTER_DAYS) return 0;
		const cutoff = cycleStart - deleteAfterDays * DAY_MS;
		const registryDocIds = new Set(REGISTRY_IDS.map((id) => `${workspaceId}:${id}`));

		// The server's records are read BEFORE the notes. A record written while this runs (someone
		// trashed a note a moment ago) is then not in this list, so it can't be swept as stale below
		// and come back next cycle as one with nobody behind it.
		const records = await prisma.noteTrash.findMany({
			where: { workspaceId },
			select: { docId: true, trashedAt: true, trashedByUserId: true },
		});
		const recordByDocId = new Map(records.map((record) => [record.docId, record]));

		const rows = await prisma.document.findMany({
			where: { workspaceId },
			select: { id: true, docId: true, state: true },
		});

		/** Notes in the trash right now. */
		const trashed = [];
		/** Notes the trashed check couldn't read: their records are left alone. */
		const unreadable = new Set();
		for (const row of rows) {
			if (registryDocIds.has(row.docId) || REGISTRY_IDS.includes(row.docId)) continue;
			// A note open on someone's screen is judged by that copy: it may have been restored a moment
			// ago and not saved yet.
			const live = liveDocs.get(row.docId) || null;
			let inTrash = false;
			try {
				if (live) {
					inTrash = isTrashed(live);
				} else if (row.state && row.state.length > 0) {
					const doc = new Y.Doc();
					Y.applyUpdate(doc, new Uint8Array(row.state));
					inTrash = isTrashed(doc);
					doc.destroy();
				}
			} catch (err) {
				console.warn(`[trash-cleanup] Failed to decode doc ${row.docId}:`, err.message);
				unreadable.add(row.docId);
				continue;
			}
			if (inTrash) trashed.push(row);
		}
		const trashedDocIds = new Set(trashed.map((row) => row.docId));

		// A record for a note that isn't in the trash now: restored by a path that doesn't go through a
		// live room, or the note is gone. Matched on its time too, so a record rewritten since it was
		// read (trashed again just now) is kept.
		const stale = records.filter((record) => !trashedDocIds.has(record.docId) && !unreadable.has(record.docId));
		if (stale.length > 0) {
			await prisma.noteTrash.deleteMany({
				where: { OR: stale.map((record) => ({ docId: record.docId, trashedAt: record.trashedAt })) },
			});
		}

		// In the trash with no record: trashed before records existed, or by the import. The clock
		// starts now, so it gets its full retention from here; nothing is deleted on a date from a device.
		const unseen = trashed.filter((row) => !recordByDocId.has(row.docId));
		if (unseen.length > 0) {
			await prisma.noteTrash.createMany({
				data: unseen.map((row) => ({ docId: row.docId, workspaceId, trashedAt: new Date(cycleStart), trashedByUserId: null })),
				skipDuplicates: true,
			});
		}

		// Whose trash counts: a member of this workspace who can edit its notes and isn't disabled.
		// Checked now, not when they trashed it, so someone removed since no longer empties anyone's
		// trash. A note whose trash doesn't count stays in the trash until someone acts on it.
		const trasherIds = [...new Set(records.map((record) => record.trashedByUserId).filter(Boolean))];
		const editingMembers = new Set();
		if (trasherIds.length > 0) {
			const members = await prisma.workspaceMember.findMany({
				where: { workspaceId, userId: { in: trasherIds } },
				select: { userId: true, role: true, user: { select: { disabled: true } } },
			});
			for (const member of members) {
				if (canEditWorkspaceContent(member.role) && member.user && member.user.disabled !== true) editingMembers.add(member.userId);
			}
		}

		const expired = trashed.filter((row) => {
			const record = recordByDocId.get(row.docId);
			if (!record) return false;
			const trashedAtMs = new Date(record.trashedAt).getTime();
			if (!Number.isFinite(trashedAtMs) || trashedAtMs > cutoff) return false;
			return record.trashedByUserId === null || editingMembers.has(record.trashedByUserId);
		});
		if (expired.length === 0) return 0;

		const expiredDocIds = expired.map((row) => row.docId);
		const noteIds = expiredDocIds.map((docId) => docId.slice(workspaceId.length + 1));

		// Tombstone FIRST, as the delete route does: a room still open would otherwise write the note back
		// when its last connection closes.
		if (typeof onNoteDocumentDeleted === 'function') {
			for (const docId of expiredDocIds) {
				try {
					onNoteDocumentDeleted(docId);
				} catch (err) {
					console.warn('[trash-cleanup] Failed to record delete tombstone:', err.message);
				}
			}
		}

		const registryDocId = `${workspaceId}:${NOTES_REGISTRY_ID}`;
		await prisma.$transaction(async (tx) => {
			// Collaborators lose access first, so their apps stop trying to sync notes that are gone.
			await tx.noteCollaborator.updateMany({
				where: { docId: { in: expiredDocIds }, revokedAt: null },
				data: { revokedAt: new Date(cycleStart) },
			});
			await tx.shareAccessToken.deleteMany({ where: { entityType: 'NOTE', entityId: { in: expiredDocIds } } });
			await tx.shareToken.deleteMany({ where: { docId: { in: expiredDocIds } } });
			await tx.document.deleteMany({ where: { id: { in: expired.map((row) => row.id) } } });
			await tx.noteTrash.deleteMany({ where: { docId: { in: expiredDocIds } } });

			// The note list: from the open copy if there is one (it's the freshest), else the stored one.
			const registryRow = await tx.document.findUnique({ where: { docId: registryDocId }, select: { id: true, state: true } });
			const registry = new Y.Doc();
			const liveRegistry = liveDocs.get(registryDocId) || null;
			if (liveRegistry) Y.applyUpdate(registry, Y.encodeStateAsUpdate(liveRegistry));
			else if (registryRow?.state && registryRow.state.length > 0) Y.applyUpdate(registry, new Uint8Array(registryRow.state));
			if (registryRow?.id && removeNotesFromRegistry(registry, noteIds)) {
				await tx.document.update({
					where: { id: registryRow.id },
					data: { state: Buffer.from(Y.encodeStateAsUpdate(registry)), stateVector: Buffer.from(Y.encodeStateVector(registry)) },
				});
			}
			registry.destroy();
		});

		// Everyone looking at the workspace sees the notes go.
		const liveRegistry = liveDocs.get(registryDocId);
		if (liveRegistry) removeNotesFromRegistry(liveRegistry, noteIds);

		await dropFromCache([...expiredDocIds, registryDocId], workspaceId);
		return expired.length;
	}

	/**
	 * One cycle over every workspace. Shared With Me holds placements, not notes of its own, so it's
	 * skipped; a deleted workspace has its own cleanup (workspaceCleanup.js).
	 *
	 * @returns {Promise<number>} Number of notes permanently deleted.
	 */
	async function runCleanupCycle() {
		const cycleStart = now();
		let workspaces;
		try {
			workspaces = await prisma.workspace.findMany({ where: { deletedAt: null }, select: { id: true, systemKind: true } });
		} catch (err) {
			console.error('[trash-cleanup] Failed to list workspaces:', err.message);
			return 0;
		}
		let deleted = 0;
		let failed = 0;
		for (const workspace of workspaces) {
			if (workspace.systemKind === 'SHARED_WITH_ME') continue;
			try {
				// Its notes can't be read here; purgeExpiredEncryptedTrash goes by the server's stamps instead.
				if (await isWorkspaceEncrypted(prisma, workspace.id)) continue;
				deleted += await cleanWorkspace(workspace.id, cycleStart);
			} catch (err) {
				failed += 1;
				console.error(`[trash-cleanup] Workspace ${workspace.id} failed:`, err.message);
			}
		}
		// One line a cycle, not one per workspace.
		console.info(
			`[trash-cleanup] Cycle complete in ${now() - cycleStart}ms — ${deleted} notes permanently deleted ` +
				`across ${workspaces.length} workspaces${failed ? ` (${failed} failed)` : ''}`
		);
		return deleted;
	}

	// Both kinds each time: encrypted workspaces by their server-stamped dates, then everything else.
	async function runAllCleanup() {
		let encrypted = 0;
		try {
			encrypted = await purgeExpiredEncryptedTrash({ prisma, onEncryptedRoomDeleted, now: now() });
		} catch (err) {
			console.error('[trash-cleanup] encrypted cycle failed:', err.message);
		}
		return encrypted + (await runCleanupCycle());
	}

	// ── Schedule periodic cleanup ───────────────────────────────────────────

	// Delay the first run to allow the server to finish booting.
	initialTimer = setTimeout(() => {
		initialTimer = null;
		runAllCleanup().catch((err) => {
			console.error('[trash-cleanup] Initial cycle failed:', err.message);
		});

		// Schedule subsequent runs at the configured interval.
		intervalTimer = setInterval(() => {
			runAllCleanup().catch((err) => {
				console.error('[trash-cleanup] Periodic cycle failed:', err.message);
			});
		}, intervalMs);
	}, INITIAL_DELAY_MS);

	console.info(
		`[trash-cleanup] Scheduler started — ` +
		`initial run in ${INITIAL_DELAY_MS / 1000}s, then every ${intervalMs / 60000} min`
	);

	return {
		/**
		 * Stops the cleanup scheduler. Call this on graceful shutdown.
		 */
		stop() {
			if (initialTimer) {
				clearTimeout(initialTimer);
				initialTimer = null;
			}
			if (intervalTimer) {
				clearInterval(intervalTimer);
				intervalTimer = null;
			}
			console.info('[trash-cleanup] Scheduler stopped');
		},

		/**
		 * Triggers an immediate cleanup cycle (useful for testing or manual invocation).
		 * @returns {Promise<number>} Number of notes permanently deleted.
		 */
		runNow: runAllCleanup,
	};
}

module.exports = { createTrashCleanup, purgeExpiredEncryptedTrash, readDeleteAfterDays };
