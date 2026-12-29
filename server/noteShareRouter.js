'use strict';

const Y = require('yjs');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const { enforceSameOrigin } = require('./auth');
const { EncryptedWorkspaceError, encryptedWorkspaceResponse, isWorkspaceEncrypted } = require('./encryptedWorkspaces');
const { findLiveWorkspaceMembership, resolveLiveWorkspaceId } = require('./workspaceAccess');
const {
	ensureSharedWithMeWorkspace,
	normalizePlacementTarget,
	resolveTargetWorkspaceId: resolvePlacementTargetWorkspaceId,
} = require('./systemWorkspaces');
const { CANNOT_MANAGE_SHARING, normalizeWorkspaceRole, canEditWorkspaceContent, canManageWorkspace, canViewWorkspace } = require('./workspaceRoles');
const { normalizeMoveDebugTraceId, recordMoveDebugTrace } = require('./moveDebugTrace');
const { checkAttachedDrawingTarget, findViewOnlyDrawings } = require('./attachedDrawingAccess');
const { acceptInvitation, changeCollaboratorRole, claimInvitation, declineInvitation, revokeCollaborator } = require('./noteShareLifecycle');
const { listKnownPeople, resolveInviteeForInviter, PERSON_NOT_FOUND, PERSON_AMBIGUOUS } = require('./knownPeople');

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

function normalizeRole(input) {
	return String(input || '').trim().toUpperCase() === 'VIEWER' ? 'VIEWER' : 'EDITOR';
}


function normalizeOptionalId(input) {
	const normalized = String(input || '').trim();
	return normalized.length > 0 ? normalized : null;
}

function normalizeLabelIds(input) {
	if (!Array.isArray(input)) return [];
	const seen = new Set();
	const output = [];
	for (const entry of input) {
		const normalized = String(entry || '').trim();
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);
		output.push(normalized);
	}
	return output;
}

function splitDocRoomId(roomId) {
	const normalized = String(roomId || '').trim();
	const separator = normalized.indexOf(':');
	if (separator <= 0 || separator === normalized.length - 1) return null;
	return {
		docId: normalized,
		sourceWorkspaceId: normalized.slice(0, separator),
		sourceNoteId: normalized.slice(separator + 1),
	};
}

function resolveDocRoomId(input, fallbackWorkspaceId) {
	const normalized = String(input || '').trim();
	if (!normalized) return null;
	if (normalized.includes(':')) return normalized;
	if (!fallbackWorkspaceId) return null;
	return `${fallbackWorkspaceId}:${normalized}`;
}

function readDocumentTitle(state) {
	// Notification cards need a stable note title even when the invitation payload
	// is built server-side from persisted Yjs state instead of a live in-memory doc.
	if (!state) return '';
	try {
		const tempDoc = new Y.Doc();
		Y.applyUpdate(tempDoc, new Uint8Array(state));
		const title = tempDoc.getText('title').toString().trim();
		tempDoc.destroy();
		return title;
	} catch {
		return '';
	}
}

/** Thin wrapper so call sites keep their existing shape; the rule itself lives in systemWorkspaces. */
async function resolveTargetWorkspaceId(prisma, userId, targetKind) {
	return resolvePlacementTargetWorkspaceId(prisma, userId, targetKind, resolveLiveWorkspaceId);
}

async function getSessionUser(prisma, session) {
	if (!session || !session.userId) return null;
	return prisma.user.findUnique({
		where: { id: session.userId },
		select: { id: true, email: true, name: true, disabled: true },
	});
}

async function resolveDocAccess(prisma, session, rawDocId, opts = {}) {
	const debugTraceId = normalizeMoveDebugTraceId(opts && opts.debugTraceId);
	const context = opts && typeof opts.context === 'string' ? opts.context.trim() : '';
	recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-start', {
		context: context || null,
		userId: session && session.userId ? String(session.userId) : null,
		sessionWorkspaceId: session && typeof session.workspaceId === 'string' ? session.workspaceId : null,
		rawDocId: typeof rawDocId === 'string' ? rawDocId : null,
	});
	if (!session || !session.userId) {
		recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-denied', {
			context: context || null,
			reason: 'missing-session',
		});
		return null;
	}
	const docId = resolveDocRoomId(rawDocId, session.workspaceId || null);
	const room = splitDocRoomId(docId);
	if (!room) {
		recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-denied', {
			context: context || null,
			reason: 'invalid-doc-room',
			docId,
		});
		return null;
	}

	const document = await prisma.document.findUnique({
		where: { docId: room.docId },
		select: { docId: true, workspaceId: true },
	});
	if (!document || String(document.workspaceId) !== room.sourceWorkspaceId) {
		recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-denied', {
			context: context || null,
			reason: !document ? 'document-missing' : 'workspace-mismatch',
			docId: room.docId,
			documentWorkspaceId: document ? String(document.workspaceId) : null,
			roomSourceWorkspaceId: room.sourceWorkspaceId,
		});
		return null;
	}

	// Workspace members manage collaboration for source notes. Accepted recipients
	// can open the note but do not inherit collaborator-management rights merely by
	// having EDITOR access to the shared content itself.
	const membership = await findLiveWorkspaceMembership(prisma, session.userId, room.sourceWorkspaceId, { role: true });
	if (membership) {
		const normalizedRole = normalizeWorkspaceRole(membership.role, 'VIEWER');
		recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-granted', {
			context: context || null,
			docId: room.docId,
			sourceWorkspaceId: room.sourceWorkspaceId,
			sourceNoteId: room.sourceNoteId,
			via: 'workspace-member',
			membershipRole: membership.role,
			accessRole: canEditWorkspaceContent(normalizedRole) ? 'EDITOR' : 'VIEWER',
			canManage: canManageWorkspace(normalizedRole),
		});
		return {
			docId: room.docId,
			sourceWorkspaceId: room.sourceWorkspaceId,
			sourceNoteId: room.sourceNoteId,
			accessRole: canEditWorkspaceContent(normalizedRole) ? 'EDITOR' : 'VIEWER',
			canManage: canManageWorkspace(normalizedRole),
			via: 'workspace-member',
		};
	}

	const collaborator = await prisma.noteCollaborator.findFirst({
		where: {
			docId: room.docId,
			userId: session.userId,
			revokedAt: null,
		},
		select: { id: true, role: true },
	});
	if (!collaborator) {
		recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-denied', {
			context: context || null,
			reason: 'collaborator-missing',
			docId: room.docId,
			sourceWorkspaceId: room.sourceWorkspaceId,
			sourceNoteId: room.sourceNoteId,
		});
		return null;
	}

	recordMoveDebugTrace(debugTraceId, 'resolve-doc-access-granted', {
		context: context || null,
		docId: room.docId,
		sourceWorkspaceId: room.sourceWorkspaceId,
		sourceNoteId: room.sourceNoteId,
		via: 'collaborator',
		accessRole: collaborator.role,
		canManage: false,
		collaboratorId: collaborator.id,
	});

	return {
		docId: room.docId,
		sourceWorkspaceId: room.sourceWorkspaceId,
		sourceNoteId: room.sourceNoteId,
		accessRole: collaborator.role,
		canManage: false,
		via: 'collaborator',
		collaboratorId: collaborator.id,
	};
}

const MENTION_STATUS_MAX_NOTES = 25;
const MENTION_STATUS_MAX_PEOPLE = 50;
const PERSON_FIELDS = { id: true, name: true, email: true, profileImage: true, disabled: true };

function toPerson(user) {
	return { id: user.id, name: user.name || null, email: user.email || null, profileImage: user.profileImage || null };
}

/**
 * Everyone who can see a note, as far as this viewer is allowed to know (see mention-people).
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ docId: string, sourceWorkspaceId: string, via?: string, collaboratorId?: string }} access
 */
