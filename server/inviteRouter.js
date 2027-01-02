'use strict';

const crypto = require('crypto');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const { sendInviteEmail } = require('./mailer');
const { enforceSameOrigin } = require('./auth');
const { resolveInviteeForInviter, PERSON_NOT_FOUND, PERSON_AMBIGUOUS } = require('./knownPeople');
const { createRateLimiter } = require('./rateLimit');
const { findLiveWorkspace, findLiveWorkspaceMembership, invalidateMembershipCache } = require('./workspaceAccess');
const { normalizeWorkspaceRole: normalizeStoredWorkspaceRole, canManageWorkspace } = require('./workspaceRoles');
const { changeWorkspaceMemberRole, removeWorkspaceMember } = require('./workspaceMembers');
const { isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { isWaitingInEncrypted, mayCheckPeopleIn } = require('./e2eePeople');

// An end-to-end encrypted workspace takes people by invitation, like any other (plan decision 66), but
// joining it opens nothing: the new member waits until someone who holds its key checks them in with
// the pictures, and only then does the key reach their devices. So only someone who could do that
// check may send one. Until they're checked in, a member's role does nothing there, admin included
// (requireWorkspaceAdmin). Join-by-link stays off for encrypted workspaces (shareRouter.js): a link
// lets in whoever has it, and nobody would know whom to check.

// Per person. Both need you to be signed in, so there's no need to go by address, and counting invites
// per workspace would let somebody send as many emails as they liked by making more workspaces.
const inviteLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 50 });
const acceptLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 40 });

function jsonResponse(res, status, body) {
	const json = JSON.stringify(body);
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
	});
	res.end(json);
}

// Capped (server/jsonBody.js): a body over the limit reads as nothing, like one that isn't JSON.
function readJsonBody(req) {
	return readCappedJsonBody(req, { maxBytes: JSON_BODY_MAX_BYTES });
}

function normalizeEmail(input) {
	return String(input || '').trim().toLowerCase();
}

function normalizeIdentifier(input) {
	return String(input || '').trim();
}

const LEGACY_PERSONAL_NAME_RE = /^Personal \([0-9a-f-]{36}\)$/i;
const LEGACY_SHARED_WITH_ME_NAME_RE = /^Shared With Me \([0-9a-f-]{36}\)$/i;

function getWorkspaceDisplayName(name) {
	const rawName = String(name || '').trim();
	if (!rawName) return 'Workspace';
	if (LEGACY_PERSONAL_NAME_RE.test(rawName)) return 'Personal';
	if (LEGACY_SHARED_WITH_ME_NAME_RE.test(rawName)) return 'Shared With Me';
	return rawName;
}

function appBaseUrlFromRequest(req) {
	const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
	const proto = forwardedProto || 'http';
	const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
	const host = forwardedHost || String(req.headers.host || 'localhost');
	return `${proto}://${host}`;
}

function normalizeWorkspaceRole(input) {
	const normalized = normalizeStoredWorkspaceRole(input);
	if (normalized === 'OWNER') return 'OWNER';
	if (normalized === 'ADMIN') return 'ADMIN';
	if (normalized === 'EDITOR') return 'EDITOR';
	return 'VIEWER';
}

function normalizeAssignableWorkspaceRole(input) {
	const normalized = normalizeStoredWorkspaceRole(input);
	if (normalized === 'ADMIN') return 'ADMIN';
	if (normalized === 'EDITOR') return 'EDITOR';
	return 'VIEWER';
}

async function requireWorkspaceAdmin(prisma, userId, workspaceId) {
	const member = await findLiveWorkspaceMembership(prisma, userId, workspaceId, { role: true });
	if (!member) return null;
	if (!canManageWorkspace(member.role)) return null;
	// An admin of an encrypted workspace who hasn't been checked in yet is an admin in name only: they
	// can't invite, remove or change anyone, or see or cancel invitations, until they have its key
	// (plan decision 66). Letting people in and out is sharing, and sharing takes the key.
	if (await isWaitingInEncrypted(prisma, { userId, workspaceId })) return null;
	return { ...member, role: normalizeWorkspaceRole(member.role) };
}

