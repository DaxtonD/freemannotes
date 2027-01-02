import { announceDroppedSharingChange, isEncryptedSharingRefusal, isEncryptedSharingTarget, isSharingRefusal, refuseSharingIfEncrypted } from './sharingRefusal';
import { normalizeWorkspaceRole, type WorkspaceRole } from './workspaceRoles';

export type WorkspaceInviteRole = Exclude<WorkspaceRole, 'OWNER'>;
export type NoteShareRole = 'VIEWER' | 'EDITOR';
export type WorkspaceShareRole = Exclude<WorkspaceRole, 'OWNER'>;
export type ShareExpiryDays = 1 | 7 | 30;
export type ShareEntityType = 'note' | 'workspace';

export type NoteShareLink = {
	entityType: 'note';
	permission: NoteShareRole;
	shareUrl: string | null;
	expiresAt: string | null;
	label?: string;
	pending?: boolean;
	unchecked?: boolean;
};

export type WorkspaceShareLink = {
	entityType: 'workspace';
	permission: WorkspaceShareRole;
	shareUrl: string | null;
	expiresAt: string | null;
	label?: string;
	pending?: boolean;
	/** Saved on this device, and we couldn't reach the server to ask whether it still works. */
	unchecked?: boolean;
};

export type WorkspaceInviteLink = {
	inviteId?: string;
	inviteUrl: string;
	expiresAt: string;
	identifier?: string;
	email: string;
	inviteeName?: string | null;
	inviteeProfileImage?: string | null;
	role: WorkspaceInviteRole;
	sentEmail: boolean;
	deliveredInApp?: boolean;
};

export type ShareTokenMetadata = {
	entityType: ShareEntityType;
	permission: string;
	expiresAt: string;
	label: string;
	creator: { id: string; name: string } | null;
};

export type ShareAcceptResult = {
	ok: true;
	status: 'accepted' | 'already-has-access';
	entityType: ShareEntityType;
	permission: string;
	workspaceId?: string;
	workspaceName?: string;
	targetWorkspaceId?: string;
	placementAliasId?: string | null;
	sourceNoteId?: string;
	title?: string;
	docId?: string;
};

type PendingShareLinkRequest = {
	id: string;
	userId: string;
	entityType: ShareEntityType;
	entityId: string;
	permission: string;
	expiresInDays: ShareExpiryDays;
	createdAt: string;
};

const NOTE_SHARE_CACHE_KEY = 'freemannotes.share.note-links.v2';
const WORKSPACE_SHARE_CACHE_KEY = 'freemannotes.share.workspace-links.v1';
// Workspace invite cache keys moved to v2 when invite lookup expanded from
// email-only input to raw identifiers (username or email).
const WORKSPACE_INVITE_CACHE_KEY = 'freemannotes.share.workspace-invites.v2';
const PENDING_SHARE_QUEUE_KEY = 'freemannotes.share.pending-links.v1';
const SHARE_LINK_EVENT = 'freemannotes:share-link-ready';
const EXPIRY_SKEW_MS = 60_000;

function normalizeId(value: unknown): string {
	return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function normalizeEmail(value: unknown): string {
	return String(value ?? '').trim().toLowerCase();
}

function normalizeIdentifier(value: unknown): string {
	return String(value ?? '').trim();
}

function normalizeExpiryDays(value: unknown): ShareExpiryDays {
	return value === 1 || value === 30 ? value : 7;
}

export function normalizeWorkspaceInviteRole(value: unknown): WorkspaceInviteRole {
	const normalized = normalizeWorkspaceRole(value);
	if (normalized === 'ADMIN') return 'ADMIN';
	return normalized === 'EDITOR' ? 'EDITOR' : 'VIEWER';
}

export function normalizeWorkspaceShareRole(value: unknown): WorkspaceShareRole {
	const normalized = normalizeWorkspaceRole(value);
	if (normalized === 'ADMIN') return 'ADMIN';
	return normalized === 'EDITOR' ? 'EDITOR' : 'VIEWER';
}

function readCacheMap<T>(storageKey: string): Record<string, T> {
	if (typeof window === 'undefined') return {};
	try {
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return {};
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
	} catch {
		return {};
	}
}

function writeCacheMap<T>(storageKey: string, next: Record<string, T>): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(storageKey, JSON.stringify(next));
	} catch {
		// Ignore storage failures.
	}
}

