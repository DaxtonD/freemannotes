'use strict';

// Everything the demo did happened in the last minute. This gives it a past: accounts months old,
// invitations answered weeks ago, and an inbox where only the recent cards are unread.

const { DAY_MS, START, daysAgo } = require('./dates.cjs');

/** Inbox cards older than this were "already read". */
const UNREAD_DAYS = 2.5;

async function giveItAPast(prisma, { clients, signUpOrder, workspaces, workspaceIds, notes }) {
	for (const [index, key] of signUpOrder.entries()) {
		await prisma.user.update({ where: { id: clients[key].id }, data: { createdAt: new Date(daysAgo(230 - index * 4)) } });
	}
	for (const [key, workspace] of Object.entries(workspaces)) {
		await prisma.workspace.update({ where: { id: workspaceIds[key] }, data: { createdAt: new Date(daysAgo(workspace.created)) } });
	}
	// An unanswered workspace invitation lapses after a week, and the demo has to outlive that.
	await prisma.inviteToken.updateMany({ where: { used: false }, data: { expiresAt: new Date(START + 60 * DAY_MS) } });

	const noteByDocId = new Map(notes.map((note) => [note.docId, note]));
	const keyByUserId = new Map(Object.values(clients).map((client) => [client.id, client.key]));

	for (const invitation of await prisma.noteShareInvitation.findMany()) {
		const note = noteByDocId.get(invitation.docId);
		const share = note?.share[keyByUserId.get(invitation.inviteeUserId)];
		const sent = daysAgo(share?.days ?? note?.updated ?? 1);
		await prisma.noteShareInvitation.update({
			where: { id: invitation.id },
			data: { createdAt: new Date(sent), respondedAt: invitation.respondedAt ? new Date(Math.min(sent + DAY_MS / 8, START)) : null },
		});
	}

	for (const activity of await prisma.activity.findMany({ include: { targets: true } })) {
		const note = noteByDocId.get(activity.sourceDocId);
		if (!note) continue;
		// A share card belongs to whoever was invited: the one who answered, or failing that the target.
		const invitedId = activity.kind === 'note_shared'
			? activity.targets.find((target) => target.userId !== activity.actorId)?.userId
			: activity.actorId;
		const share = note.share[keyByUserId.get(invitedId)];
		const days = activity.kind.startsWith('note_share') ? share?.days ?? note.updated : note.updated;
		await prisma.activity.update({ where: { id: activity.id }, data: { createdAt: new Date(daysAgo(days)) } });
		if (days > UNREAD_DAYS) {
			await prisma.activityRead.createMany({
				data: activity.targets.map((target) => ({ userId: target.userId, activityId: activity.id })),
				skipDuplicates: true,
			});
		}
	}

	// A reminder that was already due goes straight to the bell instead of waiting for the next check.
	for (const reminder of await prisma.noteReminder.findMany({ where: { reminderAt: { lt: new Date() } } })) {
		await prisma.noteReminder.update({ where: { id: reminder.id }, data: { fired: true, firedAt: reminder.reminderAt } });
	}
}

module.exports = { giveItAPast };