// In an encrypted workspace, who is in and who let them in (encrypted-workspaces-plan.md decision 66).
// "In" means holding a copy of the workspace's key, as everywhere else (e2eePeople.js); a member
// without one is waiting to be checked in. The owner holds keys with no admission: nobody let them in.
async function readCheckInState(prisma, workspaceId) {
	const [admissions, holders] = await Promise.all([
		prisma.e2eeAdmission.findMany({
			where: { workspaceId },
			select: { userId: true, createdAt: true, admittedByUserId: true, admittedBy: { select: { name: true, email: true } } },
		}),
		prisma.e2eeWorkspaceKey.findMany({ where: { workspaceId }, select: { userId: true }, distinct: ['userId'] }),
	]);
	return {
		admissionByUserId: new Map(admissions.map((admission) => [admission.userId, admission])),
		holderIds: new Set(holders.map((holder) => holder.userId)),
	};
}

function checkInFields(checkIns, userId) {
	const admission = checkIns.admissionByUserId.get(userId) || null;
	const admitter = admission && admission.admittedBy ? admission.admittedBy : null;
	return {
		waitingForCheck: !checkIns.holderIds.has(userId),
		checkedInAt: admission ? admission.createdAt.toISOString() : null,
		// Null once the admitter's account is gone: the date still stands.
		checkedInBy: admitter ? String(admitter.name || admitter.email || '').trim() || null : null,
		checkedInById: admission ? admission.admittedByUserId || null : null,
	};
}

async function listWorkspaceInviteState(prisma, workspaceId, baseUrl) {
	// Only a workspace's admins read this (requireWorkspaceAdmin), and in an encrypted workspace
	// they're the people who check others in, so they see who's waiting and who let whom in.
	const checkIns = await isWorkspaceEncrypted(prisma, workspaceId) ? await readCheckInState(prisma, workspaceId) : null;
	const [members, invites] = await Promise.all([
		prisma.workspaceMember.findMany({
			where: { workspaceId, workspace: { is: { deletedAt: null } } },
			include: {
				user: { select: { id: true, email: true, name: true, profileImage: true } },
			},
			orderBy: [{ role: 'asc' }, { userId: 'asc' }],
		}),
		prisma.inviteToken.findMany({
			where: {
				workspaceId,
				used: false,
				expiresAt: { gt: new Date() },
			},
			include: {
				creator: { select: { id: true, name: true, email: true } },
			},
			orderBy: [{ expiresAt: 'asc' }, { email: 'asc' }],
		}),
	]);
	const inviteEmails = Array.from(new Set(invites.map((invite) => normalizeEmail(invite.email)).filter(Boolean)));
	const inviteUsers = inviteEmails.length > 0
		? await prisma.user.findMany({
			where: { email: { in: inviteEmails } },
			select: { email: true, name: true, profileImage: true },
		})
		: [];
	const inviteUserByEmail = new Map(inviteUsers.map((user) => [normalizeEmail(user.email), user]));

	return {
		members: members.map((member) => ({
			id: member.user ? member.user.id : `${workspaceId}:${member.userId}`,
			userId: member.user ? member.user.id : null,
			email: normalizeEmail(member.user ? member.user.email : ''),
			name: member.user ? member.user.name : null,
			profileImage: member.user ? member.user.profileImage || null : null,
			role: normalizeWorkspaceRole(member.role),
			...(checkIns ? checkInFields(checkIns, member.userId) : {}),
		})),
		invites: invites.map((invite) => {
			const invitee = inviteUserByEmail.get(normalizeEmail(invite.email));
			return {
				id: invite.id,
				email: normalizeEmail(invite.email),
				role: normalizeWorkspaceRole(invite.role),
				expiresAt: invite.expiresAt.toISOString(),
				inviteUrl: `${baseUrl.replace(/\/$/, '')}/invite/${invite.token}`,
				name: invitee?.name || null,
				profileImage: invitee?.profileImage || null,
				creator: invite.creator
					? {
						id: invite.creator.id,
						name: invite.creator.name,
						email: invite.creator.email,
					}
					: null,
			};
		}),
	};
}

async function publishWorkspaceInviteMetadataChange(onWorkspaceMetadataChanged, event, errorLabel) {
	if (typeof onWorkspaceMetadataChanged !== 'function') return;
	try {
		await onWorkspaceMetadataChanged(event);
	} catch (publishErr) {
		console.warn(`[invite] ${errorLabel} publish failed:`, publishErr.message);
	}
}

