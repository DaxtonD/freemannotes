'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Taking somebody out of a workspace, so that they stay out.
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
// ─────────────────────────────────────────────────────────────────────────────

const { invalidateMembershipCache } = require('./workspaceAccess');

/**
 * @returns {Promise<{ linksTurnedOff: number, otherLinkMakers: string[] }>} `otherLinkMakers` are
 *   the names of people, other than the two involved, whose links stopped working.
 */
async function removeWorkspaceMember(prisma, { workspaceId, userId, actorUserId }) {
	const result = await prisma.$transaction(async (tx) => {
		const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
		await tx.workspaceMember.delete({ where: { userId_workspaceId: { userId, workspaceId } } });

		const now = new Date();
		const links = await tx.shareAccessToken.findMany({
			where: { entityType: 'WORKSPACE', sourceWorkspaceId: workspaceId, revokedAt: null, expiresAt: { gt: now } },
			select: { id: true, createdByUserId: true, creator: { select: { name: true } } },
		});
		if (links.length > 0) {
			await tx.shareAccessToken.updateMany({ where: { id: { in: links.map((link) => link.id) } }, data: { revokedAt: now } });
		}

		const email = String(user?.email || '').trim().toLowerCase();
		if (email) await tx.inviteToken.updateMany({ where: { workspaceId, email, used: false }, data: { used: true } });

		const otherLinkMakers = [...new Set(links
			.filter((link) => link.createdByUserId !== actorUserId && link.createdByUserId !== userId)
			.map((link) => String(link.creator?.name || '').trim())
			.filter(Boolean))];
		return { linksTurnedOff: links.length, otherLinkMakers };
	});
	// Otherwise the answer "yes, they're a member" would be good for another 30 seconds.
	invalidateMembershipCache(userId, workspaceId);
	return result;
}

module.exports = { removeWorkspaceMember };