async function listPeopleWhoCanSee(prisma, access) {
	const [collaborators, members, self] = await Promise.all([
		prisma.noteCollaborator.findMany({
			where: { docId: access.docId, revokedAt: null, user: { disabled: false } },
			select: { user: { select: PERSON_FIELDS } },
			orderBy: { createdAt: 'asc' },
		}),
		access.via === 'workspace-member'
			? prisma.workspaceMember.findMany({
				where: { workspaceId: access.sourceWorkspaceId, workspace: { is: { deletedAt: null } }, user: { disabled: false } },
				select: { user: { select: PERSON_FIELDS } },
			})
			: Promise.resolve([]),
		access.via === 'collaborator' && access.collaboratorId
			? prisma.noteCollaborator.findUnique({
				where: { id: access.collaboratorId },
				select: { invitation: { select: { inviter: { select: PERSON_FIELDS } } } },
			})
			: Promise.resolve(null),
	]);
	const people = new Map();
	for (const row of members) if (row.user) people.set(row.user.id, toPerson(row.user));
	const sharedBy = self && self.invitation ? self.invitation.inviter : null;
	if (sharedBy && !sharedBy.disabled) people.set(sharedBy.id, toPerson(sharedBy));
	for (const row of collaborators) if (row.user) people.set(row.user.id, toPerson(row.user));
	return Array.from(people.values()).sort((left, right) => String(left.name || left.email || '')
		.localeCompare(String(right.name || right.email || ''), undefined, { sensitivity: 'base' }));
}

/**
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ docId: string, sourceWorkspaceId: string, canManage: boolean }} access
 * @param {string[]} userIds
 * @returns {Promise<Record<string, { status: 'access' | 'invited' | 'none', role?: string }>>}
 */
async function readMentionStatuses(prisma, access, userIds) {
	const [members, collaborators, invitations] = await Promise.all([
		prisma.workspaceMember.findMany({
			where: { workspaceId: access.sourceWorkspaceId, userId: { in: userIds }, workspace: { is: { deletedAt: null } }, user: { disabled: false } },
			select: { userId: true },
		}),
		prisma.noteCollaborator.findMany({
			where: { docId: access.docId, userId: { in: userIds }, revokedAt: null, user: { disabled: false } },
			select: { userId: true },
		}),
		access.canManage
			? prisma.noteShareInvitation.findMany({
				where: { docId: access.docId, inviteeUserId: { in: userIds }, status: 'PENDING', revokedAt: null },
				select: { inviteeUserId: true, role: true },
			})
			: Promise.resolve([]),
	]);
	const canSee = new Set([...members, ...collaborators].map((row) => row.userId));
	const invitedRole = new Map(invitations.map((row) => [row.inviteeUserId, row.role]));
	const statuses = {};
	for (const userId of userIds) {
		if (canSee.has(userId)) statuses[userId] = { status: 'access' };
		else if (invitedRole.has(userId)) statuses[userId] = { status: 'invited', role: invitedRole.get(userId) };
		else statuses[userId] = { status: 'none' };
	}
	return statuses;
}

/**
 * Tell everyone who can see a note that somebody's access to it changed, so their open copies
 * redraw its @mentions ("Elena Ruiz · no access" becomes "Elena Ruiz" the moment she accepts).
 * The other sharing events go only to the two people involved. Older app versions read this as
 * one more sharing change and refresh their share state, which is harmless.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {((event: object) => unknown) | null | undefined} notify
 * @param {string} docId
 */
async function announceNoteAccessChanged(prisma, notify, docId) {
	if (typeof notify !== 'function' || !docId) return;
	const room = splitDocRoomId(docId);
	if (!room) return;
	const [members, collaborators] = await Promise.all([
		prisma.workspaceMember.findMany({
			where: { workspaceId: room.sourceWorkspaceId, workspace: { is: { deletedAt: null } } },
			select: { userId: true },
		}),
		prisma.noteCollaborator.findMany({ where: { docId, revokedAt: null }, select: { userId: true } }),
	]);
	const userIds = Array.from(new Set([...members, ...collaborators].map((row) => row.userId)));
	if (userIds.length === 0) return;
	await notify({ reason: 'note-share-access-changed', workspaceId: null, docId, userIds });
}

function mapInvitation(invitation) {
	// Invitations now carry enough metadata for the notifications modal to render
	// the sender avatar and note title without an extra client-side fetch.
	return {
		id: invitation.id,
		docId: invitation.docId,
		sourceWorkspaceId: invitation.sourceWorkspaceId,
		sourceNoteId: invitation.sourceNoteId,
		role: invitation.role,
		status: invitation.status,
		inviteeId: invitation.invitee ? invitation.invitee.id : null,
		inviteeEmail: invitation.inviteeEmail,
		inviteeName: invitation.inviteeName,
		inviteeProfileImage: invitation.invitee ? invitation.invitee.profileImage || null : null,
		createdAt: invitation.createdAt.toISOString(),
		updatedAt: invitation.updatedAt.toISOString(),
		respondedAt: invitation.respondedAt ? invitation.respondedAt.toISOString() : null,
		revokedAt: invitation.revokedAt ? invitation.revokedAt.toISOString() : null,
		inviter: invitation.inviter
			? {
				id: invitation.inviter.id,
				name: invitation.inviter.name,
				email: invitation.inviter.email,
				profileImage: invitation.inviter.profileImage || null,
			}
			: null,
		noteTitle: invitation.document ? readDocumentTitle(invitation.document.state) : '',
		placement: invitation.placement
			? {
				id: invitation.placement.id,
				targetWorkspaceId: invitation.placement.targetWorkspaceId,
				folderName: invitation.placement.folderName,
				deletedAt: invitation.placement.deletedAt ? invitation.placement.deletedAt.toISOString() : null,
			}
			: null,
	};
}

function mapPlacement(placement) {
	return {
		id: placement.id,
		aliasId: `shared-placement:${placement.id}`,
		roomId: placement.collaborator.docId,
		targetWorkspaceId: placement.targetWorkspaceId,
		sourceWorkspaceId: placement.collaborator.sourceWorkspaceId,
		sourceNoteId: placement.collaborator.sourceNoteId,
		role: placement.collaborator.role,
		folderName: placement.folderName,
		collectionId: normalizeOptionalId(placement.collectionId),
		labelIds: normalizeLabelIds(placement.labelIds),
		inviter: placement.invitation && placement.invitation.inviter
			? {
				id: placement.invitation.inviter.id,
				name: placement.invitation.inviter.name,
				email: placement.invitation.inviter.email,
			}
			: null,
		createdAt: placement.createdAt.toISOString(),
		updatedAt: placement.updatedAt.toISOString(),
	};
}

function mapCollaborator(collaborator) {
	return {
		id: collaborator.id,
		userId: collaborator.userId,
		role: collaborator.role,
		accessSource: 'direct',
		revokedAt: collaborator.revokedAt ? collaborator.revokedAt.toISOString() : null,
		createdAt: collaborator.createdAt.toISOString(),
		updatedAt: collaborator.updatedAt.toISOString(),
		user: collaborator.user
			? {
				id: collaborator.user.id,
				name: collaborator.user.name,
				email: collaborator.user.email,
				profileImage: collaborator.user.profileImage || null,
				isSupporter: collaborator.user.isSupporter ?? false,
			}
			: null,
	};
}

function mapInheritedWorkspaceCollaborator(member) {
	const normalizedRole = normalizeWorkspaceRole(member.role, 'VIEWER');
	return {
		id: `workspace-member:${member.userId}`,
		userId: member.userId,
		role: canEditWorkspaceContent(normalizedRole) ? 'EDITOR' : 'VIEWER',
		accessSource: 'workspace',
		revokedAt: null,
		// Workspace memberships do not carry per-row timestamps in Prisma, so use a
		// stable sentinel value and sort the final list by identity instead.
		createdAt: new Date(0).toISOString(),
		updatedAt: new Date(0).toISOString(),
		user: member.user
			? {
				id: member.user.id,
				name: member.user.name,
				email: member.user.email,
				profileImage: member.user.profileImage || null,
			}
			: null,
	};
}

