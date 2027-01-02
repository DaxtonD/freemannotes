'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Taking somebody out of a workspace, so that they stay out, and changing what they can do in it.
//
// Deleting the membership row isn't enough on its own. A workspace link lets in anybody who has it,
// and nothing remembers that this particular person was removed, so the link they joined with would
// let them straight back in. So would an email invitation they never got round to using, if they
// joined by link instead. Both go at the same moment the membership does.
//
// Turning off the links also stops them for people who were still going to use one. That's the
// price, and nobody should have to work it out for themselves: whoever does the removing is told how
// many links went and who else made some (SendInviteModal), and whoever opens a dead link is told
// what happened and what to do about it (LINK_TURNED_OFF in shareRouter.js).
//
// Somebody who stops being an admin stops being able to share, and a link only works for as long as
// its maker could make it again (makerMayStillShare in shareRouter.js). So theirs stop as well, with
// nothing written down about it: made an admin again, their links work again. Whoever changes the
// role is told how many. An email invitation they never used gets the new role as well, because
// accepting it later would give them the role it was sent with.
// ─────────────────────────────────────────────────────────────────────────────

const { invalidateMembershipCache } = require('./workspaceAccess');
const { accessChanged } = require('./liveConnections');
const { canManageWorkspace } = require('./workspaceRoles');
const { endChecksOf } = require('./e2eePersonCheck');

/** Email invitations to this workspace that this person hasn't used. Null when they have no email. */
async function unusedInvitesOf(tx, { workspaceId, userId }) {
	const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
	const email = String(user?.email || '').trim().toLowerCase();
	return email ? { workspaceId, email, used: false } : null;
}

/**
 * @returns {Promise<{ linksTurnedOff: number, otherLinkMakers: string[] }>} `otherLinkMakers` are
 *   the names of people, other than the two involved, whose links stopped working.
 */
async function removeWorkspaceMember(prisma, { workspaceId, userId, actorUserId }) {
	const result = await prisma.$transaction(async (tx) => {
		await tx.workspaceMember.delete({ where: { userId_workspaceId: { userId, workspaceId } } });
		// An encrypted workspace's key, wrapped for them, goes with them (encrypted-workspaces-plan.md,
		// decision 36). A copy still in a device's memory is what key rotation, later, is for.
		await tx.e2eeWorkspaceKey.deleteMany({ where: { workspaceId, userId } });
		// A check they were part of, either side, stops for both (plan decision 66). Their admission goes with
		// the membership row, by itself (a foreign key).
		await endChecksOf(tx, { userId, workspaceId });

		const now = new Date();
		const links = await tx.shareAccessToken.findMany({
			where: { entityType: 'WORKSPACE', sourceWorkspaceId: workspaceId, revokedAt: null, expiresAt: { gt: now } },
			select: { id: true, createdByUserId: true, creator: { select: { name: true } } },
		});
		if (links.length > 0) {
			await tx.shareAccessToken.updateMany({ where: { id: { in: links.map((link) => link.id) } }, data: { revokedAt: now } });
		}

		const unused = await unusedInvitesOf(tx, { workspaceId, userId });
		if (unused) await tx.inviteToken.updateMany({ where: unused, data: { used: true } });

		const otherLinkMakers = [...new Set(links
			.filter((link) => link.createdByUserId !== actorUserId && link.createdByUserId !== userId)
			.map((link) => String(link.creator?.name || '').trim())
			.filter(Boolean))];
		return { linksTurnedOff: links.length, otherLinkMakers };
	});
	// Otherwise the answer "yes, they're a member" would be good for another 30 seconds.
	invalidateMembershipCache(userId, workspaceId);
	// And whatever they have open stays open until it reconnects, which on a phone can be days.
	accessChanged(userId, workspaceId);
	return result;
}

/**
 * @returns {Promise<{ linksStopped: number }>} how many of their links, to the workspace or to notes
 *   in it, don't work now that they can't share.
 */
async function changeWorkspaceMemberRole(prisma, { workspaceId, userId, fromRole, role }) {
	await prisma.$transaction(async (tx) => {
		await tx.workspaceMember.update({ where: { userId_workspaceId: { userId, workspaceId } }, data: { role } });
		const unused = await unusedInvitesOf(tx, { workspaceId, userId });
		if (unused) await tx.inviteToken.updateMany({ where: unused, data: { role } });
		// No longer allowed to let people in: a check they were answering stops for both sides.
		if (canManageWorkspace(fromRole) && !canManageWorkspace(role)) await endChecksOf(tx, { userId, workspaceId, asHolderOnly: true });
	});
	// Otherwise somebody who's no longer an admin could go on being one for another 30 seconds.
	invalidateMembershipCache(userId, workspaceId);
	// Their open notes were let in at their old role: reconnect them at the new one.
	accessChanged(userId, workspaceId);
	if (!canManageWorkspace(fromRole) || canManageWorkspace(role)) return { linksStopped: 0 };
	const linksStopped = await prisma.shareAccessToken.count({
		where: { createdByUserId: userId, sourceWorkspaceId: workspaceId, revokedAt: null, expiresAt: { gt: new Date() } },
	});
	return { linksStopped };
}

module.exports = { changeWorkspaceMemberRole, removeWorkspaceMember };
