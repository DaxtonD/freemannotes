'use strict';

const { canonicalUuid } = require('./canonicalUuid');
const { findPreferredWorkspaceMembership } = require('./systemWorkspaces');

// "Live workspace" helpers centralize the rule that deleted/tombstoned workspaces
// must disappear from every auth/workspace-resolution path. Callers use these
// instead of raw Prisma lookups so reconnect flows never reactivate a workspace
// that has already been soft-deleted for the user.

// ─── In-memory membership cache ─────────────────────────────────────────────
// Short-lived TTL cache to avoid repeating the same WorkspaceMember.findFirst
// query hundreds of times during bursts of WS connections and API requests from
// the same authenticated user+workspace pair. Entries expire after CACHE_TTL_MS
// and are evicted eagerly on read. The cache stores resolved membership objects
// or explicit `null` (meaning "not a member or workspace deleted") so negative
// lookups are also cached.
const MEMBERSHIP_CACHE_TTL_MS = 30_000;
const _membershipCache = new Map();
// Bumped by every invalidation. A lookup only caches what it found if nothing was invalidated while
// it waited on the database: one that started before a removal and answered after it would
// otherwise put "still a member" back for 30 seconds, and the removed person's sockets, closed by
// that removal, would reconnect straight through it. One counter for every pair, so it never grows;
// all it costs is that a lookup overlapping somebody else's change isn't cached that once.
let _membershipGeneration = 0;

// Keyed on the standard spelling of each id (server/canonicalUuid.js). The database finds the same
// row for a capitalised or unhyphenated id, so keying on the text as given let one membership sit in
// the cache under several spellings, and invalidating the usual one after a removal left the others
// saying "member" for up to 30 seconds.
function _membershipCacheKey(userId, workspaceId) {
	return `${canonicalUuid(userId) ?? userId}\0${canonicalUuid(workspaceId) ?? workspaceId}`;
}

function _getCachedMembership(userId, workspaceId) {
	const key = _membershipCacheKey(userId, workspaceId);
	const entry = _membershipCache.get(key);
	if (!entry) return undefined; // cache miss
	if (Date.now() > entry.expiresAt) {
		_membershipCache.delete(key);
		return undefined; // expired
	}
	return entry.value; // may be null (negative cache)
}

function _setCachedMembership(userId, workspaceId, value) {
	const key = _membershipCacheKey(userId, workspaceId);
	_membershipCache.set(key, { value, expiresAt: Date.now() + MEMBERSHIP_CACHE_TTL_MS });
}

/**
 * Invalidate cached membership for a user+workspace pair. Call this after EVERY write to
 * workspaceMember, and after the transaction it's in has finished.
 *
 * "Not a member" is cached too, and joining always starts by asking whether you're one already. So
 * without this somebody who has just joined is turned away for up to 30 seconds, and somebody who
 * has just lost a role keeps it for as long.
 */
function invalidateMembershipCache(userId, workspaceId) {
	if (userId && workspaceId) {
		_membershipCache.delete(_membershipCacheKey(userId, workspaceId));
		_membershipGeneration += 1;
	}
}

/**
 * Return the caller's membership for a workspace only if the workspace is still live.
 * Null means either "not a member" or "workspace has already been deleted".
 *
 * Results are cached for MEMBERSHIP_CACHE_TTL_MS to avoid redundant DB queries
 * during bursts of WS connections and API requests. Only the `{ role: true }`
 * select shape is cacheable; other select shapes bypass the cache.
 */