function mergeVisibleCollaborators(directCollaborators, workspaceMembers, currentUserId) {
	const merged = new Map();

	for (const collaborator of directCollaborators) {
		if (!collaborator || collaborator.userId === currentUserId) continue;
		merged.set(collaborator.userId, mapCollaborator(collaborator));
	}

	for (const member of workspaceMembers) {
		if (!member || member.userId === currentUserId || !canViewWorkspace(member.role)) continue;
		// Workspace-derived access should appear in the collaborator list, but it must
		// override any direct note-share row so the UI does not offer revoke/remove
		// actions that would leave workspace access intact.
		merged.set(member.userId, mapInheritedWorkspaceCollaborator(member));
	}

	return Array.from(merged.values()).sort((left, right) => {
		const leftLabel = left.user ? `${left.user.name || ''}${left.user.email || ''}` : left.userId;
		const rightLabel = right.user ? `${right.user.name || ''}${right.user.email || ''}` : right.userId;
		return String(leftLabel || '').localeCompare(String(rightLabel || ''));
	});
}

function dedupeInvitationList(invitations) {
	const deduped = new Map();
	for (const invitation of invitations || []) {
		if (!invitation || invitation.revokedAt) continue;
		const key = `${invitation.docId}::${normalizeEmail(invitation.inviteeEmail)}::${invitation.status}`;
		const existing = deduped.get(key);
		if (!existing) {
			deduped.set(key, invitation);
			continue;
		}
		const existingUpdated = Date.parse(existing.updatedAt || existing.createdAt || '') || 0;
		const nextUpdated = Date.parse(invitation.updatedAt || invitation.createdAt || '') || 0;
		if (nextUpdated >= existingUpdated) {
			deduped.set(key, invitation);
		}
	}
	return Array.from(deduped.values()).sort((left, right) => {
		const leftPending = left.status === 'PENDING' ? 0 : 1;
		const rightPending = right.status === 'PENDING' ? 0 : 1;
		if (leftPending !== rightPending) return leftPending - rightPending;
		const leftCreated = Date.parse(left.createdAt || '') || 0;
		const rightCreated = Date.parse(right.createdAt || '') || 0;
		return rightCreated - leftCreated;
	});
}

const {
	emitNoteSharedActivity,
	emitNoteShareAcceptedActivity,
	emitShareAccessChangedActivity,
	revealInvitationActivity,
} = require('./activityEmitter');

/** The question an invitation asks has been answered or withdrawn already. */
function sendInvitationClosed(res) {
	jsonResponse(res, 409, { error: 'This invitation is no longer open. Ask for a new one.', code: 'STALE_INVITATION' });
}

/**
 * @param {{ prisma: any, onWorkspaceMetadataChanged?: Function | null, persistence?: { readLiveDocState?: (docId: string) => Uint8Array | null } | null }} deps
 *   `persistence` lets checks read a room somebody has open, which runs a few seconds ahead of
 *   PostgreSQL. Optional: without it they read the saved copy only.
 */
// Sharing events that change who can see a note. These also go to everyone who can see it.
const ACCESS_CHANGING_REASONS = new Set([
	'note-share-invited',
	'note-share-invite-revoked',
	'note-share-declined',
	'note-share-accepted',
	'note-share-revoked',
]);

