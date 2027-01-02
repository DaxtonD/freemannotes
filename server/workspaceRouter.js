'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// workspaceRouter.js — Workspace discovery and activation.
//
// Endpoints:
//   - GET  /api/workspaces
//       Lists workspaces the authenticated user belongs to and returns the
//       currently active workspaceId from the session (if any).
//   - POST /api/workspaces
//       Creates a new workspace owned by the authenticated user.
//   - PATCH /api/workspaces/:id
//       Renames a workspace (OWNER/ADMIN only).
//   - POST /api/workspaces/:id/activate
//       Switches the active workspace by issuing a fresh session cookie with
//       the selected workspaceId embedded.
//
// Security model:
//   - All endpoints require authentication (cookie session).
//   - Mutations use `enforceSameOrigin` to reduce CSRF risk.
//   - Activation verifies membership in the target workspace.
//
// Notes:
//   - Workspace activation is implemented by re-signing the session JWT.
//     The user's global role is preserved.
// ─────────────────────────────────────────────────────────────────────────────

const crypto = require('crypto');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const {
	appendSetCookie,
	makeSessionCookie,
	signSession,
	isSecureRequest,
	enforceSameOrigin,
} = require('./auth');
const {
	findLastActiveWorkspaceId,
	findLiveWorkspaceMembership,
	invalidateMembershipCache,
	resolveLiveWorkspaceId,
} = require('./workspaceAccess');
const { normalizeWorkspaceRole, canManageWorkspace } = require('./workspaceRoles');
const { accessChanged } = require('./liveConnections');
const { E2eeRequestError, parseCreatePayload, writeWorkspaceKeys } = require('./e2eeKeys');
const { isSetupGrantValid } = require('./e2eeSetupGrant');
const { NOT_CHECKED_IN, isWaitingInEncrypted } = require('./e2eePeople');
const { forgetEmptyArchive } = require('./e2eeStartOver');
const { isEncryptedCreationEnabled } = require('./encryptionSwitch');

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

/**
 * Personal, recognised the only way the server can: it's made as "Personal (<owner's id>)", with no
 * systemKind (authRouter.js, adminRouter.js). Renaming it would make it look like any other
 * workspace, Delete included, so neither is allowed, whatever sends the request.
 */
function isPersonalWorkspaceRow(workspace) {
	if (!workspace || workspace.systemKind || !workspace.ownerUserId) return false;
	return String(workspace.name || '').trim().toLowerCase() === `personal (${String(workspace.ownerUserId).toLowerCase()})`;
}

