'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Getting onto a shared note, having your role on it changed, and being taken off it again.
//
// The rule all of this exists for: once you're off a note, only somebody else can let you back on.
// It used to be that an old invitation could be accepted again after you'd been removed, because
// accepting never looked at whether the invitation was still open.
//
// An invitation is a question that gets ONE answer. Answering it is a single guarded UPDATE
// (claimInvitation), not "read it, looks open, write": otherwise a removal landing between the read
// and the write would be lost.
//
// But the app also repeats itself, on purpose. An accept whose reply never made it back over a bad
// connection is queued and sent again (flushPendingNoteShareActions), and that must not turn into
// an error for somebody who did get in. So a repeat of an answer that stuck gets the same reply and
// changes nothing about who has access.
//
// A role works the same way as access: what somebody else set, you can't set back. So changing it
// also covers the drawings on the note, and any invitation to it they haven't answered yet, which
// would otherwise hand them their old role the moment they accepted it.
// ─────────────────────────────────────────────────────────────────────────────

const {
	changeDrawingRoles,
	findDrawingsHeldThrough,
	planNoteDrawings,
	restoreDrawings,
	revokeDrawings,
	withDrawingRoles,
} = require('./attachedDrawingAccess');
const { accessChanged } = require('./liveConnections');

const INVITATION_INCLUDE = {
	inviter: { select: { id: true, name: true, email: true } },
	placement: true,
};

/** Answer an invitation, if it's still open. False means somebody or something got there first. */
async function claimInvitation(tx, invitationId, data) {
	const { count } = await tx.noteShareInvitation.updateMany({
		where: { id: invitationId, status: 'PENDING', revokedAt: null },
		data,
	});
	return count === 1;
}

function readInvitation(tx, invitationId) {
	return tx.noteShareInvitation.findUnique({ where: { id: invitationId }, include: INVITATION_INCLUDE });
}

function roomOf(row) {
	return { docId: row.docId, sourceWorkspaceId: row.sourceWorkspaceId, sourceNoteId: row.sourceNoteId };
}

/** Any other invitation to the same note this person hasn't answered. */
function unansweredInvitationsOf(collaborator) {
	const email = String(collaborator.user?.email || '').trim().toLowerCase();
	return {
		docId: collaborator.docId,
		status: 'PENDING',
		revokedAt: null,
		OR: [
			{ inviteeUserId: collaborator.userId },
			...(email ? [{ inviteeUserId: null, inviteeEmail: email }] : []),
		],
	};
}

/**
 * @param {{ resolveTargetWorkspaceId: (tx: any) => Promise<string | null> }} args
 * @returns {Promise<{ outcome: 'accepted' | 'repeat', invitation: any, placement: any } | { outcome: 'stale' }>}
 */
async function acceptInvitation({ prisma, persistence = null, invitation, user, folderName = '', resolveTargetWorkspaceId }) {
	// Read before the transaction opens: decoding rooms has no business holding row locks.
	const drawings = await planNoteDrawings({ prisma, persistence, parentRoom: roomOf(invitation), userId: user.id, role: invitation.role });

	return prisma.$transaction(async (tx) => {
		const claimed = await claimInvitation(tx, invitation.id, {
			inviteeUserId: user.id,
			inviteeName: user.name,
			status: 'ACCEPTED',
			respondedAt: new Date(),
		});

		const place = async (collaboratorId, invitationId, onExisting) => {
			const targetWorkspaceId = await resolveTargetWorkspaceId(tx);
			if (!targetWorkspaceId) throw new Error('No target workspace available');
			const home = { invitationId, targetWorkspaceId, folderName: folderName || null, collectionId: null, labelIds: [] };
			return tx.noteSharePlacement.upsert({
				where: { collaboratorId },
				update: onExisting === 'keep' ? {} : { ...home, userId: user.id, deletedAt: null },
				create: { ...home, userId: user.id, collaboratorId },
			});
		};

		if (!claimed) {
			const current = await readInvitation(tx, invitation.id);
			const collaborator = current && current.status === 'ACCEPTED' && !current.revokedAt
				? await tx.noteCollaborator.findUnique({ where: { docId_userId: { docId: current.docId, userId: user.id } } })
				: null;
			if (!collaborator || collaborator.revokedAt) return { outcome: 'stale' };
			// They're on the note already. Nothing about their access is written here; the placement
			// is only made if theirs has gone missing (its workspace was cleaned up, say).
			const placement = await place(collaborator.id, collaborator.invitationId || current.id, 'keep');
			return { outcome: 'repeat', invitation: await readInvitation(tx, invitation.id), placement };
		}

		const source = roomOf(invitation);
		const collaborator = await tx.noteCollaborator.upsert({
			where: { docId_userId: { docId: invitation.docId, userId: user.id } },
			// Bringing a revoked row back is right here and only here: we just used up an invitation
			// that somebody else sent and nobody had answered or withdrawn.
			update: { ...source, invitationId: invitation.id, role: invitation.role, revokedAt: null },
			create: { ...source, userId: user.id, invitationId: invitation.id, role: invitation.role },
		});
		await restoreDrawings(tx, { userId: user.id, drawings });
		const placement = await place(collaborator.id, invitation.id, 'replace');
		return { outcome: 'accepted', invitation: await readInvitation(tx, invitation.id), placement };
	});
}

