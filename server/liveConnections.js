'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Whose sockets are open, so they can be closed when that person's access changes.
//
// Access to a room is checked once, when the socket connects. Without this, somebody removed from a
// workspace or a note, made view-only, or signed out went on reading and writing everything they
// already had open until their app happened to reconnect, which on a phone that stays open can be
// days.
//
// We don't try to work out here which rooms they lost: that's the connect-time check's job, and two
// copies of it would drift. Instead their sockets are closed and the app reconnects them, and each one
// comes back through that check. What they may still open reopens (view-only if that's what they are
// now); what they may not is refused with 1008, which the app already treats as access gone.
// ─────────────────────────────────────────────────────────────────────────────

/** Closed so the app reconnects and gets checked again. 1008 would make it give the room up. */
const CHECK_AGAIN_CODE = 4000;

const byUser = new Map();

/**
 * @param {import('ws').WebSocket} conn
 * @param {{ userId: string, kind: 'yjs' | 'metadata', room?: string | null }} entry
 */
function trackConnection(conn, entry) {
	const userId = String(entry.userId || '');
	if (!userId) return;
	const record = { conn, kind: entry.kind, room: entry.room ? String(entry.room) : null };
	let set = byUser.get(userId);
	if (!set) byUser.set(userId, (set = new Set()));
	set.add(record);
	conn.once('close', () => {
		set.delete(record);
		if (set.size === 0 && byUser.get(userId) === set) byUser.delete(userId);
	});
}

/** A workspace's rooms are `<workspaceId>:…`; markup rooms hang off a note, so they count for every workspace. */
function isInWorkspace(room, workspaceId) {
	return room.startsWith(`${workspaceId}:`) || room.startsWith('markup:');
}

/**
 * Close a person's sockets.
 * @param {string} userId
 * @param {{ workspaceId?: string, kinds?: string[], code?: number, reason?: string }} [which]
 *   no workspaceId means all of them; the default code makes the app reconnect.
 * @returns {number} how many were closed
 */
function closeConnectionsOf(userId, which = {}) {
	const set = byUser.get(String(userId || ''));
	if (!set) return 0;
	const { workspaceId, kinds, code = CHECK_AGAIN_CODE, reason = 'access-changed' } = which;
	let closed = 0;
	for (const record of [...set]) {
		if (kinds && !kinds.includes(record.kind)) continue;
		if (workspaceId && (record.kind !== 'yjs' || !record.room || !isInWorkspace(record.room, String(workspaceId)))) continue;
		try {
			record.conn.close(typeof code === 'function' ? code(record) : code, reason);
			closed += 1;
		} catch {
			// Already closing: its own close handler tidies up.
		}
	}
	return closed;
}

/** Somebody's access in a workspace changed: removed, role changed, a note taken off them. */
function accessChanged(userId, workspaceId) {
	return closeConnectionsOf(userId, { workspaceId, kinds: ['yjs'] });
}

module.exports = { CHECK_AGAIN_CODE, accessChanged, closeConnectionsOf, trackConnection };
