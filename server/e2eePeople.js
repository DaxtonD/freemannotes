'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Other people in an encrypted workspace (encrypted-workspaces-plan.md, decisions 64-66).
//
// Someone invited into an encrypted workspace joins it but can't read it: nobody has given them its
// key. A member who holds the key checks them in with the pictures, and only then does the key travel
// to their devices. This file answers the questions the rest of that asks:
//
//   - may this person check others in here? (mayCheckPeopleIn)
//   - is this member still waiting to be checked in? (awaitingCheck)
//   - what should the person checking them see about who they are? (checkFacts)
//
// The facts are the one defence a picture check can't give. The pictures prove nothing sits between
// the two phones; they can't prove who is holding the other one. So the screen says what the server
// knows about the account, plainly: when it was made and how, and whether the two of them had shared
// anything before this. It never says "suspicious": no rule like "under a week old" is right for
// everyone, and the person checking knows things the server doesn't.
//
// Only someone who may accept the check sees any of it, and only about a member waiting for one. At
// the invite nobody has agreed to anything yet, so typing a name there learns nothing.
// ─────────────────────────────────────────────────────────────────────────────

const { canManageWorkspace } = require('./workspaceRoles');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');

const CREATED_VIA = new Set(['first-account', 'invitation', 'sign-up', 'admin']);

/**
 * What a member who hasn't been checked in is told when they try something that needs the key. The
 * code is for the app, which shows the waiting screen instead (plan decision 66, board 12).
 */
const NOT_CHECKED_IN = {
	error: "You haven't been checked in to this encrypted workspace yet. Someone who can open it checks you in.",
	code: 'E2EE_NOT_CHECKED_IN',
};

/**
 * Has this person been checked in to this encrypted workspace, or made it? Holding any copy of its key
 * is what that means: the maker's go in with the workspace, and everyone else's only after an
 * admission (e2eeKeys.js refuses any other way in). The server can't tell a real check from a fake
 * one; this keeps its own state honest and shuts doors early, and the encryption does the rest.
 */
async function isCheckedIn(db, { userId, workspaceId }) {
	if (!userId || !workspaceId) return false;
	const key = await db.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId }, select: { id: true } });
	return Boolean(key);
}

/**
 * True for a member of an encrypted workspace who hasn't been checked in: in it, but with nothing to
 * do there yet. Their role counts for nothing until then. An invited admin can't remove people, an
 * invited editor can't delete notes they can't read, and neither can learn which notes exist.
 * False for an ordinary workspace, whatever the caller's role.
 */
async function isWaitingInEncrypted(db, { userId, workspaceId }) {
	if (!(await isWorkspaceEncrypted(db, workspaceId))) return false;
	return !(await isCheckedIn(db, { userId, workspaceId }));
}

/**
 * May this person store their OWN copy of this workspace's key (for one of their devices, or their
 * recovery)? The person who made it may. Anyone else only with an admission for the identity key they
 * have now: one made for an identity they've since replaced is no longer theirs to use.
 */
async function mayHoldOwnKey(db, { userId, workspaceId }) {
	if (!userId || !workspaceId) return false;
	const workspace = await db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true, encrypted: true } });
	if (!workspace || !workspace.encrypted) return false;
	if (workspace.ownerUserId === userId) return true;
	const [identity, admission] = await Promise.all([
		db.e2eeIdentity.findUnique({ where: { userId }, select: { identityPublicKey: true } }),
		db.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { identityKey: true } }),
	]);
	return Boolean(identity && admission && Buffer.from(admission.identityKey).equals(Buffer.from(identity.identityPublicKey)));
}

/**
 * May this person check others in to this workspace? A member who may decide who gets in (OWNER or
 * ADMIN), whose account isn't disabled, of a live encrypted workspace that Start over hasn't locked,
 * who holds its key. An EDITOR can't, even holding the key: letting people in is sharing.
 * (`encrypted: true` never refuses by itself: an ordinary workspace can't hold a key row, a trigger
 * sees to that. It's here so this reads as what it means.)
 */