function readPendingQueue(): PendingShareLinkRequest[] {
	if (typeof window === 'undefined') return [];
	try {
		const raw = window.localStorage.getItem(PENDING_SHARE_QUEUE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === 'object') as PendingShareLinkRequest[] : [];
	} catch {
		return [];
	}
}

function writePendingQueue(next: PendingShareLinkRequest[]): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.setItem(PENDING_SHARE_QUEUE_KEY, JSON.stringify(next));
	} catch {
		// Ignore storage failures.
	}
}

function emitShareLinkReady(args: { entityType: ShareEntityType; entityId: string; permission: string; expiresInDays: ShareExpiryDays }): void {
	if (typeof window === 'undefined') return;
	window.dispatchEvent(new CustomEvent(SHARE_LINK_EVENT, { detail: args }));
}

export function getShareLinkReadyEventName(): string {
	return SHARE_LINK_EVENT;
}

function isUsableExpiry(expiresAt: string | null | undefined): boolean {
	if (!expiresAt) return false;
	const ms = Date.parse(expiresAt);
	return Number.isFinite(ms) && ms > Date.now() + EXPIRY_SKEW_MS;
}

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

const SHARE_LINK_FETCH_TIMEOUT_MS = 8000;

// Same story as noteShareApi.ts (this file grew its own copy of the same fetch
// helper independently, of course it did): a degraded connection leaves
// navigator.onLine happily reporting true while the request just sits there. A
// timeout (AbortError) and a raw fetch-level failure (TypeError) mean exactly the
// same thing as a 502/503/504 gateway error — the server was unreachable — and the
// callers below already know how to fall back to a queued/pending link for all three.
function isGatewayError(error: unknown): boolean {
	if (error instanceof DOMException && error.name === 'AbortError') return true;
	if (error instanceof TypeError) return true;
	const status = (error as { status?: number } | null)?.status;
	return status === 502 || status === 503 || status === 504;
}

async function fetchJson<T>(input: RequestInfo | URL, init: RequestInit = {}): Promise<T> {
	const controller = new AbortController();
	const timeoutId = window.setTimeout(() => controller.abort(), SHARE_LINK_FETCH_TIMEOUT_MS);
	let res: Response;
	try {
		res = await fetch(input, { credentials: 'include', ...init, signal: controller.signal });
	} finally {
		window.clearTimeout(timeoutId);
	}
	const contentType = String(res.headers.get('content-type') || '').toLowerCase();
	const body = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
	if (!res.ok) {
		const error = new Error(body && typeof body.error === 'string' ? body.error : `Request failed (${res.status})`) as Error & { status?: number; code?: string; entityType?: string };
		error.status = res.status;
		// Why a link was refused, for explainShareLinkFailure.
		if (body && typeof body.code === 'string') error.code = body.code;
		if (body && typeof body.entityType === 'string') error.entityType = body.entityType;
		throw error;
	}
	return body as T;
}

function buildShareCacheKey(entityId: string, permission: string, expiresInDays: ShareExpiryDays): string {
	return `${entityId}::${permission}::${expiresInDays}`;
}

function readCachedSecureLink<T>(storageKey: string, entityId: string, permission: string, expiresInDays: ShareExpiryDays): T | null {
	const id = normalizeId(entityId);
	if (!id) return null;
	const map = readCacheMap<T>(storageKey);
	return map[buildShareCacheKey(id, permission, expiresInDays)] || null;
}