function createNoteShareRouter({ prisma, onWorkspaceMetadataChanged: publishMetadata = null, persistence = null }) {
	// Every sharing event below goes to the people involved, as before. The ones that change who can
	// see the note are then announced to everyone who can see it, so the @mentions in their open
	// copies update (announceNoteAccessChanged).
	const onWorkspaceMetadataChanged = typeof publishMetadata === 'function'
		? async (event) => {
			await publishMetadata(event);
			if (event && event.docId && ACCESS_CHANGING_REASONS.has(event.reason)) {
				announceNoteAccessChanged(prisma, publishMetadata, event.docId).catch((err) => {
					console.warn('[note-share] access-changed publish failed:', err.message);
				});
			}
		}
		: null;

	function requireAuth(req, res) {
		if (!req.auth || !req.auth.userId) {
			jsonResponse(res, 401, { error: 'Not authenticated' });
			return null;
		}
		return req.auth;
	}

	return function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = req.method || 'GET';

		if (!enforceSameOrigin(req, res)) return true;

		if (pathname === '/api/note-shares/invitations' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const user = await getSessionUser(prisma, session);
					if (!user || user.disabled) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					await prisma.noteShareInvitation.updateMany({
						where: {
							inviteeUserId: null,
							inviteeEmail: normalizeEmail(user.email),
						},
						data: { inviteeUserId: user.id, inviteeName: user.name },
					});

					const invitations = await prisma.noteShareInvitation.findMany({
						where: {
							revokedAt: null,
							OR: [
								{ inviteeUserId: user.id },
								{ inviteeUserId: null, inviteeEmail: normalizeEmail(user.email) },
							],
						},
						include: {
							inviter: { select: { id: true, name: true, email: true, profileImage: true } },
							document: { select: { state: true } },
							placement: true,
						},
						orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
						take: 50,
					});
					const normalizedInvitations = invitations.map(mapInvitation);
					const dedupedInvitations = dedupeInvitationList(normalizedInvitations);

					// EVERY pending invitation counts, mention-sourced ones included.
					//
					// This used to exclude source === 'mention' to avoid double-counting,
					// back when a mention ALSO dropped a visible inbox card and both the
					// invitation and that card's unread state fed the same bell badge.
					// Since the surfaces were split — bell = things you owe an answer,
					// inbox = the log — a mention's invitation is the ONLY thing that
					// reaches the bell, and excluding it meant being @mentioned into a note
					// you can't see produced no badge at all: the invitation appeared only
					// if you happened to open the panel by hand.
					const pendingCount = invitations.filter((inv) => inv.status === 'PENDING').length;
					jsonResponse(res, 200, {
						invitations: dedupedInvitations,
						pendingCount,
					});
				} catch (err) {
					console.error('[note-share] list invitations error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-shares/placements' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					// scope=all answers "every note shared with me, wherever I put it" in one request.
					// Asking workspace by workspace meant the client had to already know which
					// workspaces to ask about, and it only ever asked about the active one plus the
					// Shared With Me ones — so a note accepted into Personal while working somewhere
					// else existed, was perfectly accessible, and was invisible to the client. It
					// couldn't resolve the note's room, so opening it drew a blank screen. Placements
					// are keyed by userId, so "all of mine" needs no workspace list to be correct.
					if (String(url.searchParams.get('scope') || '').trim() === 'all') {
						const allPlacements = await prisma.noteSharePlacement.findMany({
							where: {
								userId: session.userId,
								deletedAt: null,
								collaborator: { revokedAt: null },
								// Still gated on live membership: leaving or losing a workspace must drop
								// its placements out of the list, exactly as the per-workspace branch's
								// findLiveWorkspaceMembership check below does.
								targetWorkspace: {
									is: {
										deletedAt: null,
										members: { some: { userId: session.userId } },
									},
								},
							},
							include: {
								collaborator: true,
								invitation: {
									include: {
										inviter: { select: { id: true, name: true, email: true } },
									},
								},
							},
							orderBy: { createdAt: 'desc' },
						});
						jsonResponse(res, 200, {
							placements: allPlacements.map((placement) => mapPlacement(placement)),
						});
						return;
					}
					const requestedWorkspaceId = typeof url.searchParams.get('workspaceId') === 'string'
						? String(url.searchParams.get('workspaceId')).trim()
						: '';
					const targetWorkspaceId = requestedWorkspaceId || session.workspaceId || null;
					if (!targetWorkspaceId) {
						jsonResponse(res, 400, { error: 'No active workspace' });
						return;
					}

					const member = await findLiveWorkspaceMembership(prisma, session.userId, targetWorkspaceId, { role: true });
					if (!member) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const placements = await prisma.noteSharePlacement.findMany({
						where: {
							userId: session.userId,
							targetWorkspaceId,
							deletedAt: null,
							collaborator: { revokedAt: null },
						},
						include: {
							collaborator: true,
							invitation: {
								include: {
									inviter: { select: { id: true, name: true, email: true } },
								},
							},
						},
						orderBy: { createdAt: 'desc' },
					});

					jsonResponse(res, 200, {
						placements: placements.map((placement) => mapPlacement(placement)),
					});
				} catch (err) {
					console.error('[note-share] list placements error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const placementMatch = pathname.match(/^\/api\/note-shares\/placements\/([^/]+)$/);
		if (placementMatch && method === 'PUT') {
			const placementId = decodeURIComponent(placementMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					const placement = await prisma.noteSharePlacement.findUnique({
						where: { id: placementId },
						include: {
							collaborator: true,
							invitation: {
								include: {
									inviter: { select: { id: true, name: true, email: true } },
								},
							},
						},
					});
					if (!placement || placement.deletedAt || placement.userId !== session.userId || placement.collaborator.revokedAt) {
						jsonResponse(res, 404, { error: 'Placement not found' });
						return;
					}
					const targetMembership = await findLiveWorkspaceMembership(prisma, session.userId, placement.targetWorkspaceId, { role: true });
					if (!targetMembership) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					const updated = await prisma.noteSharePlacement.update({
						where: { id: placement.id },
						data: {
							collectionId: body && typeof body === 'object' && 'collectionId' in body
								? normalizeOptionalId(body.collectionId)
								: placement.collectionId,
							labelIds: body && typeof body === 'object' && 'labelIds' in body
								? normalizeLabelIds(body.labelIds)
								: normalizeLabelIds(placement.labelIds),
						},
						include: {
							collaborator: true,
							invitation: {
								include: {
									inviter: { select: { id: true, name: true, email: true } },
								},
							},
						},
					});
					jsonResponse(res, 200, { placement: mapPlacement(updated) });
				} catch (err) {
					console.error('[note-share] update placement error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-shares/invitations' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const access = await resolveDocAccess(prisma, session, body.docId);
					if (!access || !access.canManage) {
						// "Can't get at the note" stays a plain 403. A note made offline can be shared
						// before it has reached us, and the app has to know to try that one again.
						jsonResponse(res, 403, access ? CANNOT_MANAGE_SHARING : { error: 'Forbidden' });
						return;
					}

					// A note in an encrypted workspace can't be shared on its own yet: its key can only
					// go to the owner's own devices until the device check reaches other people (plan
					// phase 6), so the invitation would open nothing. Before the person is looked up, so
					// the answer says nothing about who has an account.
					if (await isWorkspaceEncrypted(prisma, access.sourceWorkspaceId)) {
						jsonResponse(res, 409, encryptedWorkspaceResponse(new EncryptedWorkspaceError(String(access.sourceWorkspaceId), 'share its notes one at a time yet')));
						return;
					}

					// A name only finds someone this person already knows (server/knownPeople.js).
					const invitee = await resolveInviteeForInviter(prisma, body.identifier, session.userId);
					if (invitee && invitee.ambiguous) {
						jsonResponse(res, 409, PERSON_AMBIGUOUS);
						return;
					}
					if (!invitee || !invitee.email) {
						jsonResponse(res, 404, PERSON_NOT_FOUND);
						return;
					}

					const actor = await getSessionUser(prisma, session);
					if (!actor || actor.disabled) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					if (invitee.user && invitee.user.id === actor.id) {
						jsonResponse(res, 400, { error: 'You already have access to this note' });
						return;
					}

					const activeCollaborator = invitee.user
						? await prisma.noteCollaborator.findFirst({
							where: {
								docId: access.docId,
								userId: invitee.user.id,
								revokedAt: null,
							},
							select: { id: true },
						})
						: null;
					if (activeCollaborator) {
						jsonResponse(res, 409, { error: 'User is already a collaborator' });
						return;
					}

					const role = normalizeRole(body.role);
					const existingInvitation = await prisma.noteShareInvitation.findFirst({
						where: {
							docId: access.docId,
							inviteeEmail: invitee.email,
							revokedAt: null,
						},
						select: { id: true },
					});

					const invitation = existingInvitation
						? await prisma.noteShareInvitation.update({
							where: { id: existingInvitation.id },
							data: {
								docId: access.docId,
								sourceWorkspaceId: access.sourceWorkspaceId,
								sourceNoteId: access.sourceNoteId,
								inviterUserId: actor.id,
								inviteeUserId: invitee.user ? invitee.user.id : null,
								inviteeEmail: invitee.email,
								inviteeName: invitee.user ? invitee.user.name : null,
								role,
								status: 'PENDING',
								respondedAt: null,
								revokedAt: null,
							},
							include: {
								inviter: { select: { id: true, name: true, email: true, profileImage: true } },
								invitee: { select: { id: true, name: true, email: true, profileImage: true } },
								placement: true,
							},
						})
						: await prisma.noteShareInvitation.create({
							data: {
								docId: access.docId,
								sourceWorkspaceId: access.sourceWorkspaceId,
								sourceNoteId: access.sourceNoteId,
								inviterUserId: actor.id,
								inviteeUserId: invitee.user ? invitee.user.id : null,
								inviteeEmail: invitee.email,
								inviteeName: invitee.user ? invitee.user.name : null,
								role,
							},
							include: {
								inviter: { select: { id: true, name: true, email: true, profileImage: true } },
								invitee: { select: { id: true, name: true, email: true, profileImage: true } },
								placement: true,
							},
						});

					jsonResponse(res, 201, { invitation: mapInvitation(invitation) });

					// The note's title, for the inbox card and the push. Without it the invitee's
					// card said "shared a note with you" and never which one - the emitter has
					// always taken a title, this route just never looked one up. Same lookup
					// as the accept route; a failure only costs the name, not the invitation.
					let sharedNoteTitle = null;
					if (invitee.user) {
						try {
							const sharedDoc = await prisma.document.findUnique({ where: { docId: access.docId }, select: { state: true } });
							if (sharedDoc?.state) sharedNoteTitle = readDocumentTitle(sharedDoc.state) || null;
						} catch { /* non-fatal */ }
					}

					// Fire push notification to the invitee if they are a registered user.
					// Suppress for mention-sourced invitations — the push was already sent
					// by YjsPersistenceAdapter when the invitation was created.
					if (invitee.user && invitation.source !== 'mention') {
						try {
							const { sendPushToUser } = require('./pushService');
							await sendPushToUser(prisma, invitee.user.id, {
								type: 'note-share',
								title: '📝 Note Share Invitation',
								body: sharedNoteTitle
									? `${actor.name || 'Someone'} shared "${sharedNoteTitle}" with you.`
									: `${actor.name || 'Someone'} shared a note with you.`,
								data: { type: 'note-share', docId: access.docId, url: '/' },
							});
						} catch (pushErr) {
							console.warn('[push] note-share push failed:', pushErr.message);
						}
					}

					if (invitee.user) {
						try {
							await emitNoteSharedActivity(prisma, {
								actorId: actor.id,
								inviteeUserId: invitee.user.id,
								// Carried so acceptance can find this exact card again and reveal it.
								invitationId: invitation.id,
								sourceDocId: access.docId,
								sourceWorkspaceId: access.sourceWorkspaceId,
								sourceNoteId: access.sourceNoteId,
								noteTitle: sharedNoteTitle,
							});
						} catch (emitErr) {
							console.warn('[activity] note_shared emit failed:', emitErr.message);
						}
					}

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'note-share-invited',
								workspaceId: access.sourceWorkspaceId,
								docId: access.docId,
								userIds: invitee.user ? [invitee.user.id, actor.id] : [actor.id],
							});
						} catch (publishErr) {
							console.warn('[note-share] invite publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[note-share] create invitation error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (pathname === '/api/note-shares/attached-drawing-access' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const access = await resolveDocAccess(prisma, session, body.parentDocId);
					if (!access) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const drawingDocId = resolveDocRoomId(body.drawingDocId, access.sourceWorkspaceId);
					const drawingRoom = splitDocRoomId(drawingDocId);
					if (!drawingDocId || !drawingRoom || drawingRoom.sourceWorkspaceId !== access.sourceWorkspaceId) {
						jsonResponse(res, 400, { error: 'Attached drawing must stay in the parent workspace' });
						return;
					}

					// Being on the parent note says nothing about the room being asked for. Without
					// this, any room in the workspace would do, the note registry included (see
					// server/attachedDrawingAccess.js).
					const verdict = await checkAttachedDrawingTarget({ prisma, persistence, parentRoom: access, drawingRoom });
					if (!verdict.ok) {
						// Logged: a legitimate client never asks for one of these, so it's either a
						// bug worth hearing about or somebody trying it on.
						console.warn('[note-share] attached drawing refused', JSON.stringify({
							userId: session.userId,
							parentDocId: access.docId,
							drawingDocId,
							reason: verdict.reason,
						}));
						jsonResponse(res, 403, { error: 'Not a drawing attached to this note' });
						return;
					}

					const drawingDocument = await prisma.document.findUnique({
						where: { docId: drawingDocId },
						select: { docId: true, workspaceId: true },
					});
					if (drawingDocument && String(drawingDocument.workspaceId) !== drawingRoom.sourceWorkspaceId) {
						jsonResponse(res, 404, { error: 'Attached drawing not found' });
						return;
					}
					// Below creates the drawing as an empty PLAINTEXT room, and the check above it read the
					// parent note; an encrypted workspace gets a parent-to-drawing link table instead
					// (plan decision 16).
					if (await isWorkspaceEncrypted(prisma, drawingRoom.sourceWorkspaceId)) {
						jsonResponse(res, 409, encryptedWorkspaceResponse(new EncryptedWorkspaceError(drawingRoom.sourceWorkspaceId, 'share an attached drawing this way')));
						return;
					}

					if (!drawingDocument) {
						const emptyDoc = new Y.Doc();
						try {
							await prisma.document.create({
								data: {
									workspaceId: drawingRoom.sourceWorkspaceId,
									docId: drawingDocId,
									state: Buffer.from(Y.encodeStateAsUpdate(emptyDoc)),
									stateVector: Buffer.from(Y.encodeStateVector(emptyDoc)),
								},
							});
						} catch (createErr) {
							const code = typeof createErr === 'object' && createErr && 'code' in createErr ? String(createErr.code) : '';
							if (code !== 'P2002') {
								throw createErr;
							}
						} finally {
							emptyDoc.destroy();
						}
					}

					// EDITORs propagate access to all parent note collaborators.
					// VIEWERs (and any other non-editor role) only register themselves
					// so they can open the drawing without causing a WS auth loop.
					// A view-only member of the workspace needs no row at all: they can open the
					// drawing as a member, and a row would still be there after they'd left.
					const viaWorkspace = access.via === 'workspace-member';
					const selfOnly = viaWorkspace ? [] : [{ userId: session.userId, role: access.accessRole }];
					const onParentNote = access.accessRole === 'EDITOR'
						? await prisma.noteCollaborator.findMany({
							where: {
								docId: access.docId,
								revokedAt: null,
							},
							select: { userId: true, role: true },
						})
						: selfOnly;

					// Check which rows already exist with the correct role so we can skip
					// upserts (and the metadata event) when nothing actually changed.
					// This prevents an infinite refresh loop: upsert → metadata event →
					// client re-renders → loadDrawingDoc → upsert → … (defense-in-depth
					// alongside the client-side fix that removed syncAttachedDrawingAccess
					// from loadDrawingDoc).
					const existingRows = await prisma.noteCollaborator.findMany({
						where: {
							docId: drawingDocId,
							userId: { in: onParentNote.map((c) => c.userId) },
						},
						select: { userId: true, role: true, revokedAt: true },
					});
					const existingMap = new Map(existingRows.map((r) => [r.userId, r]));
					// Being an editor on THIS note doesn't make anybody an editor of a drawing they can
					// only look at through another one. Only looked up for people who'd gain by it, so
					// it costs nothing once the rows are right. A row that was taken away still says what
					// it used to be, so it doesn't count as having it.
					const editsItNow = (userId) => {
						const row = existingMap.get(userId);
						return Boolean(row && !row.revokedAt && row.role === 'EDITOR');
					};
					const mayOnlyLook = await findViewOnlyDrawings({
						prisma,
						persistence,
						userIds: onParentNote.filter((c) => c.role === 'EDITOR' && !editsItNow(c.userId)).map((c) => c.userId),
						drawings: [drawingRoom],
						exceptDocId: access.docId,
					});
					const collaboratorsToSync = onParentNote.map((c) => (mayOnlyLook(c.userId, drawingRoom) ? { ...c, role: 'VIEWER' } : c));
					const needsUpsert = collaboratorsToSync.filter((c) => {
						const row = existingMap.get(c.userId);
						if (!row) return true;
						// A revoked row means this person was taken off the note this drawing hangs on.
						// Only somebody in the workspace brings it back here. From outside, being on some
						// other note would be enough to ask for it. Being let back onto the note itself
						// restores its drawings too (noteShareLifecycle.js), so nobody gets stuck.
						if (row.revokedAt) return viaWorkspace;
						return row.role !== c.role;
					});

					if (needsUpsert.length > 0) {
						// `revokedAt: null` below brings a revoked row back. Right here and not in general:
						// everyone in this list is on the parent note now, and a revoked row only gets this
						// far when somebody in the workspace is asking (the filter above).
						await prisma.$transaction(needsUpsert.map((collaborator) => prisma.noteCollaborator.upsert({
							where: { docId_userId: { docId: drawingDocId, userId: collaborator.userId } },
							update: {
								sourceWorkspaceId: drawingRoom.sourceWorkspaceId,
								sourceNoteId: drawingRoom.sourceNoteId,
								role: collaborator.role,
								revokedAt: null,
							},
							create: {
								docId: drawingDocId,
								sourceWorkspaceId: drawingRoom.sourceWorkspaceId,
								sourceNoteId: drawingRoom.sourceNoteId,
								userId: collaborator.userId,
								role: collaborator.role,
							},
						})));
					}

					jsonResponse(res, 200, { ok: true, collaboratorCount: collaboratorsToSync.length });

					// Only publish the metadata event when rows were actually created or
					// updated (i.e. something changed).  Firing on no-op upserts would
					// trigger refreshNoteShareState on every client, which re-renders
					// App.tsx, which produces a new loadDrawingDoc function reference,
					// which makes DrawingsPanel re-run its effect — an infinite loop.
					if (typeof onWorkspaceMetadataChanged === 'function' && needsUpsert.length > 0) {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'note-share-updated',
								workspaceId: drawingRoom.sourceWorkspaceId,
								docId: drawingDocId,
								userIds: needsUpsert.map((collaborator) => collaborator.userId),
							});
						} catch (publishErr) {
							console.warn('[note-share] attached drawing publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[note-share] attached drawing collaborator sync error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── People for the @ list in one note ──────────────────────────────
		// GET /api/note-shares/mention-people?docId=
		//
		// Who can already see the note (mentioning them just tells them) and, only for someone who
		// may share it, the people they know who can't yet (mentioning one of them invites them).
		// The list used to be the same for every note: every member of your current workspace plus
		// everyone you had ever worked with anywhere, so the @ list offered people who couldn't see
		// the note, and someone it was shared with saw their own workspace's members, not the note's.
		//
		// An outside collaborator gets what the Share box already shows them: the note's other
		// collaborators and whoever shared it with them. Never the owner's whole workspace.
		if (pathname === '/api/note-shares/mention-people' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const access = await resolveDocAccess(prisma, session, url.searchParams.get('docId'), { context: 'mention-people' });
					if (!access) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					const canSee = await listPeopleWhoCanSee(prisma, access);
					const canSeeIds = new Set(canSee.map((person) => person.id));
					const invite = access.canManage
						? (await listKnownPeople(prisma, session.userId)).filter((person) => !canSeeIds.has(person.id))
						: [];
					jsonResponse(res, 200, { docId: access.docId, canManage: access.canManage === true, canSee, invite });
				} catch (err) {
					console.error('[note-share] mention people error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// ── What each @mention in a note should say ───────────────────────
		// POST /api/note-shares/mention-status  { notes: [{ docId, userIds }] }
		//
		// For each person mentioned: 'access' (can see the note), 'invited' (an invitation is waiting
		// for an answer) or 'none'. 'invited' is only ever told to someone who may share the note,
		// the same people who see waiting invitations in the Share box; everyone else sees 'none',
		// which is true for them too: the person can't open it yet. Several notes per request,
		// because the grid shows mentions on many cards at once.
		if (pathname === '/api/note-shares/mention-status' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					const requested = body && Array.isArray(body.notes) ? body.notes.slice(0, MENTION_STATUS_MAX_NOTES) : null;
					if (!requested) {
						jsonResponse(res, 400, { error: 'notes must be an array' });
						return;
					}
					const notes = {};
					for (const entry of requested) {
						const rawDocId = entry && typeof entry.docId === 'string' ? entry.docId : '';
						const userIds = entry && Array.isArray(entry.userIds)
							? Array.from(new Set(entry.userIds.filter((id) => typeof id === 'string' && id))).slice(0, MENTION_STATUS_MAX_PEOPLE)
							: [];
						if (!rawDocId || userIds.length === 0) continue;
						const access = await resolveDocAccess(prisma, session, rawDocId, { context: 'mention-status' });
						// A note this person can't open gets no answer at all, not "nobody can see it".
						if (!access) continue;
						notes[rawDocId] = await readMentionStatuses(prisma, access, userIds);
					}
					jsonResponse(res, 200, { notes });
				} catch (err) {
					console.error('[note-share] mention status error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const collaboratorsMatch = pathname === '/api/note-shares/collaborators' && method === 'GET';
		if (collaboratorsMatch) {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const rawDocId = url.searchParams.get('docId');
					const debugTraceId = normalizeMoveDebugTraceId(url.searchParams.get('debugTraceId') || req.headers['x-fn-debug-trace']);
					recordMoveDebugTrace(debugTraceId, 'note-share-collaborators-request', {
						userId: String(session.userId || ''),
						sessionWorkspaceId: typeof session.workspaceId === 'string' ? session.workspaceId : null,
						rawDocId,
					});
					const access = await resolveDocAccess(prisma, session, rawDocId, {
						debugTraceId,
						context: 'note-share-collaborators',
					});
					if (!access) {
						recordMoveDebugTrace(debugTraceId, 'note-share-collaborators-denied', {
							userId: String(session.userId || ''),
							rawDocId,
						});
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const [collaborators, pendingInvites, selfCollaborator, workspaceMembers, currentUser, document] = await Promise.all([
						prisma.noteCollaborator.findMany({
							where: { docId: access.docId, revokedAt: null },
							include: { user: { select: { id: true, name: true, email: true, profileImage: true, isSupporter: true } } },
							orderBy: { createdAt: 'asc' },
						}),
						prisma.noteShareInvitation.findMany({
							where: { docId: access.docId, status: 'PENDING', revokedAt: null },
							include: {
								inviter: { select: { id: true, name: true, email: true, profileImage: true } },
								invitee: { select: { id: true, name: true, email: true, profileImage: true } },
								placement: true,
							},
							orderBy: { createdAt: 'desc' },
						}),
						access.via === 'collaborator' && access.collaboratorId
							? prisma.noteCollaborator.findUnique({
								where: { id: access.collaboratorId },
								include: {
									invitation: {
										include: {
											inviter: { select: { id: true, name: true, email: true, profileImage: true } },
										},
									},
								},
							})
							: Promise.resolve(null),
						prisma.workspaceMember.findMany({
							where: {
								workspaceId: access.sourceWorkspaceId,
								workspace: { is: { deletedAt: null } },
							},
							include: {
								user: { select: { id: true, name: true, email: true, profileImage: true, disabled: true } },
							},
							orderBy: { userId: 'asc' },
						}),
						prisma.user.findUnique({
							where: { id: session.userId },
							select: { id: true, name: true, email: true, profileImage: true },
						}),
						prisma.document.findUnique({
							where: { docId: access.docId },
							select: { state: true },
						}),
					]);

					const directCollaborators = access.via === 'collaborator' && access.collaboratorId
						? collaborators.filter((collaborator) => collaborator.id !== access.collaboratorId)
						: collaborators;
					const visibleWorkspaceMembers = access.via === 'workspace-member'
						? workspaceMembers.filter((member) => member.user && member.user.disabled !== true)
						: [];
					const visibleCollaborators = mergeVisibleCollaborators(directCollaborators, visibleWorkspaceMembers, session.userId);
					recordMoveDebugTrace(debugTraceId, 'note-share-collaborators-response', {
						docId: access.docId,
						sourceWorkspaceId: access.sourceWorkspaceId,
						sourceNoteId: access.sourceNoteId,
						via: access.via || null,
						accessRole: access.accessRole,
						canManage: access.canManage === true,
						visibleCollaboratorCount: visibleCollaborators.length,
						pendingInvitationCount: access.canManage ? pendingInvites.length : 0,
						workspaceMemberCount: visibleWorkspaceMembers.length,
						directCollaboratorCount: directCollaborators.length,
					});

					jsonResponse(res, 200, {
						roomId: access.docId,
						sourceWorkspaceId: access.sourceWorkspaceId,
						sourceNoteId: access.sourceNoteId,
						noteTitle: readDocumentTitle(document && document.state ? document.state : null),
						accessRole: access.accessRole,
						canManage: access.canManage,
						currentUserId: session.userId,
						currentUser: currentUser
							? {
								id: currentUser.id,
								name: currentUser.name,
								email: currentUser.email,
								profileImage: currentUser.profileImage || null,
							}
							: null,
						selfCollaboratorId: access.via === 'collaborator' ? access.collaboratorId || null : null,
						sharedBy: selfCollaborator && selfCollaborator.invitation && selfCollaborator.invitation.inviter
							? {
								id: selfCollaborator.invitation.inviter.id,
								name: selfCollaborator.invitation.inviter.name,
								email: selfCollaborator.invitation.inviter.email,
								profileImage: selfCollaborator.invitation.inviter.profileImage || null,
							}
							: null,
						collaborators: visibleCollaborators,
						pendingInvitations: access.canManage ? pendingInvites.map(mapInvitation) : [],
					});
				} catch (err) {
					console.error('[note-share] collaborators error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const invitationRevokeMatch = pathname.match(/^\/api\/note-shares\/invitations\/([^/]+)$/);
		if (invitationRevokeMatch && method === 'DELETE') {
			const invitationId = decodeURIComponent(invitationRevokeMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const invitation = await prisma.noteShareInvitation.findUnique({
						where: { id: invitationId },
						include: {
							inviter: { select: { id: true, name: true, email: true, profileImage: true } },
							placement: true,
							document: { select: { state: true } },
						},
					});
					if (!invitation) {
						jsonResponse(res, 404, { error: 'Invitation not found' });
						return;
					}

					const membership = await findLiveWorkspaceMembership(prisma, session.userId, invitation.sourceWorkspaceId, { role: true });
					if (!membership || !canManageWorkspace(normalizeWorkspaceRole(membership.role, 'VIEWER'))) {
						jsonResponse(res, 403, CANNOT_MANAGE_SHARING);
						return;
					}

					// One guarded write, so an accept that lands at the same moment can't end up as a
					// withdrawn invitation with somebody on the note anyway.
					if (!(await claimInvitation(prisma, invitation.id, { status: 'REVOKED', revokedAt: new Date() }))) {
						jsonResponse(res, 409, { error: 'Invitation changed before this action could sync', code: 'STALE_INVITATION' });
						return;
					}
					const revoked = await prisma.noteShareInvitation.findUnique({
						where: { id: invitation.id },
						include: {
							inviter: { select: { id: true, name: true, email: true, profileImage: true } },
							placement: true,
							document: { select: { state: true } },
						},
					});

					jsonResponse(res, 200, { invitation: mapInvitation(revoked) });

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							// Refresh every open client after the cancel succeeds so pending invite
							// rows disappear without waiting for a manual reload.
							await onWorkspaceMetadataChanged({
								reason: 'note-share-invite-revoked',
								workspaceId: revoked.sourceWorkspaceId,
								docId: revoked.docId,
								userIds: Array.from(new Set([
									session.userId,
									revoked.inviterUserId,
									revoked.inviteeUserId,
								].filter(Boolean))),
							});
						} catch (publishErr) {
							console.warn('[note-share] revoke invitation publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[note-share] revoke invitation error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const invitationActionMatch = pathname.match(/^\/api\/note-shares\/invitations\/([^/]+)\/(accept|decline)$/);
		if (invitationActionMatch && method === 'POST') {
			const invitationId = decodeURIComponent(invitationActionMatch[1]);
			const action = invitationActionMatch[2];
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					const user = await getSessionUser(prisma, session);
					if (!user || user.disabled) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const invitation = await prisma.noteShareInvitation.findUnique({
						where: { id: invitationId },
						include: {
							inviter: { select: { id: true, name: true, email: true } },
							placement: true,
						},
					});
					if (!invitation) {
						jsonResponse(res, 404, { error: 'Invitation not found' });
						return;
					}

					const emailMatches = normalizeEmail(invitation.inviteeEmail) === normalizeEmail(user.email);
					const userMatches = invitation.inviteeUserId ? String(invitation.inviteeUserId) === user.id : emailMatches;
					if (!userMatches) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					if (action === 'decline') {
						const result = await declineInvitation({ prisma, invitation, user });
						if (result.outcome === 'stale') {
							sendInvitationClosed(res);
							return;
						}
						jsonResponse(res, 200, { invitation: mapInvitation(result.invitation) });
						// The same decline sent twice: everybody has heard about it already.
						if (result.outcome === 'repeat') return;

						// A decline used to vanish without trace on both sides. Now both get a
						// card: the inviter needs to know their share went nowhere, and the
						// decliner's own log should say what they did with it. Neither card
						// opens the note — nobody involved has anything to open. The withheld
						// mention/share card stays withheld forever; "Alice mentioned you",
						// linking into a note you just refused, would be a worse card than none.
						try {
							let declinedNoteTitle = null;
							try {
								const declinedDoc = await prisma.document.findUnique({ where: { docId: invitation.docId }, select: { state: true } });
								if (declinedDoc?.state) declinedNoteTitle = readDocumentTitle(declinedDoc.state);
							} catch { /* non-fatal */ }
							await emitShareAccessChangedActivity(prisma, {
								kind: 'note_share_declined',
								actorId: user.id,
								otherUserId: invitation.inviterUserId,
								sourceDocId: invitation.docId,
								sourceWorkspaceId: invitation.sourceWorkspaceId,
								sourceNoteId: invitation.sourceNoteId,
								noteTitle: declinedNoteTitle,
								openable: false,
							});
							if (typeof onWorkspaceMetadataChanged === 'function') {
								onWorkspaceMetadataChanged({
									reason: 'inbox_updated',
									workspaceId: null,
									userIds: [invitation.inviterUserId, user.id],
								}).catch(() => {});
							}
						} catch (emitErr) {
							console.warn('[activity] note_share_declined emit failed:', emitErr.message);
						}

						if (typeof onWorkspaceMetadataChanged === 'function') {
							try {
								await onWorkspaceMetadataChanged({
									reason: 'note-share-declined',
									workspaceId: invitation.sourceWorkspaceId,
									docId: invitation.docId,
									userIds: [user.id, invitation.inviterUserId],
								});
							} catch (publishErr) {
								console.warn('[note-share] decline publish failed:', publishErr.message);
							}
						}
						return;
					}

					// One made before sharing from encrypted workspaces was refused: accepting it would open
					// nothing. Left as it is, so it can still be declined.
					if (await isWorkspaceEncrypted(prisma, invitation.sourceWorkspaceId)) {
						jsonResponse(res, 409, encryptedWorkspaceResponse(new EncryptedWorkspaceError(String(invitation.sourceWorkspaceId), 'share its notes one at a time yet')));
						return;
					}

					const targetKind = normalizePlacementTarget(body && typeof body === 'object' ? body.target : null);
					const folderName = body && typeof body === 'object' && typeof body.folderName === 'string'
						? body.folderName.trim().slice(0, 120)
						: '';

					const accepted = await acceptInvitation({
						prisma,
						persistence,
						invitation,
						user,
						folderName,
						resolveTargetWorkspaceId: (tx) => resolveTargetWorkspaceId(tx, user.id, targetKind),
					});
					if (accepted.outcome === 'stale') {
						sendInvitationClosed(res);
						return;
					}

					jsonResponse(res, 200, {
						invitation: mapInvitation(accepted.invitation),
						placement: {
							id: accepted.placement.id,
							aliasId: `shared-placement:${accepted.placement.id}`,
							targetWorkspaceId: accepted.placement.targetWorkspaceId,
							folderName: accepted.placement.folderName,
							collectionId: normalizeOptionalId(accepted.placement.collectionId),
							labelIds: normalizeLabelIds(accepted.placement.labelIds),
						},
					});

					// The same accept sent twice (a reply lost on a bad connection): they've had their
					// answer again, and the inviter doesn't need a second card about it.
					if (accepted.outcome === 'repeat') return;

					// Accepting used to ARCHIVE the acceptor's card, which is why the inbox
					// card vanished the moment you hit Accept & View. Now it does the
					// opposite: the card was being withheld while the invitation sat
					// unanswered in the bell, and accepting is precisely when it becomes
					// theirs to keep. A mention card deep-links to its own chip in the note;
					// a direct-share card opens the note. Either way it stays until the user
					// clears it themselves — nothing in the inbox disappears on its own.
					try {
						await revealInvitationActivity(prisma, {
							userId: user.id,
							invitationId: invitation.id,
							docId: invitation.docId,
						});
					} catch (revealErr) {
						console.warn('[note-share] reveal invitation activity failed:', revealErr.message);
					}

					try {
						let acceptedNoteTitle = null;
						try {
							const acceptedDoc = await prisma.document.findUnique({ where: { docId: invitation.docId }, select: { state: true } });
							if (acceptedDoc?.state) acceptedNoteTitle = readDocumentTitle(acceptedDoc.state);
						} catch { /* non-fatal */ }
						await emitNoteShareAcceptedActivity(prisma, {
							actorId: user.id,
							inviterUserId: invitation.inviterUserId,
							sourceDocId: invitation.docId,
							sourceWorkspaceId: invitation.sourceWorkspaceId,
							sourceNoteId: invitation.sourceNoteId,
							noteTitle: acceptedNoteTitle,
						});
						// Push a real-time inbox refresh to BOTH sides: the inviter's badge for
						// the new "they accepted" card, and the acceptor's for the card that
						// was just revealed to them.
						if (typeof onWorkspaceMetadataChanged === 'function') {
							onWorkspaceMetadataChanged({
								reason: 'inbox_updated',
								workspaceId: null,
								userIds: [invitation.inviterUserId, user.id],
							}).catch(() => {});
						}
					} catch (emitErr) {
						console.warn('[activity] note_share_accepted emit failed:', emitErr.message);
					}

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'note-share-accepted',
								workspaceId: invitation.sourceWorkspaceId,
								docId: invitation.docId,
								userIds: [user.id, invitation.inviterUserId],
							});
						} catch (publishErr) {
							console.warn('[note-share] accept publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error(`[note-share] ${action} invitation error:`, err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		const collaboratorMatch = pathname.match(/^\/api\/note-shares\/collaborators\/([^/]+)$/);
		if (collaboratorMatch && method === 'PUT') {
			const collaboratorId = decodeURIComponent(collaboratorMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;
					const body = await readJsonBody(req);
					const collaborator = await prisma.noteCollaborator.findUnique({
						where: { id: collaboratorId },
						include: {
							user: { select: { id: true, name: true, email: true, profileImage: true } },
							invitation: true,
						},
					});
					if (!collaborator || collaborator.revokedAt) {
						jsonResponse(res, 404, { error: 'Collaborator not found' });
						return;
					}

					// Being in the workspace isn't enough: a view-only member could otherwise make
					// anybody an editor. Same rule as inviting somebody.
					const membership = await findLiveWorkspaceMembership(prisma, session.userId, collaborator.sourceWorkspaceId, { role: true });
					if (!membership || !canManageWorkspace(membership.role)) {
						jsonResponse(res, 403, CANNOT_MANAGE_SHARING);
						return;
					}

					const role = normalizeRole(body && typeof body === 'object' ? body.role : null);
					const updated = await changeCollaboratorRole({ prisma, persistence, collaborator, role });

					jsonResponse(res, 200, { collaborator: mapCollaborator(updated) });

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'note-share-role-updated',
								workspaceId: collaborator.sourceWorkspaceId,
								docId: collaborator.docId,
								// Include both sides so the changed collaborator and the actor's other
								// open sessions all refresh their note chips immediately.
								userIds: Array.from(new Set([collaborator.userId, session.userId].filter(Boolean))),
							});
						} catch (publishErr) {
							console.warn('[note-share] role publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[note-share] update collaborator role error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		if (collaboratorMatch && method === 'DELETE') {
			const collaboratorId = decodeURIComponent(collaboratorMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const collaborator = await prisma.noteCollaborator.findUnique({
						where: { id: collaboratorId },
						include: {
							invitation: true,
							placement: true,
							user: { select: { email: true } },
						},
					});
					if (!collaborator) {
						jsonResponse(res, 404, { error: 'Collaborator not found' });
						return;
					}

					// Taking somebody off is open to editors, where letting somebody on is for the owner
					// and admins. An editor can trash the note, which ends everybody's access to it
					// anyway, and the app does that by removing people here first (trashShareGate.ts).
					// Asking for more would only mean editors can't trash a note that's been shared.
					const membership = await findLiveWorkspaceMembership(prisma, session.userId, collaborator.sourceWorkspaceId, { role: true });
					const isSelf = collaborator.userId === session.userId;
					if (!isSelf && !(membership && canEditWorkspaceContent(membership.role))) {
						jsonResponse(res, 403, CANNOT_MANAGE_SHARING);
						return;
					}

					// Asked twice (the app repeats a request whose reply got lost). They're off already,
					// and moving the moment it happened would kill a link made to let them back on.
					if (collaborator.revokedAt) {
						jsonResponse(res, 200, { ok: true, collaboratorId: collaborator.id });
						return;
					}

					await revokeCollaborator({ prisma, persistence, collaborator, bySelf: isSelf });

					jsonResponse(res, 200, { ok: true, collaboratorId: collaborator.id });

					// Losing access to a note is an event worth a record on both sides. This
					// used to quietly ARCHIVE the inviter's old "they accepted" card and leave
					// nothing behind, which put a hole in the log at exactly the point someone
					// later asks about ("when did I lose access to this?"). Now the old card
					// stays put and a new one says what changed.
					//
					// Same endpoint serves two very different actions: the owner revoking
					// someone, or a collaborator leaving a note they were given. isSelf tells
					// them apart. Either way the person who did it gets their copy pre-read —
					// no unread badge to announce your own click — and the other person's is
					// unread, because for them this is news.
					//
					// Whether the card opens the note depends on WHICH side is reading it —
					// the one who lost access has nothing to open, the owner does — so the
					// deep link stays intact here and the client decides per viewer from the
					// kind plus who the actor was. A single server-side flag can't express
					// "openable for one target, inert for the other".
					try {
						const otherUserId = isSelf
							? (collaborator.invitation ? collaborator.invitation.inviterUserId : null)
							: collaborator.userId;
						if (otherUserId && otherUserId !== session.userId) {
							let accessNoteTitle = null;
							try {
								const accessDoc = await prisma.document.findUnique({ where: { docId: collaborator.docId }, select: { state: true } });
								if (accessDoc?.state) accessNoteTitle = readDocumentTitle(accessDoc.state);
							} catch { /* non-fatal */ }
							await emitShareAccessChangedActivity(prisma, {
								kind: isSelf ? 'note_share_left' : 'note_share_revoked',
								actorId: session.userId,
								otherUserId,
								sourceDocId: collaborator.docId,
								sourceWorkspaceId: collaborator.sourceWorkspaceId,
								sourceNoteId: collaborator.sourceNoteId,
								noteTitle: accessNoteTitle,
								openable: true,
							});
							if (typeof onWorkspaceMetadataChanged === 'function') {
								onWorkspaceMetadataChanged({
									reason: 'inbox_updated',
									workspaceId: null,
									userIds: [otherUserId, session.userId],
								}).catch(() => {});
							}
						}
					} catch (emitErr) {
						console.warn('[activity] share access-changed emit failed:', emitErr.message);
					}

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							const sourceWorkspaceMembers = await prisma.workspaceMember.findMany({
								where: {
									workspaceId: collaborator.sourceWorkspaceId,
									workspace: { is: { deletedAt: null } },
								},
								select: { userId: true },
							});
							await onWorkspaceMetadataChanged({
								reason: 'note-share-revoked',
								workspaceId: collaborator.sourceWorkspaceId,
								docId: collaborator.docId,
								// WHO did it. Without this the recipient's card could only say "Your
								// access was revoked" with no avatar and no name - the event is the
								// one signal that arrives with the actor already known (it is not
								// put through the 10s note-change debounce), so dropping it here
								// threw away the only chance to name anybody.
								//
								// When a collaborator removes THEMSELVES this is the leaver, which
								// is also correct: the client discards a removal attributed to the
								// signed-in user, so leaving a note does not leave you a tombstone.
								changedUserId: session.userId,
								// Include the removed collaborator, the acting session, the original
								// inviter when known, and the source-workspace members so open
								// collaborator lists converge immediately for everyone managing the note.
								userIds: Array.from(new Set([
									collaborator.userId,
									session.userId,
									collaborator.invitation ? collaborator.invitation.inviterUserId : null,
									...sourceWorkspaceMembers.map((member) => member.userId),
								].filter(Boolean))),
							});
						} catch (publishErr) {
							console.warn('[note-share] revoke publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[note-share] revoke collaborator error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	};
}

module.exports = {
	announceNoteAccessChanged,
	createNoteShareRouter,
	resolveDocAccess,
	resolveDocRoomId,
	splitDocRoomId,
};