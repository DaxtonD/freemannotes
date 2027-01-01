'use strict';

// Who may open a live note room, and whether read-only. Both doors use this one function: /yjs for
// ordinary rooms and /e2ee for encrypted ones (server/encryptedRelay.js), so the two can never
// disagree about who gets in. Two copies of an access check drift apart, and the 2026-12-23 audit is
// what that looks like.
//
// Moved out of server.js's upgrade handler (2026-12-26) with one addition: a room must spell its
// workspace id the standard way. Markup rooms keep their own check (server/markupRooms.js), because
// they belong to a document version, not a workspace.
//
// The rule, in order:
//   - the person must be a member of their session's workspace;
//   - a room must name its workspace ("<workspaceId>:<id>"); an unprefixed name is refused;
//   - a room naming another workspace must spell its id the standard way;
//   - it opens for a member of that workspace, with their role there;
//   - otherwise only for someone the note itself is shared with (not revoked), with that role.

const { canonicalUuid } = require('./canonicalUuid');
const { splitDocRoomId } = require('./noteShareRouter');
const { findLiveWorkspaceMembership } = require('./workspaceAccess');
const { canEditWorkspaceContent, normalizeWorkspaceRole } = require('./workspaceRoles');

/**
 * The rule for a room outside the session's workspace, in one place: a live member of the workspace
 * the room names, with their role there; otherwise someone the note itself is shared with (not
 * revoked), with that role. Null for anyone else.
 * @returns {Promise<{ via: 'member' | 'collaborator', readOnly: boolean } | null>}
 */
async function findRoomReader(prisma, userId, workspaceId, docId) {
	const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
	if (member) {
		return { via: 'member', readOnly: !canEditWorkspaceContent(normalizeWorkspaceRole(member.role, 'VIEWER')) };
	}
	const collaborator = await prisma.noteCollaborator.findFirst({
		where: { docId, userId, revokedAt: null },
		select: { id: true, role: true },
	});
	if (collaborator) return { via: 'collaborator', readOnly: collaborator.role === 'VIEWER' };
	return null;
}

/**
 * Whether this person can read a note, from its room name alone ("<workspaceId>:<noteId>"), by the
 * same rule as a live room outside their session's workspace. Needs no session, so code that acts
 * for someone later (a reminder going off hours after it was set) can ask again at that moment:
 * access taken away in between counts. A room that doesn't spell its workspace the standard way is
 * refused, as resolveNoteRoomAccess refuses it.
 * @returns {Promise<{ via: 'member' | 'collaborator', readOnly: boolean } | null>}
 */
async function findNoteRoomReader(prisma, userId, docId) {
	const room = splitDocRoomId(docId);
	if (!userId || !room) return null;
	if (canonicalUuid(room.sourceWorkspaceId) !== room.sourceWorkspaceId) return null;
	return findRoomReader(prisma, userId, room.sourceWorkspaceId, room.docId);
}

/**
 * @param {{ prisma: any, session: { userId: string, workspaceId: string }, raw: string }} args
 *   raw: the room as the client asked for it, without the path prefix.
 * @returns {Promise<
 *   | { ok: true, docName: string, workspaceId: string, readOnly: boolean }
 *   | { ok: false, reason: 'invalid room' | 'forbidden' | 'forbidden namespace', debug?: object }
 * >}
 */
async function resolveNoteRoomAccess({ prisma, session, raw }) {
	if (!raw) return { ok: false, reason: 'invalid room' };

	// Membership is checked against a live (not deleted) workspace, so stale offline or session state
	// can't reattach to a tombstoned one.
	const member = await findLiveWorkspaceMembership(prisma, session.userId, session.workspaceId, { role: true });
	if (!member) return { ok: false, reason: 'forbidden' };
	let readOnly = !canEditWorkspaceContent(normalizeWorkspaceRole(member.role, 'VIEWER'));

	// Rooms are namespaced so shared ids like "__notes_registry__" don't collide across workspaces.
	// The client may already have namespaced it ("<workspaceId>:<docId>"); never double-prefix.
	let docName = raw;
	if (raw.includes(':')) {
		if (!raw.startsWith(`${session.workspaceId}:`)) {
			const foreignRoom = splitDocRoomId(raw);
			// A room spells its workspace the standard way (server/canonicalUuid.js) or isn't opened.
			// The database finds the same workspace for a capitalised or unhyphenated id, but
			// everything that compares room names as text does not: closing a removed member's
			// sockets matches `<workspaceId>:`, so a differently spelled room would stay open.
			if (foreignRoom && canonicalUuid(foreignRoom.sourceWorkspaceId) !== foreignRoom.sourceWorkspaceId) {
				return { ok: false, reason: 'invalid room' };
			}

			// Someone with tabs open on two workspaces: switching in one tab moves the session cookie,
			// and the other tab reconnects with the new cookie but its old room. Membership of the
			// room's workspace is the boundary, not which workspace the cookie happens to name.
			// A member of the room's workspace with their role there, else someone the note itself is
			// shared with (findRoomReader, the one copy of this rule).
			const reader = foreignRoom
				? await findRoomReader(prisma, session.userId, foreignRoom.sourceWorkspaceId, raw)
				: null;
			if (!reader) {
				// For the log only: a share row for the same note under another room id is the
				// usual cause of a refusal that "should" have worked.
				const noteIdPart = raw.slice(raw.indexOf(':') + 1);
				const anyCollaborator = await prisma.noteCollaborator.findFirst({
					where: { userId: session.userId, docId: { contains: noteIdPart } },
					select: { docId: true, revokedAt: true },
				});
				return {
					ok: false,
					reason: 'forbidden namespace',
					debug: {
						debugExactDocIdFound: false,
						debugCollaboratorWithSameNoteId: anyCollaborator
							? { docId: anyCollaborator.docId, revokedAt: anyCollaborator.revokedAt }
							: null,
					},
				};
			}
			readOnly = reader.readOnly;
		}
	} else {
		// A room has to say which workspace it is in. This used to file an unprefixed name under
		// the session's workspace, which is whichever workspace the cookie last named, not
		// necessarily the one the app meant. That gap let a note list opened before the app knew
		// its workspace be synced into the wrong workspace's room (server/registryCrossover.js
		// has the story). The app always names the workspace now.
		return { ok: false, reason: 'invalid room' };
	}

	const room = splitDocRoomId(docName);
	return { ok: true, docName, workspaceId: room ? room.sourceWorkspaceId : session.workspaceId, readOnly };
}

module.exports = { resolveNoteRoomAccess, findNoteRoomReader };