function writeCachedSecureLink<T>(storageKey: string, entityId: string, permission: string, expiresInDays: ShareExpiryDays, link: T): void {
	const id = normalizeId(entityId);
	if (!id) return;
	const map = readCacheMap<T>(storageKey);
	map[buildShareCacheKey(id, permission, expiresInDays)] = link;
	writeCacheMap(storageKey, map);
}

async function requestSecureShareLink<T extends NoteShareLink | WorkspaceShareLink>(args: {
	entityType: ShareEntityType;
	entityId: string;
	permission: string;
	expiresInDays: ShareExpiryDays;
}): Promise<T> {
	const body = await fetchJson<{ entityType?: ShareEntityType; permission?: string; shareUrl?: string; expiresAt?: string; label?: string }>('/api/share-links', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			entityType: args.entityType.toUpperCase(),
			entityId: args.entityId,
			permission: args.permission,
			expiresInDays: args.expiresInDays,
		}),
	});
	return {
		entityType: args.entityType,
		permission: args.permission,
		shareUrl: typeof body.shareUrl === 'string' ? body.shareUrl : null,
		expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : null,
		label: typeof body.label === 'string' ? body.label : undefined,
	} as T;
}

function enqueuePendingShareLinkRequest(request: PendingShareLinkRequest): void {
	const current = readPendingQueue();
	const deduped = current.filter((item) => !(
		item.userId === request.userId &&
		item.entityType === request.entityType &&
		item.entityId === request.entityId &&
		item.permission === request.permission &&
		item.expiresInDays === request.expiresInDays
	));
	deduped.push(request);
	writePendingQueue(deduped);
}

function removePendingShareLinkRequest(requestId: string): void {
	writePendingQueue(readPendingQueue().filter((item) => item.id !== requestId));
}

/** A queued link the user asked for while offline, waiting for a usable connection. */
export type PendingNoteShareLinkRequest = {
	id: string;
	permission: NoteShareRole;
	expiresInDays: ShareExpiryDays;
	createdAt: string;
};

/**
 * What this device still owes the server for a note. The modal needs this because a queued
 * request is real state the device is holding, and showing nothing instead reads as "you have
 * no share links" — the same confident lie listNoteShareLinks goes out of its way to avoid.
 */
export function readPendingNoteShareLinkRequests(docId: string): PendingNoteShareLinkRequest[] {
	const id = normalizeId(docId);
	if (!id) return [];
	return readPendingQueue()
		.filter((item) => item.entityType === 'note' && item.entityId === id)
		.map((item) => ({
			id: item.id,
			permission: item.permission === 'EDITOR' ? 'EDITOR' : 'VIEWER',
			expiresInDays: normalizeExpiryDays(item.expiresInDays),
			createdAt: item.createdAt,
		}));
}

// The 'online' event fires when the network interface comes up, not when the network is actually
// usable — so the one flush attempt it triggers routinely dies on DNS or a half-open route, and
// before this the queue then sat there until the app was next started. A user who generates a QR
// code offline, reconnects, and finds nothing has no way to know a restart is the magic word.
const FLUSH_RETRY_DELAYS_MS = [2_000, 8_000, 30_000, 120_000];
let flushRetryTimer: number | null = null;
let flushRetryAttempt = 0;
let flushInFlight = false;

function cancelShareLinkFlushRetry(): void {
	if (flushRetryTimer === null || typeof window === 'undefined') return;
	window.clearTimeout(flushRetryTimer);
	flushRetryTimer = null;
}

function scheduleShareLinkFlushRetry(userId: string): void {
	if (typeof window === 'undefined' || flushRetryTimer !== null) return;
	const delay = FLUSH_RETRY_DELAYS_MS[Math.min(flushRetryAttempt, FLUSH_RETRY_DELAYS_MS.length - 1)];
	flushRetryAttempt += 1;
	flushRetryTimer = window.setTimeout(() => {
		flushRetryTimer = null;
		void flushPendingShareLinkRequests(userId);
	}, delay);
}

