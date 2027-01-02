'use strict';

// Who hears about people being checked in to an encrypted workspace (encrypted-workspaces-plan.md,
// decisions 64-66, and CLAUDE.md's three surfaces: push is for what's addressed to you and worth a buzz).
//
//   - Someone joins and waits: everyone who may check them in is buzzed once (the bell item itself is
//     worked out from who's waiting, server/e2eeAdmission.js listAwaiting, so it needs no row).
//   - Someone starts checking them in, or asks them to open the app for it: the person is buzzed.
//   - Someone is let in: every OTHER member is buzzed and gets an inbox line, "Dan checked in
//     jake@example.com to Family". Not the one who did it (they were there), not the one let in (their
//     panel simply moves on). The address, never only the name: a name is whatever the person typed.
//
// Nothing here decides anything or stops what it follows: a push that fails is logged and forgotten.

const { awaitingCheck, mayCheckPeopleIn } = require('./e2eePeople');

const PUSH_DATA = { type: 'e2ee-people', url: '/' };

function workspaceLabel(name) {
	const trimmed = String(name || '').trim();
	return trimmed || 'an encrypted workspace';
}

function displayName(user) {
	return String(user?.name || '').trim() || String(user?.email || '').trim() || 'Someone';
}

/**
 * @param {{
 *   prisma: any,
 *   sendPushToUser: (prisma: any, userId: string, payload: object, options?: object) => Promise<unknown>,
 *   emitActivity: (prisma: any, payload: object) => Promise<string | null>,
 *   wake: (userIds: string[], workspaceId: string | null, reason: string) => void,
 * }} deps
 */
function createPeopleNotices({ prisma, sendPushToUser, emitActivity, wake }) {
	function push(userId, title, body) {
		return Promise.resolve(sendPushToUser(prisma, userId, { type: 'e2ee-people', title, body, data: PUSH_DATA }))
			.catch((error) => console.warn('[push] e2ee-people push failed:', error?.message || error));
	}

	function safely(what, work) {
		return Promise.resolve()
			.then(work)
			.catch((error) => console.warn(`[e2ee] ${what} notice failed:`, error?.message || error));
	}

	async function people(workspaceId, userIds) {
		const [workspace, users] = await Promise.all([
			prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
			prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }),
		]);
		return { workspaceName: workspaceLabel(workspace?.name), byId: new Map(users.map((user) => [user.id, user])) };
	}

	/** Live members of the workspace who may let people in, other than these. */
	async function checkers(workspaceId, except) {
		const members = await prisma.workspaceMember.findMany({ where: { workspaceId, userId: { notIn: except } }, select: { userId: true } });
		const allowed = [];
		for (const member of members) {
			if (await mayCheckPeopleIn(prisma, { userId: member.userId, workspaceId })) allowed.push(member.userId);
		}
		return allowed;
	}

	return {
		/** Someone joined an encrypted workspace and now waits to be checked in. */
		waiting({ workspaceId, userId }) {
			return safely('waiting', async () => {
				// A second invitation accepted by someone already in isn't news.
				if (!(await awaitingCheck(prisma, { userId, workspaceId }))) return;
				const to = await checkers(workspaceId, [userId]);
				if (to.length === 0) return;
				const { workspaceName, byId } = await people(workspaceId, [userId]);
				const joiner = byId.get(userId);
				wake(to, workspaceId, 'e2ee-people');
				await Promise.all(to.map((id) => push(id, `${displayName(joiner)} is waiting to be checked in`, `${joiner?.email || ''} joined ${workspaceName}. Open Freeman to check them in.`.trim())));
			});
		},

		/** A holder answered the person's check: they're told who, so they expect the call. */
		checkStarted({ workspaceId, joinerUserId, holderUserId }) {
			return safely('check started', async () => {
				const { workspaceName, byId } = await people(workspaceId, [holderUserId]);
				wake([joinerUserId], workspaceId, 'e2ee-people');
				await push(joinerUserId, `${displayName(byId.get(holderUserId))} is checking you in`, `Open Freeman to compare pictures for ${workspaceName}.`);
			});
		},

		/** A holder wants to check them in and their app isn't open on the waiting panel. */
		nudged({ workspaceId, joinerUserId, holderUserId }) {
			return safely('nudge', async () => {
				const { workspaceName, byId } = await people(workspaceId, [holderUserId]);
				await push(joinerUserId, `${displayName(byId.get(holderUserId))} wants to check you in`, `Open ${workspaceName} in Freeman.`);
			});
		},

		/** Someone was let in. Everyone else in the workspace hears, in the inbox and with a buzz. */
		admitted({ workspaceId, admitterUserId, subjectUserId }) {
			return safely('admitted', async () => {
				const members = await prisma.workspaceMember.findMany({
					where: { workspaceId, userId: { notIn: [admitterUserId, subjectUserId] }, user: { is: { disabled: false } } },
					select: { userId: true },
				});
				const others = members.map((member) => member.userId);
				const { workspaceName, byId } = await people(workspaceId, [admitterUserId, subjectUserId]);
				const admitter = byId.get(admitterUserId);
				const subject = byId.get(subjectUserId);
				const address = String(subject?.email || '').trim() || displayName(subject);
				wake([subjectUserId, admitterUserId, ...others], workspaceId, 'e2ee-people');
				if (others.length === 0) return;
				await emitActivity(prisma, {
					kind: 'encrypted_member_admitted',
					actorId: admitterUserId,
					sourceDocId: '',
					sourceWorkspaceId: workspaceId,
					sourceNoteId: '',
					subjectType: 'user',
					subjectId: subjectUserId,
					deepLink: { kind: 'none' },
					snapshot: { workspaceName, subjectAddress: address, subjectName: String(subject?.name || '').slice(0, 120) },
					targetUserIds: others,
				});
				wake(others, null, 'inbox_updated');
				await Promise.all(others.map((id) => push(id, `${displayName(admitter)} checked someone in`, `${displayName(admitter)} checked in ${address} to ${workspaceName}.`)));
			});
		},
	};
}

module.exports = { createPeopleNotices };
