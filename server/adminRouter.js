'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// adminRouter.js — Admin-only endpoints (user management + basic stats).
//
// This router powers the "User Management" UI in the client. It is guarded by
// the authenticated user's *database role* (global role), not the role value
// stored in the session cookie.
//
// Endpoints:
//   - GET    /api/admin/stats
//   - GET    /api/admin/users?search=
//   - PATCH  /api/admin/users/:id/role
//   - POST   /api/admin/users/:id/reset-password
//   - DELETE /api/admin/users/:id
//   - POST   /api/admin/users
//   - POST   /api/admin/user-invites
//
// Key invariants:
//   - "Server admin" safety: the earliest-created user is treated as the
//     server admin and cannot be deleted or demoted via this API. (Resetting
//     their password is still allowed.) This prevents bricking an instance.
//
// Security notes:
//   - Cookie-based auth + `enforceSameOrigin` CSRF mitigation for mutations.
//   - User IDs are validated as UUIDs.
//   - Password changes are validated server-side before the bcrypt hash is updated.
//
// Usage accounting:
//   - Workspace usage is computed from stored Yjs document rows.
//   - The raw query casts workspaceId to uuid to satisfy Postgres typing.
// ─────────────────────────────────────────────────────────────────────────────

const bcrypt = require('bcryptjs');
const { readJsonBody: readCappedJsonBody, JSON_BODY_MAX_BYTES } = require('./jsonBody');
const crypto = require('crypto');
const Y = require('yjs');
const { baseUrlFromRequest, enforceSameOrigin } = require('./auth');
const { isValidEmail } = require('./emailAddress');
const { loginGuard } = require('./loginGuard');
const { sendRegistrationInviteEmail } = require('./mailer');
const { decodeDocumentState } = require('./noteSnapshot');
const { validatePassword } = require('./passwordPolicy');
const { endSessionsData, forgetSessionState, sessionsEnded } = require('./sessionState');

const BCRYPT_ROUNDS = Number(process.env.AUTH_BCRYPT_ROUNDS || 12);
const USER_REGISTRATION_INVITE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SHARED_WITH_ME_KIND = 'SHARED_WITH_ME';

function jsonResponse(res, status, body) {
	if (res.writableEnded) return;
	const json = JSON.stringify(body);
	if (!res.headersSent) {
		res.writeHead(status, {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		});
	}
	try {
		res.end(json);
	} catch {
		// ignore
	}
}

// Capped (server/jsonBody.js): a body over the limit reads as nothing, like one that isn't JSON.
function readJsonBody(req) {
	return readCappedJsonBody(req, { maxBytes: JSON_BODY_MAX_BYTES });
}

function normalizeEmail(input) {
	return String(input || '').trim().toLowerCase();
}

function isUuid(input) {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(input || '').trim());
}

function sha256(value) {
	return crypto.createHash('sha256').update(String(value)).digest('hex');
}


function isRegistryDocId(workspaceId, docId) {
	const normalized = String(docId || '').trim();
	if (!normalized) return false;
	return (
		normalized === '__notes_registry__' ||
		normalized === `${workspaceId}:__notes_registry__` ||
		normalized === '__collections_registry__' ||
		normalized === `${workspaceId}:__collections_registry__` ||
		normalized === '__labels_registry__' ||
		normalized === `${workspaceId}:__labels_registry__`
	);
}

function readRegistryNoteIds(state) {
	if (!state) return [];
	const tempDoc = new Y.Doc();
	try {
		Y.applyUpdate(tempDoc, new Uint8Array(state));
		const noteOrder = tempDoc.getArray('noteOrder').toArray();
		const notesList = tempDoc.getArray('notesList').toArray();
		const ids = [
			...noteOrder.map((value) => String(value || '').trim()),
			...notesList.map((item) => String(item && typeof item.get === 'function' ? item.get('id') : '').trim()),
		].filter(Boolean);
		return Array.from(new Set(ids));
	} finally {
		tempDoc.destroy();
	}
}