export async function flushPendingShareLinkRequests(userId: string): Promise<void> {
	if (!userId || isOffline()) return;
	if (flushInFlight) return;
	// A caller is doing the work now, so a timer armed for later is redundant.
	cancelShareLinkFlushRetry();
	const queued = readPendingQueue().filter((item) => item.userId === userId);
	if (queued.length === 0) {
		flushRetryAttempt = 0;
		return;
	}
	flushInFlight = true;
	let failed = false;
	// Said once per flush, however many were queued: one fact, one message.
	let announcedEncrypted = false;
	const dropEncrypted = (requestId: string): void => {
		removePendingShareLinkRequest(requestId);
		if (announcedEncrypted) return;
		announcedEncrypted = true;
		announceDroppedSharingChange({ reason: 'encrypted' });
	};
	try {
		for (const request of queued) {
			// Queued before this device knew the workspace is encrypted. The server would refuse it,
			// so it isn't sent (sharingRefusal.ts).
			if (isEncryptedSharingTarget(request.entityType, request.entityId)) {
				dropEncrypted(request.id);
				continue;
			}
			try {
				// Replay queued link generation one item at a time so a transient failure does
				// not discard the rest of the offline request queue.
				if (request.entityType === 'note') {
					const link = await requestSecureShareLink<NoteShareLink>({
						entityType: 'note',
						entityId: request.entityId,
						permission: request.permission,
						expiresInDays: request.expiresInDays,
					});
					writeCachedSecureLink(NOTE_SHARE_CACHE_KEY, request.entityId, request.permission, request.expiresInDays, link);
				} else {
					const link = await requestSecureShareLink<WorkspaceShareLink>({
						entityType: 'workspace',
						entityId: request.entityId,
						permission: request.permission,
						expiresInDays: request.expiresInDays,
					});
					writeCachedSecureLink(WORKSPACE_SHARE_CACHE_KEY, request.entityId, request.permission, request.expiresInDays, link);
				}
				removePendingShareLinkRequest(request.id);
				emitShareLinkReady({
					entityType: request.entityType,
					entityId: request.entityId,
					permission: request.permission,
					expiresInDays: request.expiresInDays,
				});
			} catch (err) {
				if (isSharingRefusal(err)) {
					// That's an answer, and asking again won't change it. Say so, once.
					removePendingShareLinkRequest(request.id);
					announceDroppedSharingChange({ reason: 'not-allowed' });
					continue;
				}
				// Also an answer. Left in, it would be asked again for ever and hold up the rest.
				if (isEncryptedSharingRefusal(err)) {
					dropEncrypted(request.id);
					continue;
				}
				failed = true;
				break;
			}
		}
	} finally {
		flushInFlight = false;
	}
	if (failed) scheduleShareLinkFlushRetry(userId);
	else flushRetryAttempt = 0;
}

/**
 * A link to share, straight from the server.
 *
 * This used to hand back whatever this device had saved, without asking, as long as it hadn't
 * expired. But a link can be turned off long before that: by hand, or because somebody was removed.
 * So a person could tap "Generate", send the result, and have it not work, and tapping it again
 * gave them the same dead link. The server hands out its live link again when there is one, so
 * asking costs a request and never piles up links.
 *
 * The saved copy is for when we can't ask. It comes back marked `unchecked`, so nobody is told it
 * works when all we know is that it used to.
 */
