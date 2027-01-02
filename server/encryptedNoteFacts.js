'use strict';

// The plain facts a device tells the server about an encrypted note, because the server can't read
// them out of the note itself (encrypted-workspaces-plan.md section 9, decisions 15 and 45b).
//
// So far: whether it's in the trash. The device that trashes or restores a note says so, and the
// server records the time from ITS OWN clock. Never a time from the device: one set in the past would
// make the auto-delete remove the note at once (the access-key review found exactly that hole).
//
// Who may: whoever may write to the note's room, decided by server/roomAccess.js, the same check
// the relay and /yjs use. Putting it INTO the trash also takes being a member of the workspace who
// can edit its notes, as for an ordinary note (server/noteTrashRecords.js): somebody a single note is
// shared with leaves it instead (that's what trashing a shared note does in the app), and their
// "trashed" would have started the owner's auto-delete, so 30 days later the note was gone for
// everyone (found by the server review). Out of the trash, anyone who can write the note: keeping
// it is always the safe direction.
//
// A member of the workspace who is still waiting to be checked in (plan decision 66) can do neither,
// and can't have the list: they can't read a single note, so a role alone mustn't let them start an
// auto-delete, undo one, or learn which notes exist.

const { resolveNoteRoomAccess } = require('./roomAccess');
const { NOT_CHECKED_IN, isCheckedIn } = require('./e2eePeople');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { canonicalUuid } = require('./canonicalUuid');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { canEditWorkspaceContent, normalizeWorkspaceRole } = require('./workspaceRoles');

const MAX_ROOM_LENGTH = 200;

function answer(status, body) {
	return { status, body };
}

/**
 * Records that `room` went into the trash (`trashed: true`) or came out of it. Idempotent: trashing
 * a note that's already in the trash keeps its first time, so a replayed request can't push the
 * auto-delete further away, and nor can trashing it again.
 *
 * @returns {Promise<{ status: number, body: object }>}
 */
async function setEncryptedNoteTrashed({ prisma, session, room, trashed }) {
	if (!session || !session.userId || !session.workspaceId) return answer(401, { error: 'Not authenticated' });
	if (typeof room !== 'string' || !room || room.length > MAX_ROOM_LENGTH) return answer(400, { error: 'Invalid room' });
	if (typeof trashed !== 'boolean') return answer(400, { error: 'trashed must be true or false' });

	const access = await resolveNoteRoomAccess({ prisma, session, raw: room });
	if (!access.ok) return answer(403, { error: 'Forbidden' });
	if (access.readOnly) return answer(403, { error: 'Forbidden' });
	const { docName, workspaceId } = access;
	const noteId = docName.slice(docName.indexOf(':') + 1);
	// The registries are rooms too, and none of them is a note.
	if (!noteId || noteId.startsWith('__')) return answer(400, { error: 'Not a note' });
	if (!(await isWorkspaceEncrypted(prisma, workspaceId))) {
		return answer(409, { error: 'This workspace is not encrypted', code: 'WORKSPACE_NOT_ENCRYPTED' });
	}
	// More than the role asked for, so the 30 s membership cache is skipped: somebody removed a moment
	// ago is out now (server/workspaceAccess.js).
	const member = await findLiveWorkspaceMembership(prisma, session.userId, workspaceId, { role: true, workspaceId: true });
	// A member still waiting to be checked in has no say over the notes, either way (plan decision 66).
	if (member && !(await isCheckedIn(prisma, { userId: session.userId, workspaceId }))) return answer(403, NOT_CHECKED_IN);
	if (trashed && (!member || !canEditWorkspaceContent(normalizeWorkspaceRole(member.role, 'VIEWER')))) return answer(403, { error: 'Forbidden' });

	return prisma.$transaction(async (tx) => {
		const tombstone = await tx.deletedEncryptedRoom.findUnique({ where: { docId: docName }, select: { docId: true } });
		if (tombstone) return answer(410, { error: 'This note was deleted', code: 'NOTE_DELETED' });
		// The note may not have reached the relay yet (trashed offline, say): give it its anchor row,
		// empty, as the relay would.
		await tx.document.upsert({
			where: { docId: docName },
			create: { docId: docName, workspaceId, state: Buffer.alloc(0), stateVector: Buffer.alloc(0) },
			update: {},
		});
		if (trashed) {
			const row = await tx.encryptedNoteTrash.upsert({
				where: { docId: docName },
				create: { docId: docName, workspaceId },
				update: {},
				select: { trashedAt: true },
			});
			return answer(200, { trashed: true, trashedAt: row.trashedAt.toISOString() });
		}
		await tx.encryptedNoteTrash.deleteMany({ where: { docId: docName } });
		return answer(200, { trashed: false, trashedAt: null });
	});
}

/**
 * Which of an encrypted workspace's notes the server believes are in the trash, so a device can
 * compare with its own copies and correct either side (decision 45d's reconciliation: a restore that
 * never reached the server would otherwise have the note auto-deleted). Any live member who has been
 * checked in may ask: the same thing is in the notes themselves, which they can read. One still
 * waiting can't, and would learn which notes exist.
 *
 * @returns {Promise<{ status: number, body: object }>}
 */
async function listEncryptedTrash({ prisma, session, workspaceId }) {
	if (!session || !session.userId) return answer(401, { error: 'Not authenticated' });
	const id = canonicalUuid(workspaceId);
	if (!id) return answer(400, { error: 'Invalid workspace id' });
	const member = await findLiveWorkspaceMembership(prisma, session.userId, id, { role: true });
	if (!member) return answer(403, { error: 'Forbidden' });
	if (!(await isWorkspaceEncrypted(prisma, id))) {
		return answer(409, { error: 'This workspace is not encrypted', code: 'WORKSPACE_NOT_ENCRYPTED' });
	}
	if (!(await isCheckedIn(prisma, { userId: session.userId, workspaceId: id }))) return answer(403, NOT_CHECKED_IN);
	const rows = await prisma.encryptedNoteTrash.findMany({ where: { workspaceId: id }, select: { docId: true, trashedAt: true } });
	return answer(200, { trashed: rows.map((row) => ({ room: row.docId, trashedAt: row.trashedAt.toISOString() })) });
}

/** For the reminder guard: is this encrypted note in the trash, as far as the server was told? */
async function isEncryptedNoteTrashed(prisma, docId) {
	const row = await prisma.encryptedNoteTrash.findUnique({ where: { docId }, select: { docId: true } });
	return Boolean(row);
}

module.exports = { setEncryptedNoteTrashed, listEncryptedTrash, isEncryptedNoteTrashed };