/** @returns {Promise<{ outcome: 'declined' | 'repeat', invitation: any } | { outcome: 'stale' }>} */
async function declineInvitation({ prisma, invitation, user }) {
	const claimed = await claimInvitation(prisma, invitation.id, {
		inviteeUserId: user.id,
		inviteeName: user.name,
		status: 'DECLINED',
		respondedAt: new Date(),
	});
	const current = await readInvitation(prisma, invitation.id);
	if (claimed) return { outcome: 'declined', invitation: current };
	if (current && current.status === 'DECLINED' && !current.revokedAt) return { outcome: 'repeat', invitation: current };
	return { outcome: 'stale' };
}

/**
 * Take somebody off a note, along with everything that would let them straight back on: the
 * invitation they came in on, any other invitation to the note still waiting for them, and the
 * drawings attached to it.
 *
 * Leaving by yourself (`bySelf`) leaves your unanswered invitations alone. They're a question
 * somebody asked you, and walking out of the note isn't an answer to it.
 *
 * @param {{ collaborator: { id: string, docId: string, sourceWorkspaceId: string, sourceNoteId: string, userId: string, role: string, invitationId: string | null, user?: { email?: string | null } | null, placement?: { id: string } | null } }} args
 */
async function revokeCollaborator({ prisma, persistence = null, collaborator, bySelf = false }) {
	const { drawings, strayRowIds } = await findDrawingsHeldThrough({
		prisma,
		persistence,
		userId: collaborator.userId,
		parentRoom: roomOf(collaborator),
	});
	const revokedAt = new Date();
	await prisma.$transaction(async (tx) => {
		await tx.noteCollaborator.update({ where: { id: collaborator.id }, data: { revokedAt } });
		if (collaborator.invitationId) {
			await tx.noteShareInvitation.update({
				where: { id: collaborator.invitationId },
				data: { status: 'REVOKED', revokedAt },
			});
		}
		if (!bySelf) {
			await tx.noteShareInvitation.updateMany({
				where: unansweredInvitationsOf(collaborator),
				data: { status: 'REVOKED', revokedAt },
			});
		}
		if (collaborator.placement) {
			await tx.noteSharePlacement.update({ where: { id: collaborator.placement.id }, data: { deletedAt: revokedAt } });
		}
		await revokeDrawings(tx, { userId: collaborator.userId, role: collaborator.role, drawings, strayRowIds, revokedAt });
	});
	// What they have open of it (the note, its drawings) reconnects and is turned away.
	accessChanged(collaborator.userId, workspaceOfRoom(collaborator.docId));
}

/** `<workspaceId>:<noteId>` -> the workspace, which is how liveConnections finds the rooms. */
function workspaceOfRoom(docId) {
	return String(docId || '').split(':')[0];
}

/**
 * Change what somebody can do on a note, and on everything they have because of it.
 *
 * Somebody taken off the note in the meantime stays off: nothing here touches `revokedAt`.
 */
async function changeCollaboratorRole({ prisma, persistence = null, collaborator, role }) {
	const parentRoom = roomOf(collaborator);
	const { userId } = collaborator;
	const held = await findDrawingsHeldThrough({ prisma, persistence, userId, parentRoom });
	const drawings = await withDrawingRoles({ prisma, persistence, parentRoom, userId, role, drawings: held.drawings });
	return prisma.$transaction(async (tx) => {
		const updated = await tx.noteCollaborator.update({
			where: { id: collaborator.id },
			data: { role },
			include: { user: { select: { id: true, name: true, email: true, profileImage: true } } },
		});
		if (collaborator.invitationId) {
			await tx.noteShareInvitation.update({ where: { id: collaborator.invitationId }, data: { role } });
		}
		await tx.noteShareInvitation.updateMany({ where: unansweredInvitationsOf(collaborator), data: { role } });
		await changeDrawingRoles(tx, { userId, role, drawings, strayRowIds: held.strayRowIds });
		return updated;
	}).then((updated) => {
		// They were let in at the old role; reconnecting lets them back in at this one.
		accessChanged(userId, workspaceOfRoom(collaborator.docId));
		return updated;
	});
}

/**
 * Was this person taken off the note after the link was made? Then the link is part of what they
 * lost, and it doesn't let them back in. A link made since is somebody sharing the note again.
 */
function removedSinceLinkWasMade(collaborator, share) {
	return Boolean(collaborator && collaborator.revokedAt && share.createdAt.getTime() <= collaborator.revokedAt.getTime());
}

module.exports = {
	acceptInvitation,
	changeCollaboratorRole,
	claimInvitation,
	declineInvitation,
	removedSinceLinkWasMade,
	revokeCollaborator,
};