async function ensureSecureShareLink<T extends NoteShareLink | WorkspaceShareLink>(storageKey: string, args: {
	userId: string | null;
	entityType: T['entityType'];
	entityId: string;
	permission: T['permission'];
	expiresInDays: ShareExpiryDays;
}): Promise<T> {
	const { entityType, permission } = args;
	const entityId = normalizeId(args.entityId);
	const expiresInDays = normalizeExpiryDays(args.expiresInDays);
	// Not asked, and not queued either, for an encrypted workspace (sharingRefusal.ts).
	refuseSharingIfEncrypted(entityType, entityId);
	const askLater = (): T => {
		if (args.userId) {
			enqueuePendingShareLinkRequest({
				id: `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
				userId: args.userId,
				entityType,
				entityId,
				permission,
				expiresInDays,
				createdAt: new Date().toISOString(),
			});
		}
		const cached = readCachedSecureLink<T>(storageKey, entityId, permission, expiresInDays);
		const saved = cached && isUsableExpiry(cached.expiresAt) ? cached : null;
		return {
			entityType,
			permission,
			shareUrl: saved?.shareUrl ?? null,
			expiresAt: saved?.expiresAt ?? null,
			label: saved?.label,
			pending: true,
			unchecked: Boolean(saved?.shareUrl),
		} as T;
	};
	if (isOffline()) return askLater();
	try {
		const next = await requestSecureShareLink<T>({ entityType, entityId, permission, expiresInDays });
		writeCachedSecureLink(storageKey, entityId, permission, expiresInDays, next);
		return next;
	} catch (err) {
		// The server said no: that's an answer. Not reaching it isn't, so ask again later.
		if (!isGatewayError(err)) throw err;
		return askLater();
	}
}

export function ensureNoteShareLink(args: {
	userId: string | null;
	docId: string;
	permission: NoteShareRole;
	expiresInDays: ShareExpiryDays;
}): Promise<NoteShareLink> {
	return ensureSecureShareLink<NoteShareLink>(NOTE_SHARE_CACHE_KEY, { ...args, entityType: 'note', entityId: args.docId });
}

export function ensureWorkspaceShareLink(args: {
	userId: string | null;
	workspaceId: string;
	permission: WorkspaceShareRole;
	expiresInDays: ShareExpiryDays;
}): Promise<WorkspaceShareLink> {
	return ensureSecureShareLink<WorkspaceShareLink>(WORKSPACE_SHARE_CACHE_KEY, { ...args, entityType: 'workspace', entityId: args.workspaceId });
}

/** Drop this device's saved links to a workspace, all of them or the ones `isLive` turns down. */
function dropWorkspaceShareLinks(workspaceId: string, isLive: (link: WorkspaceShareLink) => boolean): void {
	const id = normalizeId(workspaceId);
	if (!id) return;
	const map = readCacheMap<WorkspaceShareLink>(WORKSPACE_SHARE_CACHE_KEY);
	const dead = Object.keys(map).filter((key) => key.startsWith(`${id}::`) && !isLive(map[key]));
	if (dead.length === 0) return;
	for (const key of dead) delete map[key];
	writeCacheMap(WORKSPACE_SHARE_CACHE_KEY, map);
}

/** Removing a member turns off every link to the workspace, so this device's copies are dead too. */
export function forgetWorkspaceShareLinks(workspaceId: string): void {
	dropWorkspaceShareLinks(workspaceId, () => false);
}

function tokenOf(shareUrl: string | null | undefined): string {
	return String(shareUrl ?? '').split('/share/')[1] ?? '';
}

/**
 * Forget saved workspace links the server no longer lists, so a link somebody else's removal turned
 * off isn't still offered here for copying. Compared by token: the address in front of it depends
 * on how the app was opened. Can't reach the server, change nothing.
 */
export async function pruneWorkspaceShareLinks(workspaceId: string): Promise<void> {
	const id = normalizeId(workspaceId);
	if (!id || isOffline() || readAllCachedWorkspaceShareLinks(id).length === 0) return;
	try {
		const response = await fetchJson<{ links?: Array<{ shareUrl?: string }> }>(`/api/share-links?entityType=workspace&entityId=${encodeURIComponent(id)}`);
		if (!Array.isArray(response?.links)) return;
		const live = new Set(response.links.map((link) => tokenOf(link.shareUrl)));
		dropWorkspaceShareLinks(id, (link) => live.has(tokenOf(link.shareUrl)));
	} catch {
		// Not knowing isn't the same as knowing they're dead.
	}
}

export function readCachedNoteShareLink(args: { docId: string; permission: NoteShareRole; expiresInDays: ShareExpiryDays }): NoteShareLink | null {
	return readCachedSecureLink<NoteShareLink>(NOTE_SHARE_CACHE_KEY, args.docId, args.permission, normalizeExpiryDays(args.expiresInDays));
}

export function readCachedWorkspaceShareLink(args: { workspaceId: string; permission: WorkspaceShareRole; expiresInDays: ShareExpiryDays }): WorkspaceShareLink | null {
	return readCachedSecureLink<WorkspaceShareLink>(WORKSPACE_SHARE_CACHE_KEY, args.workspaceId, args.permission, normalizeExpiryDays(args.expiresInDays));
}

// Share link entries augmented with their requested expiry window so callers
// can display the original TTL and pre-fill the generate form for refresh.
export type CachedNoteShareLink = NoteShareLink & { expiresInDays: ShareExpiryDays };
export type CachedWorkspaceShareLink = WorkspaceShareLink & { expiresInDays: ShareExpiryDays };

/**
 * Scans the entire share-link cache for a given entity and returns every
 * non-expired entry across all role / expiry combinations.  The result is
 * sorted by expiry time (earliest first) so the UI can show the most
 * time-critical links at the top.
 *
 * Cache keys have the shape `<entityId>::<permission>::<expiresInDays>`, so
 * this function decodes the expiresInDays segment from the key and attaches
 * it to each result for downstream use (e.g. Refresh on the QR modal).
 */
function readAllCachedShareLinks<T extends { expiresAt: string | null }>(
	storageKey: string,
	entityId: string,
): Array<T & { expiresInDays: ShareExpiryDays }> {
	const id = normalizeId(entityId);
	if (!id) return [];
	const map = readCacheMap<T>(storageKey);
	const prefix = `${id}::`;
	const results: Array<T & { expiresInDays: ShareExpiryDays }> = [];
	for (const [key, value] of Object.entries(map)) {
		if (!key.startsWith(prefix)) continue;
		// Skip expired tokens — there is no point showing links the server will reject.
		if (!isUsableExpiry(value.expiresAt)) continue;
		// Key tail: '<permission>::<expiresInDays>'
		const tail = key.slice(prefix.length).split('::');
		const expiresInDays = normalizeExpiryDays(Number(tail[1]));
		results.push({ ...value, expiresInDays });
	}
	results.sort((a, b) => {
		const at = a.expiresAt ? Date.parse(a.expiresAt) : 0;
		const bt = b.expiresAt ? Date.parse(b.expiresAt) : 0;
		return at - bt;
	});
	return results;
}

/** Returns all non-expired share links for the given note across all roles and expiry windows. */
export function readAllCachedNoteShareLinks(docId: string): CachedNoteShareLink[] {
	return readAllCachedShareLinks<NoteShareLink>(NOTE_SHARE_CACHE_KEY, docId);
}

/** Returns all non-expired share links for the given workspace across all roles and expiry windows. */
export function readAllCachedWorkspaceShareLinks(workspaceId: string): CachedWorkspaceShareLink[] {
	return readAllCachedShareLinks<WorkspaceShareLink>(WORKSPACE_SHARE_CACHE_KEY, workspaceId);
}

/** A share link as the server knows it. `id` is what revoke needs; the cache has no equivalent. */
export type ServerShareLink = {
	id: string | null;
	entityType: ShareEntityType;
	permission: string;
	shareUrl: string;
	expiresAt: string | null;
	createdAt: string | null;
	/** Came from this device's cache because the server couldn't be reached, so it can't be revoked. */
	fromCache?: boolean;
};

/**
 * Every live share link for a note, as the SERVER sees them — which is the whole point. The list
 * used to come from this device's localStorage, so a link created on your phone was invisible on
 * your laptop, and a link you'd forgotten about could not be found, let alone revoked.
 *
 * Offline it falls back to the cache, because being unable to reach the server should degrade to
 * "here's what I know about" rather than "you have no share links" — the latter is a confident
 * lie, and it's exactly the mistake the shared-note placement code already had to be taught not
 * to make. Cached entries come back flagged so the UI can decline to offer Revoke on something it
 * cannot actually revoke.
 */
export async function listNoteShareLinks(docId: string): Promise<ServerShareLink[]> {
	const id = normalizeId(docId);
	if (!id) return [];
	const fromCache = (): ServerShareLink[] => readAllCachedNoteShareLinks(id)
		.filter((link): link is CachedNoteShareLink & { shareUrl: string } => typeof link.shareUrl === 'string' && link.shareUrl.length > 0)
		.map((link) => ({
			id: null,
			entityType: 'note' as const,
			permission: link.permission,
			shareUrl: link.shareUrl,
			expiresAt: link.expiresAt,
			createdAt: null,
			fromCache: true,
		}));
	if (isOffline()) return fromCache();
	try {
		const response = await fetchJson<{ links?: ServerShareLink[] }>(
			`/api/share-links?entityType=note&entityId=${encodeURIComponent(id)}`,
		);
		return Array.isArray(response?.links) ? response.links : [];
	} catch {
		// Unreachable or slow: say what we know rather than claiming there are none.
		return fromCache();
	}
}

/** Revokes a link for everyone, immediately. Needs the server — there is no offline equivalent. */
export async function revokeShareLink(linkId: string): Promise<void> {
	await fetchJson(`/api/share-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
}

export async function ensureDocShareLink(docId: string): Promise<NoteShareLink> {
	return ensureNoteShareLink({ userId: null, docId, permission: 'VIEWER', expiresInDays: 7 });
}

function buildWorkspaceInviteCacheKey(workspaceId: string, identifier: string, role: WorkspaceInviteRole): string {
	return `${workspaceId}::${normalizeIdentifier(identifier).toLowerCase()}::${role}`;
}

export function readCachedWorkspaceInviteLink(args: { workspaceId: string; identifier: string; role: WorkspaceInviteRole }): WorkspaceInviteLink | null {
	const workspaceId = normalizeId(args.workspaceId);
	const identifier = normalizeIdentifier(args.identifier);
	if (!workspaceId || !identifier) return null;
	const map = readCacheMap<WorkspaceInviteLink>(WORKSPACE_INVITE_CACHE_KEY);
	return map[buildWorkspaceInviteCacheKey(workspaceId, identifier, args.role)] || null;
}

function writeCachedWorkspaceInviteLink(args: { workspaceId: string; identifier: string; role: WorkspaceInviteRole }, link: WorkspaceInviteLink): void {
	const workspaceId = normalizeId(args.workspaceId);
	const identifier = normalizeIdentifier(args.identifier);
	if (!workspaceId || !identifier) return;
	const map = readCacheMap<WorkspaceInviteLink>(WORKSPACE_INVITE_CACHE_KEY);
	map[buildWorkspaceInviteCacheKey(workspaceId, identifier, args.role)] = link;
	writeCacheMap(WORKSPACE_INVITE_CACHE_KEY, map);
}

async function requestWorkspaceInviteLink(args: {
	workspaceId: string;
	identifier: string;
	role: WorkspaceInviteRole;
	sendEmail: boolean;
}): Promise<WorkspaceInviteLink> {
	const workspaceId = normalizeId(args.workspaceId);
	const identifier = normalizeIdentifier(args.identifier);
	if (!workspaceId) throw new Error('Missing workspaceId');
	if (!identifier) throw new Error('Missing identifier');
	// An encrypted workspace takes these: the invitation is for one address, the server checks the
	// address on accept, and whoever accepts waits to be checked in (plan decision 66). The server
	// refuses anyone who can't check them in (E2EE_CANT_INVITE). Share links stay refused.
	if (isOffline()) {
		const cached = readCachedWorkspaceInviteLink({ workspaceId, identifier, role: args.role });
		if (cached) return cached;
		throw new Error('Invite link unavailable while offline');
	}
	const body = await fetchJson<{
		inviteId?: string;
		inviteUrl?: string;
		expiresAt?: string;
		email?: string;
		inviteeName?: string | null;
		inviteeProfileImage?: string | null;
		identifier?: string;
		role?: WorkspaceInviteRole;
		sentEmail?: boolean;
		deliveredInApp?: boolean;
	}>(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ identifier, role: args.role, sendEmail: args.sendEmail }),
	});
	const role = normalizeWorkspaceInviteRole(body.role || args.role);
	const next: WorkspaceInviteLink = {
		inviteId: typeof body.inviteId === 'string' ? body.inviteId : undefined,
		inviteUrl: typeof body.inviteUrl === 'string' ? body.inviteUrl : '',
		expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : '',
		identifier,
		email: normalizeEmail(body.email || identifier),
		inviteeName: typeof body.inviteeName === 'string' ? body.inviteeName : null,
		inviteeProfileImage: typeof body.inviteeProfileImage === 'string' ? body.inviteeProfileImage : null,
		role,
		sentEmail: Boolean(body.sentEmail),
		deliveredInApp: Boolean(body.deliveredInApp),
	};
	if (!next.inviteUrl || !next.expiresAt) throw new Error('Missing invite link');
	writeCachedWorkspaceInviteLink({ workspaceId, identifier, role }, next);
	return next;
}

export async function ensureWorkspaceInviteLink(args: {
	workspaceId: string;
	identifier: string;
	role: WorkspaceInviteRole;
	forceRefresh?: boolean;
}): Promise<WorkspaceInviteLink> {
	const workspaceId = normalizeId(args.workspaceId);
	const identifier = normalizeIdentifier(args.identifier);
	const cached = readCachedWorkspaceInviteLink({ workspaceId, identifier, role: args.role });
	if (!args.forceRefresh && cached && isUsableExpiry(cached.expiresAt)) {
		return cached;
	}
	return requestWorkspaceInviteLink({ workspaceId, identifier, role: args.role, sendEmail: false });
}

export async function sendWorkspaceInviteEmail(args: {
	workspaceId: string;
	identifier: string;
	role: WorkspaceInviteRole;
}): Promise<WorkspaceInviteLink> {
	return requestWorkspaceInviteLink({ workspaceId: args.workspaceId, identifier: args.identifier, role: args.role, sendEmail: true });
}

export async function getShareTokenMetadata(token: string): Promise<ShareTokenMetadata> {
	return fetchJson<ShareTokenMetadata>(`/api/share/${encodeURIComponent(token)}`);
}

/**
 * Accepts a share link. `target` says where an accepted note should land — 'personal' or 'shared'
 * — exactly as the invitation accept does. It used to take no target at all and the server always
 * chose Shared With Me, which is why one way of accepting a note asked you where it should go and
 * the other silently decided for you.
 */
export async function acceptShareToken(token: string, target?: 'personal' | 'shared'): Promise<ShareAcceptResult> {
	return fetchJson<ShareAcceptResult>('/api/share/accept', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(target ? { token, target } : { token }),
	});
}

export async function copyTextToClipboard(value: string): Promise<void> {
	if (!value) throw new Error('Nothing to copy');
	if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
		await navigator.clipboard.writeText(value);
		return;
	}
	throw new Error('Clipboard unavailable');
}