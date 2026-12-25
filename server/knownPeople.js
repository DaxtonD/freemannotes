'use strict';

// The people somebody has dealt with themselves, and how they know them.
//
// This is what the app may suggest to them by name: in the @ list, in the Share box, when inviting
// to a workspace, and when they type a name instead of an email address. It used to be gathered more
// widely: every outside collaborator on every note in any of your workspaces, including people
// another member had shared a note with, so everyone in a shared workspace (view-only members too)
// was shown the names and emails of strangers they had never dealt with. And a typed name was looked
// up across every account on the server, which turned any name into that person's email address.
//
// So, only:
// - people you share a workspace with,
// - people whose note invitation you sent or accepted,
// - people whose workspace invitation you sent or used.
//
// Anyone else can still be invited, by their full email address. Knowing an address is what makes
// it fine to use: you already have it.

const { isValidEmail } = require('./emailAddress');

const USER_FIELDS = { id: true, email: true, name: true, profileImage: true, disabled: true };

// When one person is known several ways, the label that says most about them wins.
const HOW_RANK = { workspace: 0, sharedWithThem: 1, sharedWithYou: 2, invitedThem: 3, invitedYou: 4 };

function comparableName(value) {
	return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} userId
 * @returns {Promise<Array<{ id: string, email: string | null, name: string | null, profileImage: string | null, how: { kind: string, workspaceName?: string } }>>}
 */
async function listKnownPeople(prisma, userId) {
	if (!userId) return [];
	const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });

	const [coMembers, acceptedInvitations, sentWorkspaceInvites, receivedWorkspaceInvites] = await Promise.all([
		prisma.workspaceMember.findMany({
			where: {
				userId: { not: userId },
				workspace: { is: { deletedAt: null, members: { some: { userId } } } },
				user: { disabled: false },
			},
			select: { user: { select: USER_FIELDS }, workspace: { select: { name: true } } },
		}),
		prisma.noteShareInvitation.findMany({
			where: { status: 'ACCEPTED', OR: [{ inviterUserId: userId }, { inviteeUserId: userId }] },
			select: { inviterUserId: true, inviter: { select: USER_FIELDS }, invitee: { select: USER_FIELDS } },
		}),
		prisma.inviteToken.findMany({
			where: { createdByUserId: userId, used: true },
			select: { email: true },
		}),
		me && me.email
			? prisma.inviteToken.findMany({
				where: { email: me.email, used: true, creator: { isNot: null } },
				select: { creator: { select: USER_FIELDS } },
			})
			: Promise.resolve([]),
	]);

	const sentInviteEmails = Array.from(new Set(sentWorkspaceInvites
		.map((invite) => String(invite.email || '').trim().toLowerCase())
		.filter(Boolean)));
	const invitedUsers = sentInviteEmails.length > 0
		? await prisma.user.findMany({ where: { email: { in: sentInviteEmails }, disabled: false }, select: USER_FIELDS })
		: [];

	const people = new Map();
	const add = (user, how) => {
		if (!user || user.disabled || !user.id || user.id === userId) return;
		const previous = people.get(user.id);
		const keepPrevious = previous && (
			HOW_RANK[previous.how.kind] < HOW_RANK[how.kind]
			// Two workspaces: the first by name, so the label doesn't change between visits.
			|| (previous.how.kind === 'workspace' && how.kind === 'workspace'
				&& comparableName(previous.how.workspaceName) <= comparableName(how.workspaceName))
		);
		people.set(user.id, {
			id: user.id,
			email: user.email ? String(user.email).toLowerCase() : null,
			name: user.name || null,
			profileImage: user.profileImage || null,
			how: keepPrevious ? previous.how : how,
		});
	};

	for (const row of coMembers) add(row.user, { kind: 'workspace', workspaceName: row.workspace ? row.workspace.name : '' });
	for (const invitation of acceptedInvitations) {
		if (invitation.inviterUserId === userId) add(invitation.invitee, { kind: 'sharedWithThem' });
		else add(invitation.inviter, { kind: 'sharedWithYou' });
	}
	for (const user of invitedUsers) add(user, { kind: 'invitedThem' });
	for (const invite of receivedWorkspaceInvites) add(invite.creator, { kind: 'invitedYou' });

	return Array.from(people.values()).sort((left, right) => {
		const byName = comparableName(left.name || left.email).localeCompare(comparableName(right.name || right.email));
		return byName !== 0 ? byName : comparableName(left.email).localeCompare(comparableName(right.email));
	});
}

/**
 * Turn what somebody typed into a person to invite.
 *
 * An email address finds the account with it, or nobody (the invitation then waits for that address
 * to sign up). A name only finds someone the inviter already knows, and must be unambiguous.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} identifier
 * @param {string} inviterId
 * @returns {Promise<null | { ambiguous: true } | { email: string, user: null | { id: string, email: string, name: string | null, disabled: boolean, profileImage: string | null } }>}
 */
async function resolveInviteeForInviter(prisma, identifier, inviterId) {
	const typed = String(identifier || '').trim();
	if (!typed) return null;
	const email = typed.toLowerCase();
	if (isValidEmail(email)) {
		const user = await prisma.user.findFirst({
			where: { email: { equals: email, mode: 'insensitive' } },
			select: USER_FIELDS,
		});
		return { email, user: user && !user.disabled ? user : null };
	}

	const wanted = comparableName(typed);
	const matches = (await listKnownPeople(prisma, inviterId))
		.filter((person) => person.email && comparableName(person.name) === wanted);
	if (matches.length === 0) return null;
	if (matches.length > 1) return { ambiguous: true };
	const [person] = matches;
	return {
		email: person.email,
		user: { id: person.id, email: person.email, name: person.name, disabled: false, profileImage: person.profileImage },
	};
}

// The refusals a lookup can end in, shared so every invite route says the same thing.
const PERSON_NOT_FOUND = { error: 'Nobody you know has that name. Use their email address instead.', code: 'PERSON_NOT_FOUND' };
const PERSON_AMBIGUOUS = { error: 'More than one person you know has that name. Pick one from the list or use their email address.', code: 'PERSON_AMBIGUOUS' };

module.exports = { listKnownPeople, resolveInviteeForInviter, PERSON_NOT_FOUND, PERSON_AMBIGUOUS };