async function mayCheckPeopleIn(db, { userId, workspaceId }) {
	if (!userId || !workspaceId) return false;
	const member = await db.workspaceMember.findFirst({
		where: {
			userId,
			workspaceId,
			user: { is: { disabled: false } },
			workspace: { is: { deletedAt: null, encrypted: true, e2eeLockedArchiveId: null } },
		},
		select: { role: true },
	});
	if (!member || !canManageWorkspace(member.role)) return false;
	const key = await db.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId }, select: { id: true } });
	return Boolean(key);
}

/**
 * The membership of someone waiting to be checked in to this workspace, or null if they aren't: in a
 * live encrypted workspace, account not disabled, not let in yet, and holding no copy of its key. The
 * person who made the workspace holds one without ever being checked in, and nobody else can get one
 * without an admission.
 *
 * @returns {Promise<{ createdAt: Date | null } | null>}
 */
async function awaitingCheck(db, { userId, workspaceId }) {
	if (!userId || !workspaceId) return null;
	const member = await db.workspaceMember.findFirst({
		where: {
			userId,
			workspaceId,
			user: { is: { disabled: false } },
			workspace: { is: { deletedAt: null, encrypted: true } },
		},
		select: { createdAt: true },
	});
	if (!member) return null;
	const [admission, key] = await Promise.all([
		db.e2eeAdmission.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { userId: true } }),
		db.e2eeWorkspaceKey.findFirst({ where: { workspaceId, userId }, select: { id: true } }),
	]);
	return admission || key ? null : member;
}

const latest = (a, b) => (a && b ? (a > b ? a : b) : null);
const earliest = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);

/**
 * Had these two shared anything before `before` (when the one being checked was first invited to the
 * workspace, or joined it if no invitation is on record)?
 * "Shared" is what the check screen promises: they're in a workspace together now, or one of them
 * shared a note with the other and it was accepted, whether or not it's been taken away since.
 *
 * Only what began before then counts. Otherwise the invitation itself, or being added to an ordinary
 * workspace alongside it, would make a stranger look familiar. An encrypted workspace counts
 * only once both of them are in it properly (checked in, or its maker): waiting in two of your
 * workspaces isn't history. A workspace they were both in and one has left isn't counted, as nothing
 * records it; that errs toward showing the advice, which is the safe way.
 *
 * Memberships from before joining dates were recorded have no date. They certainly began before the
 * invitation (nobody could be invited into an encrypted workspace until after dates were kept), but
 * when exactly isn't known, so then the answer is 'undated' rather than a made-up "since".
 *
 * @returns {Promise<{ shared: 'never' | 'since' | 'undated', sharedSince: Date | null }>}
 */
async function sharedHistory(db, { userId, otherUserId, workspaceId, before }) {
	const began = (date) => !before || !date || date < before;

	const theirs = await db.workspaceMember.findMany({
		where: { userId: otherUserId, workspaceId: { not: workspaceId }, workspace: { is: { deletedAt: null } } },
		select: { workspaceId: true, createdAt: true, workspace: { select: { encrypted: true } } },
	});
	const mine = theirs.length === 0 ? [] : await db.workspaceMember.findMany({
		where: { userId, workspaceId: { in: theirs.map((row) => row.workspaceId) } },
		select: { workspaceId: true, createdAt: true },
	});
	const myJoin = new Map(mine.map((row) => [row.workspaceId, row.createdAt]));
	const together = theirs.filter((row) => myJoin.has(row.workspaceId));

	// In an encrypted one, both need to be in properly.
	const encryptedIds = together.filter((row) => row.workspace?.encrypted).map((row) => row.workspaceId);
	const inProperly = new Set();
	if (encryptedIds.length > 0) {
		const both = [userId, otherUserId];
		const [admissions, keys] = await Promise.all([
			db.e2eeAdmission.findMany({ where: { workspaceId: { in: encryptedIds }, userId: { in: both } }, select: { workspaceId: true, userId: true } }),
			db.e2eeWorkspaceKey.findMany({ where: { workspaceId: { in: encryptedIds }, userId: { in: both } }, select: { workspaceId: true, userId: true } }),
		]);
		for (const row of [...admissions, ...keys]) inProperly.add(`${row.workspaceId}:${row.userId}`);
	}

	let undated = false;
	let since = null;
	for (const row of together) {
		if (row.workspace?.encrypted && !(inProperly.has(`${row.workspaceId}:${userId}`) && inProperly.has(`${row.workspaceId}:${otherUserId}`))) continue;
		const from = latest(row.createdAt, myJoin.get(row.workspaceId));
		if (!began(from)) continue;
		if (!from) undated = true;
		else if (!since || from < since) since = from;
	}

	// A note shared one way or the other, accepted at some point. Every way an invitation becomes
	// REVOKED keeps respondedAt only if it had been accepted (noteShareLifecycle.js).
	const share = await db.noteShareInvitation.findFirst({
		where: {
			OR: [{ inviterUserId: userId, inviteeUserId: otherUserId }, { inviterUserId: otherUserId, inviteeUserId: userId }],
			status: { in: ['ACCEPTED', 'REVOKED'] },
			respondedAt: before ? { not: null, lt: before } : { not: null },
		},
		orderBy: { respondedAt: 'asc' },
		select: { respondedAt: true },
	});
	if (share?.respondedAt && (!since || share.respondedAt < since)) since = share.respondedAt;

	if (undated) return { shared: 'undated', sharedSince: null };
	if (since) return { shared: 'since', sharedSince: since };
	return { shared: 'never', sharedSince: null };
}