function createInviteRouter({ prisma, onWorkspaceMetadataChanged, onJoinedEncryptedWorkspace = null }) {
	function requireAuth(req, res) {
		if (!req.auth || !req.auth.userId) {
			jsonResponse(res, 401, { error: 'Not authenticated' });
			return null;
		}
		return req.auth;
	}

	async function resolveInviteForAcceptance(body) {
		const token = body && typeof body === 'object' ? String(body.token || '').trim() : '';
		const inviteId = body && typeof body === 'object' ? String(body.inviteId || '').trim() : '';
		if (token) {
			return prisma.inviteToken.findUnique({
				where: { token },
				include: {
					workspace: { select: { id: true, name: true } },
					creator: { select: { id: true, name: true, email: true } },
				},
			});
		}
		if (inviteId) {
			return prisma.inviteToken.findUnique({
				where: { id: inviteId },
				include: {
					workspace: { select: { id: true, name: true } },
					creator: { select: { id: true, name: true, email: true } },
				},
			});
		}
		return null;
	}

	return function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = req.method || 'GET';

		if (!enforceSameOrigin(req, res)) return true;

		const inviteMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/invites$/);
		if (inviteMatch && method === 'GET') {
			const workspaceId = decodeURIComponent(inviteMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const member = await requireWorkspaceAdmin(prisma, session.userId, workspaceId);
					if (!member) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const workspace = await findLiveWorkspace(prisma, workspaceId, { id: true });
					if (!workspace) {
						jsonResponse(res, 404, { error: 'Workspace not found' });
						return;
					}

					jsonResponse(res, 200, await listWorkspaceInviteState(prisma, workspaceId, appBaseUrlFromRequest(req)));
				} catch (err) {
					console.error('[invite] list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (inviteMatch && method === 'POST') {
			const workspaceId = decodeURIComponent(inviteMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					if (!inviteLimiter.allow(session.userId)) {
						jsonResponse(res, 429, { error: 'Too many requests' });
						return;
					}

					const member = await requireWorkspaceAdmin(prisma, session.userId, workspaceId);
					if (!member) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const identifier = normalizeIdentifier(body.identifier || body.email);
					const role = normalizeAssignableWorkspaceRole(body.role);
					const sendEmail = body.sendEmail !== false;
					if (!identifier) {
						jsonResponse(res, 400, { error: 'Username or email is required' });
						return;
					}
					if (!['VIEWER', 'EDITOR', 'ADMIN'].includes(role)) {
						jsonResponse(res, 400, { error: 'role must be VIEWER, EDITOR, or ADMIN' });
						return;
					}

					const workspace = await findLiveWorkspace(prisma, workspaceId, { id: true, name: true, systemKind: true });
					if (!workspace) {
						jsonResponse(res, 404, { error: 'Workspace not found' });
						return;
					}
					if (workspace.systemKind === 'PERSONAL' || LEGACY_PERSONAL_NAME_RE.test(workspace.name)) {
						jsonResponse(res, 403, { error: 'Personal workspace cannot be shared' });
						return;
					}
					// An encrypted workspace takes people by invitation (plan decision 66), from someone who can
					// then check them in: they'll hold its key, and it isn't locked by Start over. Before
					// looking anybody up, so a refusal sends no email and tells nobody anything.
					if (await isWorkspaceEncrypted(prisma, workspace.id) && !(await mayCheckPeopleIn(prisma, { userId: session.userId, workspaceId: workspace.id }))) {
						jsonResponse(res, 409, {
							error: "Only someone who can open this encrypted workspace can invite people into it, and not while it's locked.",
							code: 'E2EE_CANT_INVITE',
						});
						return;
					}
					const workspaceLabel = getWorkspaceDisplayName(workspace.name);

					// A name only finds someone this admin already knows (server/knownPeople.js).
					const resolvedInvitee = await resolveInviteeForInviter(prisma, identifier, session.userId);
					if (resolvedInvitee && resolvedInvitee.ambiguous) {
						jsonResponse(res, 409, PERSON_AMBIGUOUS);
						return;
					}
					if (!resolvedInvitee) {
						jsonResponse(res, 404, PERSON_NOT_FOUND);
						return;
					}
					const email = resolvedInvitee.email;
					const existingUser = resolvedInvitee.user;
					const [existingMember, existingInvite] = await Promise.all([
						prisma.workspaceMember.findFirst({
							where: {
								workspaceId,
								workspace: { is: { deletedAt: null } },
								user: { is: { email: { equals: email, mode: 'insensitive' } } },
							},
							select: { id: true },
						}),
						prisma.inviteToken.findFirst({
							where: {
								workspaceId,
								email,
								used: false,
								expiresAt: { gt: new Date() },
							},
							select: { id: true },
						}),
					]);
					if (existingMember) {
						jsonResponse(res, 409, { error: 'This user already belongs to the workspace' });
						return;
					}
					if (existingInvite) {
						jsonResponse(res, 409, { error: 'This user already has a pending invite' });
						return;
					}

					const token = crypto.randomBytes(24).toString('hex');
					const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
					const invite = await prisma.inviteToken.create({
						data: {
							email,
							workspaceId,
							createdByUserId: session.userId,
							role,
							token,
							expiresAt,
						},
						select: { id: true },
					});

					const base = String(process.env.APP_URL || '').trim() || appBaseUrlFromRequest(req);
					const inviteUrl = `${base.replace(/\/$/, '')}/invite/${token}`;
					const sentEmail = sendEmail && !existingUser;
					// Existing users receive the invite in-app, so email is only sent when the
					// identifier did not resolve to a local account.
					if (sentEmail) {
						await sendInviteEmail({ to: email, workspaceName: workspaceLabel, inviteUrl });
					}

					jsonResponse(res, 201, {
						ok: true,
						inviteId: invite.id,
						inviteUrl,
						expiresAt: expiresAt.toISOString(),
						email,
						inviteeName: existingUser?.name || null,
						inviteeProfileImage: existingUser?.profileImage || null,
						role,
						sentEmail,
						deliveredInApp: Boolean(existingUser),
					});

					// Push to existing user so they see the invite in-app immediately.
					if (existingUser) {
						try {
							const { sendPushToUser } = require('./pushService');
							await sendPushToUser(prisma, existingUser.id, {
								type: 'workspace-invite',
								title: '🏠 Workspace Invitation',
								body: `You've been invited to join "${workspaceLabel}".`,
								data: { type: 'workspace-invite', workspaceId, url: '/' },
							});
						} catch (pushErr) {
							console.warn('[push] workspace-invite push failed:', pushErr.message);
						}
					}

					await publishWorkspaceInviteMetadataChange(
						onWorkspaceMetadataChanged,
						{
							reason: 'workspace-invite-created',
							workspaceId,
							userIds: existingUser ? [existingUser.id, session.userId] : [session.userId],
						},
						'create invite'
					);
				} catch (err) {
					console.error('[invite] create error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const memberMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/);
		if (memberMatch && (method === 'PATCH' || method === 'DELETE')) {
			const workspaceId = decodeURIComponent(memberMatch[1]);
			const targetUserId = decodeURIComponent(memberMatch[2]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const actor = await requireWorkspaceAdmin(prisma, session.userId, workspaceId);
					if (!actor) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const target = await prisma.workspaceMember.findUnique({
						where: { userId_workspaceId: { userId: targetUserId, workspaceId } },
						select: { userId: true, role: true },
					});
					if (!target) {
						jsonResponse(res, 404, { error: 'Workspace member not found' });
						return;
					}
					if (target.role === 'OWNER') {
						jsonResponse(res, 403, { error: 'Workspace owner cannot be changed here' });
						return;
					}

					if (method === 'DELETE') {
						const body = await readJsonBody(req);
						const expectedRole = body && typeof body === 'object' && typeof body.expectedRole === 'string'
							? normalizeWorkspaceRole(body.expectedRole)
							: '';
						const currentRole = normalizeWorkspaceRole(target.role);
						if (expectedRole && expectedRole !== currentRole) {
							jsonResponse(res, 409, { error: 'Workspace member changed before this action could sync', code: 'STALE_MEMBER_ROLE', currentRole });
							return;
						}
						const removal = await removeWorkspaceMember(prisma, { workspaceId, userId: targetUserId, actorUserId: session.userId });
						jsonResponse(res, 200, { ok: true, userId: targetUserId, ...removal });
						await publishWorkspaceInviteMetadataChange(
							onWorkspaceMetadataChanged,
							{
								reason: 'workspace-member-removed',
								workspaceId,
								userIds: [targetUserId, session.userId],
							},
							'remove member'
						);
						return;
					}

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}
					const role = normalizeAssignableWorkspaceRole(body.role);
					const expectedRole = typeof body.expectedRole === 'string' ? normalizeWorkspaceRole(body.expectedRole) : '';
					const currentRole = normalizeWorkspaceRole(target.role);
					if (expectedRole && expectedRole !== currentRole) {
						jsonResponse(res, 409, { error: 'Workspace member changed before this action could sync', code: 'STALE_MEMBER_ROLE', currentRole });
						return;
					}
					if (!['VIEWER', 'EDITOR', 'ADMIN'].includes(role)) {
						jsonResponse(res, 400, { error: 'role must be VIEWER, EDITOR, or ADMIN' });
						return;
					}
					const change = await changeWorkspaceMemberRole(prisma, { workspaceId, userId: targetUserId, fromRole: currentRole, role });
					jsonResponse(res, 200, { ok: true, userId: targetUserId, role, ...change });
					await publishWorkspaceInviteMetadataChange(
						onWorkspaceMetadataChanged,
						{
							reason: 'workspace-member-role-updated',
							workspaceId,
							userIds: [targetUserId, session.userId],
						},
						'update member'
					);
				} catch (err) {
					console.error('[invite] member mutation error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const cancelInviteMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/invites\/([^/]+)\/cancel$/);
		if (cancelInviteMatch && method === 'POST') {
			const workspaceId = decodeURIComponent(cancelInviteMatch[1]);
			const inviteId = decodeURIComponent(cancelInviteMatch[2]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const actor = await requireWorkspaceAdmin(prisma, session.userId, workspaceId);
					if (!actor) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const invite = await prisma.inviteToken.findUnique({
						where: { id: inviteId },
						select: { id: true, workspaceId: true, used: true, role: true, email: true },
					});
					if (!invite || invite.workspaceId !== workspaceId || invite.used) {
						jsonResponse(res, 409, { error: 'Invite changed before this action could sync', code: 'STALE_INVITE' });
						return;
					}
					const body = await readJsonBody(req);
					const expectedRole = body && typeof body === 'object' && typeof body.expectedRole === 'string'
						? normalizeWorkspaceRole(body.expectedRole)
						: '';
					const currentRole = normalizeWorkspaceRole(invite.role);
					if (expectedRole && expectedRole !== currentRole) {
						jsonResponse(res, 409, { error: 'Invite changed before this action could sync', code: 'STALE_INVITE_ROLE', currentRole });
						return;
					}

					await prisma.inviteToken.update({ where: { id: inviteId }, data: { used: true } });
					jsonResponse(res, 200, { ok: true, inviteId });

					const invitee = await prisma.user.findFirst({
						where: { email: { equals: invite.email, mode: 'insensitive' } },
						select: { id: true },
					});
					await publishWorkspaceInviteMetadataChange(
						onWorkspaceMetadataChanged,
						{
							reason: 'workspace-invite-cancelled',
							workspaceId,
							userIds: invitee ? [invitee.id, session.userId] : [session.userId],
						},
						'cancel invite'
					);
				} catch (err) {
					console.error('[invite] cancel error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/invites' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const user = await prisma.user.findUnique({
						where: { id: session.userId },
						select: { email: true },
					});
					if (!user || !user.email) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const invites = await prisma.inviteToken.findMany({
						where: {
							email: normalizeEmail(user.email),
							used: false,
							expiresAt: { gt: new Date() },
							workspace: { is: { deletedAt: null } },
						},
						include: {
							// encrypted so the bell can say, before they accept, that somebody checks them in first.
							workspace: { select: { id: true, name: true, encrypted: true } },
							// profileImage so the bell can show who's asking, the way note invitations do.
							creator: { select: { id: true, name: true, email: true, profileImage: true } },
						},
						orderBy: [{ createdAt: 'desc' }],
					});

					jsonResponse(res, 200, {
						invites: invites.map((invite) => ({
							id: invite.id,
							workspaceId: invite.workspaceId,
							workspaceName: getWorkspaceDisplayName(invite.workspace ? invite.workspace.name : ''),
							encrypted: Boolean(invite.workspace && invite.workspace.encrypted),
							role: normalizeWorkspaceRole(invite.role),
							email: normalizeEmail(invite.email),
							createdAt: invite.createdAt.toISOString(),
							expiresAt: invite.expiresAt.toISOString(),
							inviter: invite.creator
								? {
									id: invite.creator.id,
									name: invite.creator.name,
									email: invite.creator.email,
									profileImage: invite.creator.profileImage || null,
								}
								: null,
						})),
					});
				} catch (err) {
					console.error('[invite] notifications error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/invites/accept' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					if (!acceptLimiter.allow(session.userId)) {
						jsonResponse(res, 429, { error: 'Too many requests' });
						return;
					}
					const body = await readJsonBody(req);
					const invite = await resolveInviteForAcceptance(body);
					if (!invite || invite.used) {
						jsonResponse(res, 404, { error: 'Invite not found' });
						return;
					}
					if (invite.expiresAt.getTime() < Date.now()) {
						jsonResponse(res, 410, { error: 'Invite expired' });
						return;
					}

					const workspace = await findLiveWorkspace(prisma, invite.workspaceId, { id: true, name: true });
					if (!workspace) {
						jsonResponse(res, 410, { error: 'Workspace no longer exists' });
						return;
					}

					const user = await prisma.user.findUnique({
						where: { id: session.userId },
						select: { email: true },
					});
					if (!user) {
						jsonResponse(res, 401, { error: 'Not authenticated' });
						return;
					}
					if (normalizeEmail(user.email) !== normalizeEmail(invite.email)) {
						jsonResponse(res, 403, { error: 'Invite email does not match current user' });
						return;
					}
					// An encrypted workspace is joined the same way; the person then waits to be checked in
					// before anything in it opens for them (plan decision 66).

					await prisma.$transaction(async (tx) => {
						await tx.workspaceMember.upsert({
							where: { userId_workspaceId: { userId: session.userId, workspaceId: invite.workspaceId } },
							update: { role: normalizeWorkspaceRole(invite.role) },
							create: { userId: session.userId, workspaceId: invite.workspaceId, role: normalizeWorkspaceRole(invite.role) },
						});
						await tx.inviteToken.update({ where: { id: invite.id }, data: { used: true } });
					});
					invalidateMembershipCache(session.userId, invite.workspaceId);

					jsonResponse(res, 200, { ok: true, workspaceId: invite.workspaceId, workspaceName: getWorkspaceDisplayName(workspace.name), role: normalizeWorkspaceRole(invite.role) });
					// Joined an encrypted workspace: they wait to be checked in, and whoever can do it hears once
					// (server/e2eePeopleNotices.js). After the answer, never in its way.
					if (typeof onJoinedEncryptedWorkspace === 'function' && await isWorkspaceEncrypted(prisma, invite.workspaceId)) {
						try {
							void onJoinedEncryptedWorkspace({ workspaceId: invite.workspaceId, userId: session.userId });
						} catch (error) {
							console.warn('[invite] could not tell anyone a person is waiting:', error?.message || error);
						}
					}
					await publishWorkspaceInviteMetadataChange(
						onWorkspaceMetadataChanged,
						{
							reason: 'workspace-invite-accepted',
							workspaceId: invite.workspaceId,
							userIds: invite.creator ? [session.userId, invite.creator.id] : [session.userId],
						},
						'accept invite'
					);
				} catch (err) {
					console.error('[invite] accept error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const declineMatch = pathname.match(/^\/api\/invites\/([^/]+)\/decline$/);
		if (declineMatch && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const inviteId = decodeURIComponent(declineMatch[1]);
					const invite = await prisma.inviteToken.findUnique({
						where: { id: inviteId },
						include: { workspace: { select: { id: true, name: true } } },
					});
					if (!invite || invite.used) {
						jsonResponse(res, 404, { error: 'Invite not found' });
						return;
					}
					const user = await prisma.user.findUnique({
						where: { id: session.userId },
						select: { email: true },
					});
					if (!user || normalizeEmail(user.email) !== normalizeEmail(invite.email)) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					await prisma.inviteToken.update({ where: { id: invite.id }, data: { used: true } });
					jsonResponse(res, 200, { ok: true, inviteId: invite.id });
					await publishWorkspaceInviteMetadataChange(
						onWorkspaceMetadataChanged,
						{
							reason: 'workspace-invite-declined',
							workspaceId: invite.workspaceId,
							userIds: invite.createdByUserId ? [session.userId, invite.createdByUserId] : [session.userId],
						},
						'decline invite'
					);
				} catch (err) {
					console.error('[invite] decline error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	};
}

module.exports = { createInviteRouter, readCheckInState, checkInFields };