async function findLiveWorkspaceMembership(prisma, userId, workspaceId, select = { role: true }) {
	if (!prisma || !userId || !workspaceId) return null;

	// Only cache the common `{ role: true }` select shape to keep the cache simple.
	const isRoleSelect = select && Object.keys(select).length === 1 && select.role === true;
	if (isRoleSelect) {
		const cached = _getCachedMembership(userId, workspaceId);
		if (cached !== undefined) return cached;
	}

	// Both columns are @db.Uuid, so a non-UUID argument surfaces as Prisma's
	// "Inconsistent column data: Error creating UUID" — which reads like a corrupt database and
	// isn't: it names a character offset but never the value or which of the two arguments it
	// came from. Say both, once, so the caller can be found instead of inferred.
	const generation = _membershipGeneration;
	let result;
	try {
		result = await prisma.workspaceMember.findFirst({
			where: {
				userId,
				workspaceId,
				workspace: { is: { deletedAt: null } },
			},
			select,
		});
	} catch (err) {
		if (/Error creating UUID|invalid character/i.test(err.message || '')) {
			console.error(`[workspaceAccess] non-UUID argument: userId=${JSON.stringify(userId)} workspaceId=${JSON.stringify(workspaceId)}`);
		}
		throw err;
	}

	// Only if nothing was invalidated while this waited (_membershipGeneration says why).
	if (isRoleSelect && generation === _membershipGeneration) {
		_setCachedMembership(userId, workspaceId, result);
	}

	return result;
}

/**
 * Find the first remaining live workspace for a user.
 * This is the fallback when the preferred workspace was deleted and we need a
 * deterministic next active workspace for cookies/device preferences.
 */
async function findFirstLiveWorkspaceMembership(prisma, userId, select = { workspaceId: true }) {
	if (!prisma || !userId) return null;
	return findPreferredWorkspaceMembership(prisma, userId, select);
}

/**
 * Resolve the workspace the user should land in after a workspace loss event.
 * Prefer the requested workspace if it is still live; otherwise fall back to the
 * first remaining live membership. Return null when the user has none left.
 */
async function resolveLiveWorkspaceId(prisma, userId, preferredWorkspaceId = null) {
	if (!prisma || !userId) return null;
	if (preferredWorkspaceId) {
		const preferred = await findLiveWorkspaceMembership(prisma, userId, preferredWorkspaceId, { workspaceId: true });
		if (preferred && preferred.workspaceId) {
			return String(preferred.workspaceId);
		}
	}
	const fallback = await findFirstLiveWorkspaceMembership(prisma, userId, { workspaceId: true });
	return fallback && fallback.workspaceId ? String(fallback.workspaceId) : null;
}

/**
 * The workspace this user was most recently in on ANY of their devices.
 *
 * For when a device has no preference of its own to read. Device preferences are
 * keyed by a client-generated device id kept in localStorage, so clearing site data
 * can hand us an id we've never seen — same physical device, brand new row — and for
 * anyone whose id pre-dates the fingerprint scheme in src/core/deviceId.ts the
 * recomputed id will never match the row they had. Without this, those sessions fell
 * back to "whichever workspace sorts first", which is how clearing the cache used to
 * drop people somewhere they'd never chosen.
 *
 * Walks a few rows rather than taking the single newest, so a stale pointer at a
 * workspace they've since left or deleted doesn't veto the whole fallback.
 */
async function findLastActiveWorkspaceId(prisma, userId) {
	if (!prisma || !userId) return null;
	let rows;
	try {
		rows = await prisma.userDevicePreference.findMany({
			where: { userId, activeWorkspaceId: { not: null } },
			orderBy: { updatedAt: 'desc' },
			select: { activeWorkspaceId: true },
			take: 5,
		});
	} catch {
		return null;
	}
	for (const row of rows) {
		const candidate = row && row.activeWorkspaceId ? String(row.activeWorkspaceId) : null;
		if (!candidate) continue;
		const membership = await findLiveWorkspaceMembership(prisma, userId, candidate, { workspaceId: true });
		if (membership && membership.workspaceId) return String(membership.workspaceId);
	}
	return null;
}

/**
 * Fetch a workspace only when it has not been tombstoned.
 * This keeps callers from branching on deletedAt themselves in every route.
 */
async function findLiveWorkspace(prisma, workspaceId, select = undefined) {
	if (!prisma || !workspaceId) return null;
	return prisma.workspace.findFirst({
		where: { id: workspaceId, deletedAt: null },
		...(select ? { select } : {}),
	});
}

module.exports = {
	findFirstLiveWorkspaceMembership,
	findLastActiveWorkspaceId,
	findLiveWorkspace,
	findLiveWorkspaceMembership,
	invalidateMembershipCache,
	resolveLiveWorkspaceId,
};