/**
 * What the check screen shows about a member waiting to be checked in (board 14). Null, which the route
 * turns into a plain 404, unless the caller may check people in here and the subject is waiting: the
 * same answer for "no such person" and "not yours to ask about".
 *
 * `checkedBefore`: the caller has already checked this person, with the identity key they have now.
 * Then letting them in needs no pictures (decision 5). A person who started over has a new key, and
 * is new again.
 */
async function checkFacts(db, { callerUserId, workspaceId, subjectUserId }) {
	if (!callerUserId || !subjectUserId || !workspaceId || callerUserId === subjectUserId) return null;
	if (!(await mayCheckPeopleIn(db, { userId: callerUserId, workspaceId }))) return null;
	const waiting = await awaitingCheck(db, { userId: subjectUserId, workspaceId });
	if (!waiting) return null;

	const subject = await db.user.findUnique({
		where: { id: subjectUserId },
		select: { id: true, name: true, email: true, createdAt: true, createdVia: true, e2eeIdentity: { select: { identityPublicKey: true } } },
	});
	if (!subject) return null;

	// History counts only from before they were first invited here. Joining is later than that, and
	// "add me to Family, and Recipes too" would otherwise have Recipes accepted a minute before Family
	// and look like history.
	const invited = await db.inviteToken.findFirst({
		where: { workspaceId, email: { equals: subject.email, mode: 'insensitive' } },
		orderBy: { createdAt: 'asc' },
		select: { createdAt: true },
	});
	const before = earliest(invited?.createdAt, waiting.createdAt);

	const identityKey = subject.e2eeIdentity?.identityPublicKey || null;
	const [history, trust] = await Promise.all([
		sharedHistory(db, { userId: callerUserId, otherUserId: subjectUserId, workspaceId, before }),
		identityKey
			? db.e2eePersonTrust.findUnique({
				where: { userId_subjectUserId_subjectIdentityKey: { userId: callerUserId, subjectUserId, subjectIdentityKey: Buffer.from(identityKey) } },
				select: { id: true },
			})
			: null,
	]);

	return {
		userId: subject.id,
		name: subject.name,
		email: subject.email,
		accountMadeAt: subject.createdAt,
		createdVia: CREATED_VIA.has(subject.createdVia) ? subject.createdVia : null,
		shared: history.shared,
		sharedSince: history.sharedSince,
		// Whether they've set up encryption yet: until then there's nothing to check them in with.
		hasIdentity: Boolean(identityKey),
		checkedBefore: Boolean(trust),
	};
}

module.exports = {
	NOT_CHECKED_IN,
	isCheckedIn,
	isWaitingInEncrypted,
	mayHoldOwnKey,
	mayCheckPeopleIn,
	awaitingCheck,
	sharedHistory,
	checkFacts,
};