async function usageForWorkspace(prisma, workspaceId) {
	const docs = await prisma.document.findMany({
		where: { workspaceId },
		select: { docId: true, state: true },
	});
	let bytes = 0;
	let registryState = null;
	const docStateById = new Map();
	for (const row of docs) {
		const docId = String(row.docId || '').trim();
		if (!docId) continue;
		if (docId === '__notes_registry__' || docId === `${workspaceId}:__notes_registry__`) {
			registryState = row.state;
		}
		if (isRegistryDocId(workspaceId, docId)) {
			continue;
		}
		const state = row.state || null;
		if (state) {
			bytes += Number(state.length || state.byteLength || 0);
			docStateById.set(docId, state);
		}
	}

	let noteCount = 0;
	for (const noteId of readRegistryNoteIds(registryState)) {
		const state = docStateById.get(`${workspaceId}:${noteId}`) || docStateById.get(noteId) || null;
		if (!state) continue;
		const snapshot = decodeDocumentState(state);
		if (!snapshot.trashed && !snapshot.archived) {
			noteCount += 1;
		}
	}

	return { noteCount, bytes };
}

async function usageForWorkspaces(prisma, workspaceIds) {
	// Admin usage is shown per user, but a user may own more than one live
	// workspace. Sum the per-workspace document usage so the modal reports the
	// total footprint across all owned workspaces.
	const ids = Array.isArray(workspaceIds)
		? workspaceIds.map((id) => String(id || '').trim()).filter(Boolean)
		: [];
	if (ids.length === 0) {
		return { noteCount: 0, bytes: 0 };
	}
	const rows = await Promise.all(ids.map((workspaceId) => usageForWorkspace(prisma, workspaceId)));
	let noteCount = 0;
	let bytes = 0;
	for (const result of rows) {
		noteCount += Number(result?.noteCount || 0);
		bytes += Number(result?.bytes || 0);
	}
	return { noteCount, bytes };
}