function createWorkspaceRouter({ prisma, onWorkspaceMetadataChanged = null }) {
	const LEGACY_DEVICE_ID = 'legacy';
	const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
	const RESERVED_WORKSPACE_NAME_RE = /^(personal|shared with me)$/i;
	const LEGACY_RESERVED_WORKSPACE_NAME_RE = /^(personal|shared with me) \([0-9a-f-]{36}\)$/i;

	function isReservedWorkspaceName(name) {
		// Server-side enforcement mirrors the modal guard so direct API calls cannot
		// recreate the built-in Personal / Shared With Me workspaces.
		const normalized = String(name || '').trim();
		if (!normalized) return false;
		return RESERVED_WORKSPACE_NAME_RE.test(normalized) || LEGACY_RESERVED_WORKSPACE_NAME_RE.test(normalized);
	}

	// Names are unique per owner, not across the server: two people can each have a "Groceries".
	// Somebody can still end up with two of the same name in their own list (their "Family" and
	// someone else's shared with them); the app tells those apart by owner (labelWorkspaceChoices in
	// src/core/workspaceDisplay.ts).
	async function findCaseInsensitiveWorkspaceNameConflict(name, options) {
		const normalized = String(name || '').trim();
		if (!normalized) return null;
		if (isReservedWorkspaceName(normalized)) {
			return { id: '__reserved__' };
		}
		const where = {
			deletedAt: null,
			ownerUserId: options.ownerUserId,
			name: {
				equals: normalized,
				mode: 'insensitive',
			},
		};
		if (options.excludeWorkspaceId) {
			where.id = { not: options.excludeWorkspaceId };
		}
		return prisma.workspace.findFirst({
			where,
			select: { id: true },
		});
	}

	function normalizeDeviceId(raw) {
		if (typeof raw !== 'string') return LEGACY_DEVICE_ID;
		const id = raw.trim();
		if (!id) return LEGACY_DEVICE_ID;
		if (id.length > 120) return LEGACY_DEVICE_ID;
		return id;
	}

	function requireAuth(req, res) {
		if (!req.auth || !req.auth.userId) {
			jsonResponse(res, 401, { error: 'Not authenticated' });
			return null;
		}
		return req.auth;
	}

	function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = req.method || 'GET';

		if (!enforceSameOrigin(req, res)) return true;

		// GET /api/workspaces
		if (pathname === '/api/workspaces' && method === 'GET') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const deviceId = normalizeDeviceId(url.searchParams.get('deviceId'));
					let preferredWorkspaceId = session.workspaceId || null;
					// Hoisted so the repair upsert below can skip writing an unchanged value.
					let devicePref = null;
					try {
						const pref = await prisma.userDevicePreference.findUnique({
							where: { userId_deviceId: { userId: session.userId, deviceId } },
							select: { activeWorkspaceId: true },
						});
						devicePref = pref;
						if (pref && pref.activeWorkspaceId) {
							preferredWorkspaceId = String(pref.activeWorkspaceId);
						} else {
							// Nothing stored for this device — often "same device, cleared site data"
							// handing us an unrecognised device id. Their last active workspace on any
							// device beats the session cookie's first-sorted default. See
							// findLastActiveWorkspaceId.
							const lastActiveWorkspaceId = await findLastActiveWorkspaceId(prisma, session.userId);
							if (lastActiveWorkspaceId) preferredWorkspaceId = lastActiveWorkspaceId;
						}
					} catch {
						// Ignore preference lookup failure; fallback to session cookie.
					}
					const activeWorkspaceId = await resolveLiveWorkspaceId(prisma, session.userId, preferredWorkspaceId);
					// Only write when it actually CHANGED — the same guard as authRouter's
					// /api/auth/me, and the same rule preferencesRouter already applies when it saves
					// this field.
					//
					// This endpoint is hit on every app load and sidebar refresh. Rewriting the row
					// each time bumped `updatedAt`, which is the column findLastActiveWorkspaceId()
					// sorts by to decide which workspace a user last CHOSE when their device has no
					// row of its own — the normal case after clearing site data, because the device id
					// is a fingerprint and any of its inputs shifting looks like a new device. With
					// every read bumping it, that ordering tracked "most recent app load on any
					// device" instead, which is how clearing the cache dropped people into a
					// workspace they had not opened in weeks.
					const deviceWorkspaceUnchanged = Boolean(
						devicePref
						&& devicePref.activeWorkspaceId
						&& String(devicePref.activeWorkspaceId) === String(activeWorkspaceId)
					);
					try {
						if (!deviceWorkspaceUnchanged) {
							await prisma.userDevicePreference.upsert({
								where: { userId_deviceId: { userId: session.userId, deviceId } },
								update: { activeWorkspaceId },
								create: {
									userId: session.userId,
									deviceId,
									activeWorkspaceId,
									noteCardFontScale: 0.85,
									noteEditorFontScale: 0.85,
									noteCardMaxHeightPx: 400,
									editorToolbarMode: 'condensed',
									checklistShowCompleted: false,
									quickDeleteChecklist: false,
									showMarkdownToggle: false,
									noteCardCompletedExpandedByNoteId: {},
								},
							});
						}
					} catch {
						// Ignore device preference repair failure.
					}

					if (String(session.workspaceId || '') !== String(activeWorkspaceId || '')) {
						const secure = isSecureRequest(req);
						const newJwt = signSession({
							userId: session.userId,
							role: session.role,
							workspaceId: activeWorkspaceId || undefined,
							kd: session.knownDeviceId,
						});
						appendSetCookie(res, makeSessionCookie(newJwt, { secure }));
					}

					const memberships = await prisma.workspaceMember.findMany({
						where: { userId: session.userId, workspace: { is: { deletedAt: null } } },
						select: { role: true, workspace: { select: { id: true, name: true, ownerUserId: true, systemKind: true, encrypted: true, createdAt: true, updatedAt: true } } },
						orderBy: { workspaceId: 'asc' },
					});

					// Fetch owner profiles for workspaces the current user does not own
					// so the client can show the owner's name/avatar on duplicate-named tabs.
					const foreignOwnerIds = [
						...new Set(
							memberships
								.map((m) => m.workspace.ownerUserId)
								.filter((ownerId) => ownerId && ownerId !== session.userId)
						),
					];
					// Encrypted workspaces this person is in but not checked in to yet (plan decision 66): the app
					// shows the waiting panel in the grid's place, and keeps knowing it offline with the rest of the list.
					const encryptedIds = memberships.filter((m) => m.workspace.encrypted === true).map((m) => m.workspace.id);
					const heldKeys = encryptedIds.length > 0
						? new Set((await prisma.e2eeWorkspaceKey.findMany({ where: { userId: session.userId, workspaceId: { in: encryptedIds } }, select: { workspaceId: true } })).map((row) => row.workspaceId))
						: new Set();
					const ownerProfileMap = new Map();
					if (foreignOwnerIds.length > 0) {
						const owners = await prisma.user.findMany({
							where: { id: { in: foreignOwnerIds } },
							select: { id: true, name: true, email: true, profileImage: true },
						});
						for (const owner of owners) {
							ownerProfileMap.set(owner.id, { name: owner.name, email: owner.email, profileImage: owner.profileImage });
						}
					}

					jsonResponse(res, 200, {
						activeWorkspaceId,
						workspaces: memberships.map((m) => {
							const ownerProfile = m.workspace.ownerUserId && m.workspace.ownerUserId !== session.userId
								? ownerProfileMap.get(m.workspace.ownerUserId) || null
								: null;
							return {
								id: m.workspace.id,
								name: m.workspace.name,
								role: normalizeWorkspaceRole(m.role, 'VIEWER'),
								ownerUserId: m.workspace.ownerUserId,
								ownerName: ownerProfile ? ownerProfile.name : null,
								ownerEmail: ownerProfile ? ownerProfile.email : null,
								ownerProfileImage: ownerProfile ? ownerProfile.profileImage : null,
								systemKind: m.workspace.systemKind,
								encrypted: m.workspace.encrypted === true,
								waitingForCheck: m.workspace.encrypted === true && !heldKeys.has(m.workspace.id),
								createdAt: m.workspace.createdAt.toISOString(),
								updatedAt: m.workspace.updatedAt.toISOString(),
							};
						}),
					});
				} catch (err) {
					console.error('[workspace] list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// POST /api/workspaces
		if (pathname === '/api/workspaces' && method === 'POST') {
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const name = String(body.name || '').trim();
					const requestedId = typeof body.id === 'string' ? body.id.trim() : '';
					const wsName = name.length > 0 ? name : `Workspace ${crypto.randomBytes(6).toString('hex')}`;
					if (requestedId && !UUID_RE.test(requestedId)) {
						jsonResponse(res, 400, { error: 'Invalid workspace id' });
						return;
					}
					// Same limit as renaming.
					if (wsName.length > 120) {
						jsonResponse(res, 400, { error: 'Invalid workspace name' });
						return;
					}
					// Encrypted is decided now and never changes (a trigger refuses). Its keys come in the same
					// request and go in the same transaction (server/e2eeKeys.js, plan decision 32).
					const encrypted = body.encrypted === true;
					let e2eePayload = null;
					if (encrypted) {
						try {
							e2eePayload = parseCreatePayload(body.e2ee);
						} catch (err) {
							if (!(err instanceof E2eeRequestError)) throw err;
							jsonResponse(res, err.status, { error: err.message, code: err.code });
							return;
						}
					}
					// The requested id is left out: replaying an offline create whose answer got lost finds its own
					// workspace by name, and that's not a clash (the transaction checks the id is yours).
					const conflictingWorkspace = await findCaseInsensitiveWorkspaceNameConflict(wsName, {
						excludeWorkspaceId: requestedId || undefined,
						ownerUserId: session.userId,
					});
					if (conflictingWorkspace) {
						jsonResponse(res, 409, { error: 'Workspace name already exists' });
						return;
					}

					const workspaceSelect = { id: true, name: true, ownerUserId: true, systemKind: true, encrypted: true, createdAt: true, updatedAt: true };
					const created = await prisma.$transaction(async (tx) => {
						if (requestedId) {
							const existing = await tx.workspace.findUnique({
								where: { id: requestedId },
								select: { ...workspaceSelect, deletedAt: true, e2eeLockedArchiveId: true },
							});
							if (existing && !existing.deletedAt && existing.ownerUserId === session.userId) {
								// A replay has to ask for the same thing it asked for the first time.
								if (existing.encrypted !== encrypted) {
									throw new E2eeRequestError('a workspace with this id already exists', 409, 'WORKSPACE_EXISTS');
								}
								// Locked by Start over: its keys wait for the old phrase, and no new ones go in beside them.
								if (existing.e2eeLockedArchiveId) {
									throw new E2eeRequestError('this workspace is locked until your old recovery phrase opens it', 409, 'E2EE_WORKSPACE_LOCKED');
								}
								await tx.workspaceMember.upsert({
									where: { userId_workspaceId: { userId: session.userId, workspaceId: existing.id } },
									update: { role: 'OWNER' },
									create: { userId: session.userId, workspaceId: existing.id, role: 'OWNER' },
								});
								if (encrypted) await writeWorkspaceKeys(tx, { userId: session.userId, workspaceId: existing.id, payload: e2eePayload, knownDeviceId: session.knownDeviceId, mayCreateIdentity: () => isSetupGrantValid(tx, { userId: session.userId, grant: e2eePayload.setup?.grant }) });
								const { deletedAt: _deletedAt, e2eeLockedArchiveId: _locked, ...workspace } = existing;
								return { workspace, createdNew: false };
							}
						}

						// Encryption isn't finished, so a server only makes NEW encrypted workspaces when it's
						// switched on (server/encryptionSwitch.js). Here, after the replay above: a create that
						// already went through still finds its workspace with the switch off.
						if (encrypted && !isEncryptedCreationEnabled()) {
							throw new E2eeRequestError('encrypted workspaces are switched off on this server', 409, 'ENCRYPTION_OFF');
						}
						const workspace = await tx.workspace.create({
							data: { id: requestedId || undefined, name: wsName, ownerUserId: session.userId, encrypted },
							select: workspaceSelect,
						});
						await tx.workspaceMember.create({
							data: { userId: session.userId, workspaceId: workspace.id, role: 'OWNER' },
						});
						if (encrypted) await writeWorkspaceKeys(tx, { userId: session.userId, workspaceId: workspace.id, payload: e2eePayload, knownDeviceId: session.knownDeviceId, mayCreateIdentity: () => isSetupGrantValid(tx, { userId: session.userId, grant: e2eePayload.setup?.grant }) });
						return { workspace, createdNew: true };
					});
					// One made offline has its id already, so the app may have asked for it before now.
					invalidateMembershipCache(session.userId, created.workspace.id);

					jsonResponse(res, 201, {
						workspace: {
							...created.workspace,
							encrypted: created.workspace.encrypted === true,
							createdAt: created.workspace.createdAt.toISOString(),
							updatedAt: created.workspace.updatedAt.toISOString(),
						},
					});

					if (created.createdNew && typeof onWorkspaceMetadataChanged === 'function') {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'workspace-created',
								workspaceId: created.workspace.id,
								userIds: [session.userId],
							});
						} catch (publishErr) {
							console.warn('[workspace] create: metadata event publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					// Nothing was made: the keys and the workspace share one transaction.
					if (err instanceof E2eeRequestError) {
						jsonResponse(res, err.status, { error: err.message, code: err.code });
						return;
					}
					if (String(err.code || '') === 'P2002') {
						jsonResponse(res, 409, { error: 'Workspace name already exists' });
						return;
					}
					console.error('[workspace] create error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// PATCH /api/workspaces/:id
		const renameMatch = pathname.match(/^\/api\/workspaces\/([^/]+)$/);
		if (renameMatch && method === 'PATCH') {
			const workspaceId = decodeURIComponent(renameMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const member = await findLiveWorkspaceMembership(prisma, session.userId, workspaceId, { role: true });
					if (!member || !canManageWorkspace(member.role)) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					// An admin of an encrypted workspace who hasn't been checked in yet has no say in it (plan
					// decision 66; inviteRouter.js says why).
					if (await isWaitingInEncrypted(prisma, { userId: session.userId, workspaceId })) {
						jsonResponse(res, 403, NOT_CHECKED_IN);
						return;
					}

					const workspace = await prisma.workspace.findUnique({
						where: { id: workspaceId },
						select: { systemKind: true, name: true, ownerUserId: true },
					});
					if (!workspace) {
						jsonResponse(res, 404, { error: 'Workspace not found' });
						return;
					}
					if (workspace.systemKind || isPersonalWorkspaceRow(workspace)) {
						jsonResponse(res, 400, { error: 'Personal and Shared With Me cannot be renamed' });
						return;
					}

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}
					const name = String(body.name || '').trim();
					if (!name || name.length < 1 || name.length > 120) {
						jsonResponse(res, 400, { error: 'Invalid workspace name' });
						return;
					}
					// Against the owner's other workspaces, whoever is renaming it (an admin can).
					const conflictingWorkspace = await findCaseInsensitiveWorkspaceNameConflict(name, {
						excludeWorkspaceId: workspaceId,
						ownerUserId: workspace.ownerUserId,
					});
					if (conflictingWorkspace) {
						jsonResponse(res, 409, { error: 'Workspace name already exists' });
						return;
					}

					const updated = await prisma.workspace.update({
						where: { id: workspaceId },
						data: { name },
						select: { id: true, name: true, ownerUserId: true, systemKind: true, createdAt: true, updatedAt: true },
					});
					const memberRows = await prisma.workspaceMember.findMany({
						where: { workspaceId },
						select: { userId: true },
					});

					jsonResponse(res, 200, {
						workspace: {
							...updated,
							createdAt: updated.createdAt.toISOString(),
							updatedAt: updated.updatedAt.toISOString(),
						},
					});

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							await onWorkspaceMetadataChanged({
								reason: 'workspace-renamed',
								workspaceId,
								userIds: [...new Set(memberRows.map((row) => String(row.userId || '')).filter(Boolean))],
							});
						} catch (publishErr) {
							console.warn('[workspace] rename: metadata event publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					if (String(err.code || '') === 'P2002') {
						jsonResponse(res, 409, { error: 'Workspace name already exists' });
						return;
					}
					console.error('[workspace] rename error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// DELETE /api/workspaces/:id
		const deleteMatch = pathname.match(/^\/api\/workspaces\/([^/]+)$/);
		if (deleteMatch && method === 'DELETE') {
			const workspaceId = decodeURIComponent(deleteMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					const body = await readJsonBody(req);
					const deviceId = normalizeDeviceId(body && typeof body === 'object' ? body.deviceId : null);

					const member = await findLiveWorkspaceMembership(prisma, session.userId, workspaceId, { role: true });
					if (!member || member.role !== 'OWNER') {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const workspace = await prisma.workspace.findUnique({
						where: { id: workspaceId },
						select: { systemKind: true, name: true, ownerUserId: true },
					});
					if (workspace && (workspace.systemKind || isPersonalWorkspaceRow(workspace))) {
						jsonResponse(res, 400, { error: 'Personal and Shared With Me cannot be deleted' });
						return;
					}

					// Workspace deletion transaction:
					// 1. Tombstone the workspace so it disappears from "live" lookups.
					// 2. Clear any device preferences still pointing at it.
					// 3. Resolve the caller's next active workspace and persist it atomically.
					// Keeping these steps together avoids cookies/device prefs briefly pointing
					// at a workspace that the live-query helpers now reject.
					const result = await prisma.$transaction(async (tx) => {
						const workspace = await tx.workspace.findFirst({
							where: { id: workspaceId, deletedAt: null },
							select: { id: true, ownerUserId: true, systemKind: true, name: true, e2eeLockedArchiveId: true },
						});
						if (!workspace) {
							return { missing: true, forbidden: false };
						}
						if (workspace.systemKind || isPersonalWorkspaceRow(workspace)) {
							return { missing: false, forbidden: false, systemWorkspace: true };
						}
						if (workspace.ownerUserId !== session.userId) {
							return { missing: false, forbidden: true };
						}

						const deletedAt = new Date();
						const memberRows = await tx.workspaceMember.findMany({
							where: { workspaceId },
							select: { userId: true },
						});

						await tx.workspace.update({
							where: { id: workspaceId },
							data: {
								deletedAt,
								name: `__deleted__:${workspaceId}:${deletedAt.getTime()}`,
							},
						});

						await tx.userDevicePreference.updateMany({
							where: { activeWorkspaceId: workspaceId },
							data: { activeWorkspaceId: null },
						});

						// The last workspace a Start over locked: its old keys open nothing now (e2eeStartOver.js).
						if (workspace.e2eeLockedArchiveId) await forgetEmptyArchive(tx, workspace.e2eeLockedArchiveId);

						const nextActiveWorkspaceId = await resolveLiveWorkspaceId(
							tx,
							session.userId,
							session.workspaceId && session.workspaceId !== workspaceId ? session.workspaceId : null,
						);

						await tx.userDevicePreference.upsert({
							where: { userId_deviceId: { userId: session.userId, deviceId } },
							update: { activeWorkspaceId: nextActiveWorkspaceId },
							create: {
								userId: session.userId,
								deviceId,
								activeWorkspaceId: nextActiveWorkspaceId,
								checklistShowCompleted: false,
								quickDeleteChecklist: false,
								showMarkdownToggle: false,
								noteCardCompletedExpandedByNoteId: {},
							},
						});

						return {
							missing: false,
							forbidden: false,
							nextActiveWorkspaceId,
							userIds: [...new Set(memberRows.map((row) => String(row.userId || '')).filter(Boolean))],
						};
					});

					if (result.missing) {
						jsonResponse(res, 404, { error: 'Workspace not found' });
						return;
					}
					if (result.forbidden) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}
					if (result.systemWorkspace) {
						jsonResponse(res, 400, { error: 'Personal and Shared With Me cannot be deleted' });
						return;
					}

					const secure = isSecureRequest(req);
					const newJwt = signSession({
						userId: session.userId,
						role: session.role,
						workspaceId: result.nextActiveWorkspaceId || undefined,
						kd: session.knownDeviceId,
					});
					appendSetCookie(res, makeSessionCookie(newJwt, { secure }));

					jsonResponse(res, 200, {
						ok: true,
						deletedWorkspaceId: workspaceId,
						activeWorkspaceId: result.nextActiveWorkspaceId || null,
					});
					// Everybody's open notes in it reconnect and find it gone.
					for (const memberId of result.userIds || []) accessChanged(memberId, workspaceId);

					if (typeof onWorkspaceMetadataChanged === 'function') {
						try {
							// Publish after the response path is committed so other tabs/devices can
							// refresh their cached workspace lists and notice remote deletion.
							await onWorkspaceMetadataChanged({
								reason: 'workspace-deleted',
								workspaceId,
								userIds: result.userIds,
							});
						} catch (publishErr) {
							console.warn('[workspace] delete: metadata event publish failed:', publishErr.message);
						}
					}
				} catch (err) {
					console.error('[workspace] delete error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// POST /api/workspaces/:id/activate
		const activateMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/activate$/);
		if (activateMatch && method === 'POST') {
			const workspaceId = decodeURIComponent(activateMatch[1]);
			(async () => {
				try {
					const session = requireAuth(req, res);
					if (!session) return;

					// The path segment went straight into a @db.Uuid field, so anything that wasn't a
					// UUID surfaced as a Prisma "Inconsistent column data: Error creating UUID" throw
					// and a 500 — which reads like a database fault when it is simply a bad request.
					// Reject it here instead, and say what was asked for so the offending caller can
					// actually be found rather than inferred from the character offset in a UUID
					// parser error.
					if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(workspaceId)) {
						console.warn(`[workspace] activate: ignoring non-UUID workspace id ${JSON.stringify(workspaceId)} (ua=${JSON.stringify(req.headers['user-agent'] || '')})`);
						jsonResponse(res, 400, { error: 'Invalid workspace id' });
						return;
					}

					const member = await findLiveWorkspaceMembership(prisma, session.userId, workspaceId, { role: true });
					if (!member) {
						jsonResponse(res, 403, { error: 'Forbidden' });
						return;
					}

					const body = await readJsonBody(req);
					const deviceId = normalizeDeviceId(body && typeof body === 'object' ? body.deviceId : null);
					try {
						await prisma.userDevicePreference.upsert({
							where: { userId_deviceId: { userId: session.userId, deviceId } },
							update: { activeWorkspaceId: workspaceId, activeSharedFolder: null },
							create: {
								userId: session.userId,
								deviceId,
								activeWorkspaceId: workspaceId,
								activeSharedFolder: null,
								checklistShowCompleted: false,
								quickDeleteChecklist: false,
								showMarkdownToggle: false,
								noteCardCompletedExpandedByNoteId: {},
							},
						});
					} catch (err) {
						console.warn('[workspace] activate: could not persist device pref:', err.message);
					}

					const secure = isSecureRequest(req);
					const newJwt = signSession({ userId: session.userId, role: session.role, workspaceId, kd: session.knownDeviceId });
					appendSetCookie(res, makeSessionCookie(newJwt, { secure }));

					jsonResponse(res, 200, { activeWorkspaceId: workspaceId });
				} catch (err) {
					console.error('[workspace] activate error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	}

	return handleRequest;
}

module.exports = { createWorkspaceRouter, isPersonalWorkspaceRow };