function createAdminRouter({ prisma }) {
	async function getServerAdminUserId() {
		const first = await prisma.user.findFirst({
			orderBy: { createdAt: 'asc' },
			select: { id: true },
		});
		return first?.id || null;
	}

	async function requireAdmin(req, res) {
		if (!req.auth || !req.auth.userId) {
			jsonResponse(res, 401, { error: 'Not authenticated' });
			return null;
		}
		try {
			const u = await prisma.user.findUnique({
				where: { id: req.auth.userId },
				select: { role: true, disabled: true },
			});
			if (!u || u.disabled) {
				jsonResponse(res, 401, { error: 'Not authenticated' });
				return null;
			}
			if (String(u.role || '').toUpperCase() !== 'ADMIN') {
				jsonResponse(res, 403, { error: 'Forbidden' });
				return null;
			}
			return req.auth.userId;
		} catch (err) {
			console.error('[admin] requireAdmin error:', err.message);
			jsonResponse(res, 500, { error: 'Internal server error' });
			return null;
		}
	}

	function handleRequest(req, res) {
		const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		const pathname = url.pathname;
		const method = String(req.method || 'GET').toUpperCase();

		// CSRF mitigation for cookie-authenticated endpoints.
		if (!enforceSameOrigin(req, res)) return true;

		// GET /api/admin/stats
		if (pathname === '/api/admin/stats' && method === 'GET') {
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;

					const [users, workspaces, docs] = await Promise.all([
						prisma.user.count(),
						prisma.workspace.count(),
						prisma.document.count(),
					]);

					jsonResponse(res, 200, { users, workspaces, documents: docs });
				} catch (err) {
					console.error('[admin] stats error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// GET /api/admin/users
		if (pathname === '/api/admin/users' && method === 'GET') {
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;

					const q = String(url.searchParams.get('search') || '').trim();
					const where = q
						? {
							OR: [
								{ email: { contains: q, mode: 'insensitive' } },
								{ name: { contains: q, mode: 'insensitive' } },
							],
						}
						: {};

					const rows = await prisma.user.findMany({
						where,
						select: {
							id: true,
							email: true,
							name: true,
							role: true,
							disabled: true,
							profileImage: true,
							createdAt: true,
							lastLogin: true,
						},
						orderBy: { createdAt: 'asc' },
						take: 200,
					});

					const users = await Promise.all(
					rows.map(async (u) => {
						// Count notes and storage from all workspaces the user owns, excluding
						// the built-in Shared With Me system workspace. This includes both the
						// built-in Personal workspace (`systemKind: PERSONAL`) and any custom
						// owner-created workspaces (`systemKind: null`). Note counts come from
						// registry note IDs so untouched notes are still counted, while trashed
						// and archived notes are excluded to match the main grid.
						const ownedWorkspaces = await prisma.workspace.findMany({
							where: {
								ownerUserId: u.id,
								deletedAt: null,
								OR: [
									{ systemKind: 'PERSONAL' },
									{ systemKind: null },
								],
							},
							select: { id: true },
						});
						const workspaceIds = ownedWorkspaces.map((ws) => ws.id);

						let notes = 0;
						let dbBytes = 0;
						let imageBytes = 0;
						let documentBytes = 0;
						let images = 0;
						if (workspaceIds.length > 0) {
							const [workspaceUsage, noteImageAgg, noteDocumentAgg] = await Promise.all([
								usageForWorkspaces(prisma, workspaceIds),
								prisma.noteImage.aggregate({
									where: { sourceWorkspaceId: { in: workspaceIds }, deletedAt: null },
									_count: { _all: true },
									_sum: { byteSize: true },
								}),
								// Bytes live on versions now; every kept version is real disk use.
								prisma.noteDocumentVersion.aggregate({
									where: { deletedAt: null, noteDocument: { sourceWorkspaceId: { in: workspaceIds }, deletedAt: null } },
									_sum: { byteSize: true },
								}),
							]);
							notes = Number(workspaceUsage.noteCount || 0);
							dbBytes = Number(workspaceUsage.bytes || 0);
							imageBytes = Number(noteImageAgg?._sum?.byteSize || 0);
							documentBytes = Number(noteDocumentAgg?._sum?.byteSize || 0);
							images = Number(noteImageAgg?._count?._all || 0);
						}

						// Show usage for what exists in the user's workspace, not only the
						// subset they personally uploaded.
						const filesBytes = documentBytes;
						const totalBytes = dbBytes + documentBytes + imageBytes;

							return {
								id: u.id,
								email: u.email,
								name: u.name,
								role: String(u.role || 'USER').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'USER',
								profileImage: u.profileImage || null,
								disabled: Boolean(u.disabled),
								createdAt: u.createdAt.toISOString(),
								lastLogin: u.lastLogin ? u.lastLogin.toISOString() : null,
								usage: {
									notes,
									images,
									imageBytes,
									totalBytes,
									filesBytes,
									dbBytes,
								},
							};
						})
					);

					jsonResponse(res, 200, { users });
				} catch (err) {
					console.error('[admin] users list error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// PATCH /api/admin/users/:id/role
		const roleMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
		if (roleMatch && method === 'PATCH') {
			const userId = decodeURIComponent(roleMatch[1]);
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;
					if (!isUuid(userId)) {
						jsonResponse(res, 400, { error: 'Invalid user id' });
						return;
					}

					const serverAdminUserId = await getServerAdminUserId();
					if (serverAdminUserId && userId === serverAdminUserId) {
						jsonResponse(res, 400, { error: 'Cannot change server admin role' });
						return;
					}

					const body = await readJsonBody(req);
					const nextRole = body && typeof body === 'object' ? String(body.role || '').toUpperCase() : '';
					if (!['USER', 'ADMIN'].includes(nextRole)) {
						jsonResponse(res, 400, { error: 'role must be USER or ADMIN' });
						return;
					}

					await prisma.user.update({
						where: { id: userId },
						data: { role: nextRole },
					});
					// Every request reads the role from the account through this cache (sessionState.js).
					forgetSessionState(userId);

					jsonResponse(res, 200, { ok: true });
				} catch (err) {
					console.error('[admin] set role error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// PATCH /api/admin/users/:id/profile — correct a user's name and/or email.
		//
		// Exists because people fat-finger their address at registration and then can't
		// receive anything, and until now the only fix was deleting the account and
		// starting over. Sessions are keyed on userId (the JWT carries userId/role/
		// workspaceId, never the email), so changing an address does NOT sign anyone out.
		const profileMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/profile$/);
		if (profileMatch && method === 'PATCH') {
			const userId = decodeURIComponent(profileMatch[1]);
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;
					if (!isUuid(userId)) {
						jsonResponse(res, 400, { error: 'Invalid user id' });
						return;
					}

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const target = await prisma.user.findUnique({
						where: { id: userId },
						select: { id: true, email: true, name: true },
					});
					if (!target) {
						jsonResponse(res, 404, { error: 'User not found' });
						return;
					}

					const data = {};

					if (body.name !== undefined) {
						const name = String(body.name || '').trim();
						if (!name) {
							jsonResponse(res, 400, { error: 'Name is required' });
							return;
						}
						if (name.length > 120) {
							jsonResponse(res, 400, { error: 'Name is too long' });
							return;
						}
						if (name !== target.name) data.name = name;
					}

					if (body.email !== undefined) {
						const email = normalizeEmail(body.email);
						if (!email || !isValidEmail(email)) {
							jsonResponse(res, 400, { error: 'Invalid email' });
							return;
						}
						if (email !== normalizeEmail(target.email)) {
							// The server admin's address is the operator's way back in. Another
							// admin mistyping it locks them out of their own instance, so only
							// the server admin may change the server admin's email. Their name
							// stays editable by anyone with the role — it isn't a credential.
							const serverAdminUserId = await getServerAdminUserId();
							if (serverAdminUserId && userId === serverAdminUserId && adminUserId !== serverAdminUserId) {
								jsonResponse(res, 400, { error: 'Only the server admin can change the server admin email' });
								return;
							}
							const clash = await prisma.user.findUnique({ where: { email }, select: { id: true } });
							if (clash && clash.id !== userId) {
								jsonResponse(res, 409, { error: 'Email already registered' });
								return;
							}
							data.email = email;
						}
					}

					if (Object.keys(data).length === 0) {
						jsonResponse(res, 200, { ok: true, unchanged: true });
						return;
					}

					const updated = await prisma.user.update({
						where: { id: userId },
						data,
						select: { id: true, email: true, name: true },
					});

					// Note-share invitations carry the invitee's address as well as their id,
					// and the bell matches unclaimed ones by email. Leaving the old address on
					// this user's rows would strand any invitation that hadn't resolved to an
					// id yet, so move them across with the account.
					if (data.email) {
						await prisma.noteShareInvitation.updateMany({
							where: { inviteeUserId: userId },
							data: { inviteeEmail: data.email },
						}).catch((err) => {
							console.warn('[admin] invitation email re-point failed:', err.message);
						});
					}

					jsonResponse(res, 200, { ok: true, user: { id: updated.id, email: updated.email, name: updated.name } });
				} catch (err) {
					console.error('[admin] update profile error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// POST /api/admin/users/:id/reset-password
		const resetMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
		if (resetMatch && method === 'POST') {
			const userId = decodeURIComponent(resetMatch[1]);
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;
					if (!isUuid(userId)) {
						jsonResponse(res, 400, { error: 'Invalid user id' });
						return;
					}

					const body = await readJsonBody(req);
					const password = body && typeof body === 'object' ? String(body.password || '') : '';
					const passwordError = validatePassword(password);
					if (passwordError) {
						jsonResponse(res, 400, passwordError);
						return;
					}
					const passwordHash = await bcrypt.hash(password, Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);

					// Signed out everywhere: if an admin is setting it, the old one may be in the wrong hands.
					await prisma.user.update({
						where: { id: userId },
						data: { passwordHash, ...endSessionsData('SIGNED_OUT_ADMIN_RESET') },
					});
					sessionsEnded(userId, 'SIGNED_OUT_ADMIN_RESET');
					// They may be asking for one because they'd been guessing at the old one.
					loginGuard.forgetAccount(userId);

					jsonResponse(res, 200, { ok: true });
				} catch (err) {
					console.error('[admin] reset password error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// DELETE /api/admin/users/:id
		const deleteMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
		if (deleteMatch && method === 'DELETE') {
			const userId = decodeURIComponent(deleteMatch[1]);
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;
					if (!isUuid(userId)) {
						jsonResponse(res, 400, { error: 'Invalid user id' });
						return;
					}

					const serverAdminUserId = await getServerAdminUserId();
					if (serverAdminUserId && userId === serverAdminUserId) {
						jsonResponse(res, 400, { error: 'Cannot delete server admin' });
						return;
					}

					await prisma.$transaction(async (tx) => {
						const owned = await tx.workspace.findMany({
							where: { ownerUserId: userId },
							select: { id: true },
						});
						for (const ws of owned) {
							await tx.workspace.delete({ where: { id: ws.id } });
						}
						await tx.user.delete({ where: { id: userId } });
					});
					// Their cookies now name nobody; close what they have open and stop remembering them.
					sessionsEnded(userId, 'SIGNED_OUT_ELSEWHERE');

					jsonResponse(res, 200, { ok: true });
				} catch (err) {
					console.error('[admin] delete user error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// POST /api/admin/users
		if (pathname === '/api/admin/users' && method === 'POST') {
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const email = normalizeEmail(body.email);
					const name = String(body.name || '').trim();
					const password = String(body.password || '');
					const role = String(body.role || 'USER').toUpperCase();
					const finalRole = role === 'ADMIN' ? 'ADMIN' : 'USER';

					if (!email || !isValidEmail(email)) {
						jsonResponse(res, 400, { error: 'Invalid email' });
						return;
					}
					if (!name) {
						jsonResponse(res, 400, { error: 'Name is required' });
						return;
					}
					if (name.length > 120) {
						jsonResponse(res, 400, { error: 'Name is too long' });
						return;
					}
					const passwordError = validatePassword(password, { email, name });
					if (passwordError) {
						jsonResponse(res, 400, passwordError);
						return;
					}

					const existing = await prisma.user.findUnique({ where: { email } });
					if (existing) {
						jsonResponse(res, 409, { error: 'Email already registered' });
						return;
					}

					const passwordHash = await bcrypt.hash(password, Number.isFinite(BCRYPT_ROUNDS) ? BCRYPT_ROUNDS : 12);
					const created = await prisma.$transaction(async (tx) => {
						const user = await tx.user.create({
							data: {
								email,
								name,
								passwordHash,
								role: finalRole,
								createdVia: 'admin',
							},
							select: { id: true, email: true, name: true, role: true },
						});

						// Workspace names are globally unique in the DB schema.
						// Using the full user UUID guarantees uniqueness while staying human-readable.
						const workspaceName = `Personal (${user.id})`;
						const workspace = await tx.workspace.create({
							data: { name: workspaceName, ownerUserId: user.id },
							select: { id: true, name: true },
						});
						await tx.workspaceMember.create({
							data: { userId: user.id, workspaceId: workspace.id, role: 'OWNER' },
						});
						await tx.userPreference.create({ data: { userId: user.id, deleteAfterDays: 30 } });
						return { user, workspace };
					});

					jsonResponse(res, 201, { user: created.user, workspace: created.workspace });
				} catch (err) {
					console.error('[admin] create user error:', err.message);
					jsonResponse(res, 500, { error: 'Internal server error' });
				}
			})();
			return true;
		}

		// POST /api/admin/user-invites
		if (pathname === '/api/admin/user-invites' && method === 'POST') {
			(async () => {
				try {
					const adminUserId = await requireAdmin(req, res);
					if (!adminUserId) return;

					const body = await readJsonBody(req);
					if (!body || typeof body !== 'object') {
						jsonResponse(res, 400, { error: 'Request body must be a JSON object' });
						return;
					}

					const email = normalizeEmail(body.email);
					if (!email || !isValidEmail(email)) {
						jsonResponse(res, 400, { error: 'Invalid email' });
						return;
					}

					const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
					if (existing) {
						jsonResponse(res, 409, { error: 'Email already registered' });
						return;
					}

					const rawToken = crypto.randomBytes(32).toString('base64url');
					const tokenHash = sha256(rawToken);
					const now = new Date();
					const expiresAt = new Date(Date.now() + USER_REGISTRATION_INVITE_WINDOW_MS);
					const baseUrl = (String(process.env.APP_URL || '').trim() || baseUrlFromRequest(req)).replace(/\/$/, '');
					const inviteUrl = `${baseUrl}/?registerInvite=${encodeURIComponent(rawToken)}&inviteEmail=${encodeURIComponent(email)}`;

					// Retire any still-active invite for the same email so the most recent send is
					// always the link the admin expects the user to complete.
					await prisma.userRegistrationInviteToken.updateMany({
						where: {
							email,
							usedAt: null,
							expiresAt: { gt: now },
						},
						data: { usedAt: now },
					});

					const invite = await prisma.userRegistrationInviteToken.create({
						data: {
							email,
							createdByUserId: adminUserId,
							tokenHash,
							expiresAt,
						},
						select: { id: true },
					});

					try {
						await sendRegistrationInviteEmail({ to: email, inviteUrl, expiresAt });
					} catch (err) {
						// If mail delivery fails, delete the DB row so the admin does not leave
						// behind a seemingly valid bypass token that nobody actually received.
						await prisma.userRegistrationInviteToken.delete({ where: { id: invite.id } }).catch(() => {});
						throw err;
					}

					jsonResponse(res, 201, {
						ok: true,
						email,
						expiresAt: expiresAt.toISOString(),
						inviteUrl,
					});
				} catch (err) {
					console.error('[admin] create registration invite error:', err.message);
					jsonResponse(res, 500, { error: err && err.code === 'SMTP_MISCONFIGURED' ? err.message : 'Internal server error' });
				}
			})();
			return true;
		}

		return false;
	}

	return handleRequest;
}

module.exports = { createAdminRouter };
