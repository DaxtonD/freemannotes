import {
	cacheCollaboratorSnapshot,
	clearCollaboratorSnapshot,
	clearPendingCollaboratorActionsForDoc,
	enqueuePendingCollaboratorAction,
	moveCachedCollaboratorData,
	readCachedCollaboratorSnapshot,
	readPendingCollaboratorActions as readPendingCollaboratorQueue,
	removePendingCollaboratorAction,
	type CachedCollaboratorSnapshot,
	type PendingCollaboratorAction,
} from './noteShareCollaboratorStore';
import { isCollaboratorInvitesHeldForDoc } from './pendingCollaboratorInviteHold';
import { appendMoveDebugQuery, getMoveDebugTraceIdForDocId } from './moveDebugTrace';
import { requestPwaBackgroundSync } from './pwa';
import { announceDroppedSharingChange, isEncryptedSharingRefusal, isPersonAmbiguous, isPersonNotFound, isSharingRefusal, refuseSharingIfEncrypted } from './sharingRefusal';
import { updateKnownUserCache } from './userIdentityCache';
import { updateAvatarCache } from './userAvatarCache';

export type NoteShareRole = 'VIEWER' | 'EDITOR';
export type NoteShareStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED';
export type WorkspaceSystemKind = 'SHARED_WITH_ME' | null;

export type NoteShareInviter = {
	id: string;
	name: string;
	email: string;
	profileImage?: string | null;
	isSupporter?: boolean;
};

export type NoteShareInvitation = {
	id: string;
	docId: string;
	sourceWorkspaceId: string;
	sourceNoteId: string;
	role: NoteShareRole;
	status: NoteShareStatus;
	inviteeId?: string | null;
	inviteeEmail: string;
	inviteeName: string | null;
	inviteeProfileImage?: string | null;
	createdAt: string;
	updatedAt: string;
	respondedAt: string | null;
	revokedAt: string | null;
	inviter: NoteShareInviter | null;
	noteTitle?: string;
	placement: {
		id: string;
		targetWorkspaceId: string;
		folderName: string | null;
		deletedAt: string | null;
	} | null;
};

export type NoteShareCollaborator = {
	id: string;
	userId: string;
	role: NoteShareRole;
	accessSource?: 'direct' | 'workspace';
	revokedAt: string | null;
	createdAt: string;
	updatedAt: string;
	user: NoteShareInviter | null;
};

export type SharedNotePlacement = {
	id: string;
	aliasId: string;
	roomId: string;
	/** The workspace the recipient filed this share into — which is NOT always the active one. */
	targetWorkspaceId: string;
	sourceWorkspaceId: string;
	sourceNoteId: string;
	role: NoteShareRole;
	folderName: string | null;
	collectionId: string | null;
	labelIds: string[];
	inviter: NoteShareInviter | null;
	createdAt: string;
	updatedAt: string;
};

export type NoteShareCollaboratorSnapshot = {
	roomId: string;
	sourceWorkspaceId: string;
	sourceNoteId: string;
	noteTitle?: string;
	accessRole: NoteShareRole;
	canManage: boolean;
	currentUserId: string | null;
	currentUser?: NoteShareInviter | null;
	selfCollaboratorId: string | null;
	sharedBy: NoteShareInviter | null;
	collaborators: NoteShareCollaborator[];
	pendingInvitations: NoteShareInvitation[];
};

export type PendingNoteShareAction = {
	id: string;
	userId: string;
	invitationId: string;
	action: 'accept' | 'decline';
	target: 'personal' | 'shared';
	folderName: string | null;
	createdAt: string;
};

const NOTE_SHARE_QUEUE_PREFIX = 'freemannotes.noteShareQueue.v1:';

type HttpError = Error & { status?: number; code?: string };

const pendingCollaboratorFlushes = new Map<string, Promise<void>>();

function withHttpStatus(message: string, status: number, code?: unknown): HttpError {
	const error = new Error(message) as HttpError;
	error.status = status;
	// Why the server said no, where it has told us (sharingRefusal.ts).
	if (typeof code === 'string') error.code = code;
	return error;
}

function isOffline(): boolean {
	return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function createActionId(prefix: string): string {
	return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeRole(value: unknown): NoteShareRole {
	return value === 'VIEWER' ? 'VIEWER' : 'EDITOR';
}

function isMissingAccessError(error: unknown): boolean {
	return Boolean(error && typeof error === 'object' && (((error as HttpError).status === 403) || ((error as HttpError).status === 404)));
}

// Real mobile networks love to sit in a "technically online, practically useless"
// state where navigator.onLine stays true and the request just... never comes back.
// No error, no timeout, nothing — just a spinner that never resolves and a very
// confused user staring at a greyed-out button. Every request gets a hard deadline
// so a stalled fetch dies fast instead of leaving the UI hanging forever.
const NOTE_SHARE_FETCH_TIMEOUT_MS = 8000;

// Deadlines are not one-size-fits-all. 8s is right for a read: if the invitation list
// is slow we show cached state and move on, and a fast failure is better than a spinner.
// A user-initiated accept/decline is different — they pressed a button and are waiting
// for it, and on a genuinely slow link (a throttled mobile connection, say) the round
// trip can easily outlast 8s while working perfectly well. Timing those out dumped the
// action into the offline queue and told the user it failed, on a network that would
// have completed it. Give the mutations room before falling back.
const NOTE_SHARE_MUTATION_TIMEOUT_MS = 45000;

// Everything this catches means the same thing: "we couldn't reach the server," not
// "the server said no." Callers should treat all of it as offline (queue for retry),
// not surface it as a real error. Started as a narrow 502/503/504 gateway check, which
// covers a server that's actually up but choking — but that misses the far more common
// case of a request that just times out (AbortError) or fails at the fetch layer
// entirely (TypeError, the classic "Failed to fetch"). A flaky connection produces
// those two at least as often as it produces a clean gateway error, so all three get
// the same treatment now.
export function isNetworkUnavailableError(error: unknown): boolean {
	if (error instanceof DOMException && error.name === 'AbortError') return true;
	if (error instanceof Error && error.name === 'AbortError') return true;
	if (error instanceof TypeError) return true;
	const status = (error as { status?: number } | null)?.status;
	if (typeof status === 'number' && status >= 500) return true;
	// Not every API in this codebase attaches .status. workspaceInviteApi, for one,
	// throws a bare Error("Request failed (503)"), and a Promise.all over both surfaces
	// whichever rejected first — so the message form has to be recognised too, or this
	// works only half the time depending on which request lost the race.
	const message = error instanceof Error ? error.message : String(error ?? '');
	if (/request failed \(5\d\d\)/i.test(message)) return true;
	return /failed to fetch|networkerror|load failed|aborted|timed? ?out/i.test(message);
}

async function fetchJson<T>(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs: number = NOTE_SHARE_FETCH_TIMEOUT_MS): Promise<T> {
	const controller = new AbortController();
	const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
	let response: Response;
	try {
		response = await fetch(input, {
			credentials: 'include',
			headers: {
				'Content-Type': 'application/json',
				...(init.headers || {}),
			},
			...init,
			signal: controller.signal,
		});
	} finally {
		window.clearTimeout(timeoutId);
	}
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		const message = body && typeof body.error === 'string' ? body.error : `Request failed (${response.status})`;
		throw withHttpStatus(message, response.status, body?.code);
	}
	return body as T;
}

async function requestNoteShareCollaborators(docId: string): Promise<NoteShareCollaboratorSnapshot> {
	const traceId = getMoveDebugTraceIdForDocId(docId);
	return fetchJson(appendMoveDebugQuery(`/api/note-shares/collaborators?docId=${encodeURIComponent(docId)}`, traceId));
}

async function requestCreateNoteShareInvitation(args: { docId: string; identifier: string; role: NoteShareRole }): Promise<{ invitation: NoteShareInvitation }> {
	return fetchJson('/api/note-shares/invitations', {
		method: 'POST',
		body: JSON.stringify(args),
	});
}

async function requestCancelNoteShareInvitation(invitationId: string): Promise<{ invitation: NoteShareInvitation }> {
	return fetchJson(`/api/note-shares/invitations/${encodeURIComponent(invitationId)}`, {
		method: 'DELETE',
		body: JSON.stringify({}),
	});
}

async function requestRevokeNoteShareCollaborator(collaboratorId: string): Promise<{ ok: true; collaboratorId: string }> {
	return fetchJson(`/api/note-shares/collaborators/${encodeURIComponent(collaboratorId)}`, {
		method: 'DELETE',
		body: JSON.stringify({}),
	});
}

async function requestUpdateNoteShareCollaboratorRole(collaboratorId: string, role: NoteShareRole): Promise<{ collaborator: NoteShareCollaborator }> {
	return fetchJson(`/api/note-shares/collaborators/${encodeURIComponent(collaboratorId)}`, {
		method: 'PUT',
		body: JSON.stringify({ role }),
	});
}

async function requestSyncAttachedDrawingCollaborators(args: { parentDocId: string; drawingDocId: string }): Promise<{ ok: true; collaboratorCount: number }> {
	return fetchJson('/api/note-shares/attached-drawing-access', {
		method: 'POST',
		body: JSON.stringify(args),
	});
}

function toCachedCollaboratorSnapshot(snapshot: NoteShareCollaboratorSnapshot): CachedCollaboratorSnapshot {
	updateKnownUserCache([
		snapshot.currentUser,
		snapshot.sharedBy,
		...snapshot.collaborators.map((c) => c.user),
		...snapshot.pendingInvitations.map((inv) => ({
			id: inv.inviteeId ?? null,
			email: inv.inviteeEmail,
			name: inv.inviteeName,
			profileImage: inv.inviteeProfileImage ?? null,
		})),
		...snapshot.pendingInvitations.map((inv) => inv.inviter),
	].filter(Boolean) as Array<{ id?: string | null; email?: string | null; name?: string | null; profileImage?: string | null }>);
	updateAvatarCache([
		snapshot.currentUser,
		snapshot.sharedBy,
		...snapshot.collaborators.map((c) => c.user),
		...snapshot.pendingInvitations.map((inv) => inv.inviter),
		// Cache invitee avatars using their userId so the collaborator modal can
		// display them offline even when inviteeProfileImage is not cached locally.
		...snapshot.pendingInvitations
			.filter((inv) => inv.inviteeId && inv.inviteeProfileImage)
			.map((inv) => ({ id: inv.inviteeId!, profileImage: inv.inviteeProfileImage })),
	].filter(Boolean) as Array<{ id: string; profileImage?: string | null }>);
	return {
		roomId: snapshot.roomId,
		sourceWorkspaceId: snapshot.sourceWorkspaceId,
		sourceNoteId: snapshot.sourceNoteId,
		noteTitle: typeof snapshot.noteTitle === 'string' ? snapshot.noteTitle : '',
		accessRole: normalizeRole(snapshot.accessRole),
		canManage: Boolean(snapshot.canManage),
		currentUserId: snapshot.currentUserId ?? null,
		currentUser: snapshot.currentUser
			? {
				...snapshot.currentUser,
				profileImage: snapshot.currentUser.profileImage ?? null,
			}
			: null,
		selfCollaboratorId: snapshot.selfCollaboratorId ?? null,
		sharedBy: snapshot.sharedBy
			? {
				...snapshot.sharedBy,
				profileImage: snapshot.sharedBy.profileImage ?? null,
			}
			: null,
		collaborators: snapshot.collaborators.map((collaborator) => ({
			...collaborator,
			role: normalizeRole(collaborator.role),
			accessSource: collaborator.accessSource === 'workspace' ? 'workspace' : 'direct',
			user: collaborator.user
				? {
					...collaborator.user,
					profileImage: collaborator.user.profileImage ?? null,
				}
				: null,
		})),
		pendingInvitations: snapshot.pendingInvitations.map((invitation) => ({
			...invitation,
			role: normalizeRole(invitation.role),
			inviter: invitation.inviter
				? {
					...invitation.inviter,
					profileImage: invitation.inviter.profileImage ?? null,
				}
				: null,
			noteTitle: typeof invitation.noteTitle === 'string' ? invitation.noteTitle : '',
			placement: invitation.placement ? { ...invitation.placement } : null,
		})),
	};
}

function queueKey(userId: string): string {
	return `${NOTE_SHARE_QUEUE_PREFIX}${String(userId || '').trim()}`;
}

function readQueue(userId: string): PendingNoteShareAction[] {
	// Accept/decline actions are queued locally so the notifications modal can
	// optimistically update while offline and replay once the app reconnects.
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(queueKey(userId));
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is PendingNoteShareAction => Boolean(item && typeof item === 'object'));
	} catch {
		return [];
	}
}

function writeQueue(userId: string, actions: readonly PendingNoteShareAction[]): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(queueKey(userId), JSON.stringify(actions));
	} catch {
		// Ignore persistent queue write failures.
	}
}

export function readPendingNoteShareActions(userId: string): PendingNoteShareAction[] {
	return readQueue(userId);
}

export function enqueuePendingNoteShareAction(action: PendingNoteShareAction): void {
	if (!action.userId || !action.invitationId) return;
	const existing = readQueue(action.userId).filter((item) => item.invitationId !== action.invitationId);
	existing.push(action);
	writeQueue(action.userId, existing);
	void requestPwaBackgroundSync();
}

export function removePendingNoteShareAction(userId: string, invitationId: string): void {
	if (!userId || !invitationId) return;
	writeQueue(userId, readQueue(userId).filter((item) => item.invitationId !== invitationId));
}

const pendingNoteShareFlushes = new Map<string, Promise<void>>();

export async function flushPendingNoteShareActions(userId: string): Promise<void> {
	if (!userId) return;
	const existing = pendingNoteShareFlushes.get(userId);
	if (existing) {
		await existing;
		return;
	}
	const task = (async () => {
		const pending = readQueue(userId);
		// Replay in insertion order so the queued local view converges with the server
		// in the same order the user acted on invitations while offline.
		for (const action of pending) {
			try {
				if (action.action === 'decline') {
					await declineNoteShareInvitation(action.invitationId);
				} else {
					await acceptNoteShareInvitation(action.invitationId, {
						target: action.target,
						folderName: action.folderName || undefined,
					});
				}
			} catch (err) {
				// Still unreachable: stop here and keep everything queued, including this
				// one. Order matters, so don't skip ahead to later actions.
				if (isNetworkUnavailableError(err)) return;
				// Anything else is the server's final answer — the invitation was revoked,
				// already answered from another device, or the note is gone. Retrying can
				// never succeed, and an entry that throws forever used to abort the whole
				// loop on every future flush, so one dead invitation silently froze every
				// accept queued behind it. Drop it and carry on.
				console.warn('[note-share] dropping unreplayable queued action:', action.action, action.invitationId, err instanceof Error ? err.message : err);
			}
			removePendingNoteShareAction(userId, action.invitationId);
		}
	})().finally(() => {
		if (pendingNoteShareFlushes.get(userId) === task) {
			pendingNoteShareFlushes.delete(userId);
		}
	});
	pendingNoteShareFlushes.set(userId, task);
	await task;
}

export async function listNoteShareInvitations(): Promise<{ invitations: NoteShareInvitation[]; pendingCount: number }> {
	const result = await fetchJson<{ invitations: NoteShareInvitation[]; pendingCount: number }>('/api/note-shares/invitations');
	if (Array.isArray(result?.invitations)) {
		updateKnownUserCache(result.invitations.flatMap((inv) => {
			const users: Array<{ id?: string | null; email?: string | null; name?: string | null; profileImage?: string | null }> = [];
			if (inv.inviter) {
				users.push(inv.inviter);
			}
			users.push({
				id: inv.inviteeId ?? null,
				email: inv.inviteeEmail,
				name: inv.inviteeName,
				profileImage: inv.inviteeProfileImage ?? null,
			});
			return users;
		}));
		updateAvatarCache(result.invitations.map((inv) => inv.inviter).filter(Boolean) as Array<{ id: string; profileImage?: string | null }>);
	}
	return result;
}

/**
 * Every note shared with this user, in every workspace they filed one into. One request, and no
 * need to know the workspace list first — which is what made the per-workspace version get this
 * wrong (see the scope=all branch in server/noteShareRouter.js).
 */
export async function listAllSharedNotePlacements(): Promise<{ placements: SharedNotePlacement[] }> {
	return fetchJson('/api/note-shares/placements?scope=all');
}

export async function listSharedNotePlacements(workspaceId?: string | null): Promise<{ placements: SharedNotePlacement[] }> {
	const normalizedWorkspaceId = typeof workspaceId === 'string' && workspaceId.trim() ? workspaceId.trim() : '';
	const url = normalizedWorkspaceId
		? `/api/note-shares/placements?workspaceId=${encodeURIComponent(normalizedWorkspaceId)}`
		: '/api/note-shares/placements';
	return fetchJson(url);
}

export async function getNoteShareCollaborators(docId: string): Promise<NoteShareCollaboratorSnapshot> {
	return requestNoteShareCollaborators(docId);
}

export async function createNoteShareInvitation(args: { docId: string; identifier: string; role: NoteShareRole }): Promise<{ invitation: NoteShareInvitation }> {
	// A note in an encrypted workspace can't be shared on its own yet; the server says the same.
	refuseSharingIfEncrypted('note', args.docId);
	return requestCreateNoteShareInvitation(args);
}

export async function acceptNoteShareInvitation(invitationId: string, args: { target: 'personal' | 'shared'; folderName?: string }): Promise<{ invitation: NoteShareInvitation; placement: { id: string; aliasId: string; targetWorkspaceId: string; folderName: string | null } }> {
	return fetchJson(`/api/note-shares/invitations/${encodeURIComponent(invitationId)}/accept`, {
		method: 'POST',
		body: JSON.stringify(args),
	}, NOTE_SHARE_MUTATION_TIMEOUT_MS);
}

export async function updateSharedNotePlacementMetadata(args: { placementId: string; collectionId?: string | null; labelIds?: readonly string[] }): Promise<{ placement: SharedNotePlacement }> {
	const placementId = String(args.placementId || '').trim();
	if (!placementId) throw new Error('Placement id is required');
	return fetchJson(`/api/note-shares/placements/${encodeURIComponent(placementId)}`, {
		method: 'PUT',
		body: JSON.stringify({
			collectionId: args.collectionId,
			labelIds: args.labelIds,
		}),
	});
}

// Your own notes get labels/collections for free offline — they're just Yjs
// metadata, and Yjs doesn't care whether you're connected. A note shared WITH you
// doesn't get that luxury: its placement (which collection, which labels) is a real
// server-side row, not CRDT state, so tagging a shared note offline needs its own
// honest-to-god queue instead of just quietly working like everything else does.
// Mirrors the note-share accept/decline queue above.
export type PendingPlacementMetadataAction = {
	id: string;
	userId: string;
	placementId: string;
	collectionId?: string | null;
	labelIds?: readonly string[];
	createdAt: string;
};

const PLACEMENT_METADATA_QUEUE_PREFIX = 'freemannotes.placementMetadataQueue.v1:';

function placementMetadataQueueKey(userId: string): string {
	return `${PLACEMENT_METADATA_QUEUE_PREFIX}${String(userId || '').trim()}`;
}

function readPlacementMetadataQueue(userId: string): PendingPlacementMetadataAction[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(placementMetadataQueueKey(userId));
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is PendingPlacementMetadataAction => Boolean(item && typeof item === 'object'));
	} catch {
		return [];
	}
}

function writePlacementMetadataQueue(userId: string, actions: readonly PendingPlacementMetadataAction[]): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(placementMetadataQueueKey(userId), JSON.stringify(actions));
	} catch {
		// Ignore persistent queue write failures.
	}
}

export function readPendingPlacementMetadataActions(userId: string): PendingPlacementMetadataAction[] {
	return readPlacementMetadataQueue(userId);
}

export function queuePlacementMetadataAction(action: PendingPlacementMetadataAction): void {
	if (!action.userId || !action.placementId) return;
	const existing = readPlacementMetadataQueue(action.userId);
	const priorIndex = existing.findIndex((item) => item.placementId === action.placementId);
	if (priorIndex === -1) {
		existing.push(action);
	} else {
		// You changed your mind twice while offline, fine — the later edit wins over
		// whatever's already queued for this placement. Just don't let it steamroll a
		// field it didn't actually touch: an action that only sets labelIds shouldn't
		// erase a collectionId change queued a minute earlier for the same note.
		const prior = existing[priorIndex];
		existing[priorIndex] = {
			...action,
			collectionId: action.collectionId !== undefined ? action.collectionId : prior.collectionId,
			labelIds: action.labelIds !== undefined ? action.labelIds : prior.labelIds,
		};
	}
	writePlacementMetadataQueue(action.userId, existing);
	void requestPwaBackgroundSync();
}

export function removePendingPlacementMetadataAction(userId: string, placementId: string): void {
	if (!userId || !placementId) return;
	writePlacementMetadataQueue(userId, readPlacementMetadataQueue(userId).filter((item) => item.placementId !== placementId));
}

const pendingPlacementMetadataFlushes = new Map<string, Promise<void>>();

export async function flushPendingPlacementMetadataActions(userId: string): Promise<void> {
	if (!userId) return;
	const existing = pendingPlacementMetadataFlushes.get(userId);
	if (existing) {
		await existing;
		return;
	}
	const task = (async () => {
		const pending = readPlacementMetadataQueue(userId);
		for (const action of pending) {
			try {
				await updateSharedNotePlacementMetadata({
					placementId: action.placementId,
					collectionId: action.collectionId,
					labelIds: action.labelIds,
				});
				removePendingPlacementMetadataAction(userId, action.placementId);
			} catch {
				// Still unreachable — bail on the whole batch rather than plowing through
				// the rest out of order. Whatever triggers the next flush will pick up
				// right where this one gave up.
				break;
			}
		}
	})().finally(() => {
		if (pendingPlacementMetadataFlushes.get(userId) === task) {
			pendingPlacementMetadataFlushes.delete(userId);
		}
	});
	pendingPlacementMetadataFlushes.set(userId, task);
	await task;
}

// An attached drawing lives in its own Yjs room, and that room's access is gated by its
// OWN NoteCollaborator rows — it does not inherit anything from the note it hangs off.
// Those rows only ever got written by one fire-and-forget POST at drawing-save time, so
// attaching a drawing while offline dropped the grant on the floor and never looked back:
// the drawing's content synced later like everything else (CRDT, durable, fine), but every
// collaborator's websocket to the drawing room got slammed shut with a 1008, their doc
// stayed empty, and their note card fell back to the generic placeholder until somebody
// opened the drawing and accidentally re-granted themselves access. Same shape as the
// placement-metadata queue above: a server-side row, not CRDT state, therefore its own
// honest-to-god queue.
export type PendingAttachedDrawingAccessAction = {
	id: string;
	userId: string;
	parentDocId: string;
	drawingDocId: string;
	createdAt: string;
};

const ATTACHED_DRAWING_ACCESS_QUEUE_PREFIX = 'freemannotes.attachedDrawingAccessQueue.v1:';

function attachedDrawingAccessQueueKey(userId: string): string {
	return `${ATTACHED_DRAWING_ACCESS_QUEUE_PREFIX}${String(userId || '').trim()}`;
}

function readAttachedDrawingAccessQueue(userId: string): PendingAttachedDrawingAccessAction[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(attachedDrawingAccessQueueKey(userId));
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((item): item is PendingAttachedDrawingAccessAction => Boolean(
			item && typeof item === 'object' && item.parentDocId && item.drawingDocId
		));
	} catch {
		return [];
	}
}

function writeAttachedDrawingAccessQueue(userId: string, actions: readonly PendingAttachedDrawingAccessAction[]): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(attachedDrawingAccessQueueKey(userId), JSON.stringify(actions));
	} catch {
		// Ignore persistent queue write failures.
	}
}

export function readPendingAttachedDrawingAccessActions(userId: string): PendingAttachedDrawingAccessAction[] {
	return readAttachedDrawingAccessQueue(userId);
}

export function queueAttachedDrawingAccessAction(action: PendingAttachedDrawingAccessAction): void {
	if (!action.userId || !action.parentDocId || !action.drawingDocId) return;
	const existing = readAttachedDrawingAccessQueue(action.userId);
	// The call is idempotent server-side (it upserts, and skips the upsert entirely when the
	// rows already match), so one entry per parent+drawing pair is all we ever need.
	if (existing.some((item) => item.parentDocId === action.parentDocId && item.drawingDocId === action.drawingDocId)) {
		return;
	}
	existing.push(action);
	writeAttachedDrawingAccessQueue(action.userId, existing);
	void requestPwaBackgroundSync();
}

export function removePendingAttachedDrawingAccessAction(userId: string, parentDocId: string, drawingDocId: string): void {
	if (!userId || !parentDocId || !drawingDocId) return;
	writeAttachedDrawingAccessQueue(
		userId,
		readAttachedDrawingAccessQueue(userId).filter(
			(item) => !(item.parentDocId === parentDocId && item.drawingDocId === drawingDocId)
		)
	);
}

const pendingAttachedDrawingAccessFlushes = new Map<string, Promise<void>>();

export async function flushPendingAttachedDrawingAccessActions(userId: string): Promise<void> {
	if (!userId) return;
	const existing = pendingAttachedDrawingAccessFlushes.get(userId);
	if (existing) {
		await existing;
		return;
	}
	const task = (async () => {
		const pending = readAttachedDrawingAccessQueue(userId);
		for (const action of pending) {
			try {
				await requestSyncAttachedDrawingCollaborators({
					parentDocId: action.parentDocId,
					drawingDocId: action.drawingDocId,
				});
				removePendingAttachedDrawingAccessAction(userId, action.parentDocId, action.drawingDocId);
			} catch (error) {
				// A 403/404 means the parent note is gone or we are not allowed to speak for it
				// any more. Retrying that forever would just be a permanent entry in the queue
				// re-failing on every reconnect, so drop it and move on.
				if (isMissingAccessError(error)) {
					removePendingAttachedDrawingAccessAction(userId, action.parentDocId, action.drawingDocId);
					continue;
				}
				// Still unreachable — leave the rest queued for whatever triggers the next flush.
				break;
			}
		}
	})().finally(() => {
		if (pendingAttachedDrawingAccessFlushes.get(userId) === task) {
			pendingAttachedDrawingAccessFlushes.delete(userId);
		}
	});
	pendingAttachedDrawingAccessFlushes.set(userId, task);
	await task;
}

export async function declineNoteShareInvitation(invitationId: string): Promise<{ invitation: NoteShareInvitation }> {
	return fetchJson(`/api/note-shares/invitations/${encodeURIComponent(invitationId)}/decline`, {
		method: 'POST',
		body: JSON.stringify({}),
	}, NOTE_SHARE_MUTATION_TIMEOUT_MS);
}

export async function cancelNoteShareInvitation(args: { userId?: string | null; docId: string; invitationId: string }): Promise<{ invitation?: NoteShareInvitation; invitationId: string; localOnly: boolean }> {
	const invitationId = String(args.invitationId || '').trim();
	if (!invitationId) throw new Error('Missing invitation data');
	if (invitationId.startsWith('queued:')) {
		await removePendingCollaboratorAction(invitationId.slice('queued:'.length));
		return { invitationId, localOnly: true };
	}
	if (isOffline()) {
		throw new Error('Pending invite cancellation requires an online connection');
	}
	const result = await requestCancelNoteShareInvitation(invitationId);
	return { invitation: result.invitation, invitationId, localOnly: false };
}

export async function revokeNoteShareCollaborator(collaboratorId: string): Promise<{ ok: true; collaboratorId: string }> {
	return requestRevokeNoteShareCollaborator(collaboratorId);
}

export async function updateNoteShareCollaboratorRole(collaboratorId: string, role: NoteShareRole): Promise<{ collaborator: NoteShareCollaborator }> {
	return requestUpdateNoteShareCollaboratorRole(collaboratorId, role);
}

export async function syncAttachedDrawingCollaborators(args: { parentDocId: string; drawingDocId: string }): Promise<{ ok: true; collaboratorCount: number }> {
	const parentDocId = String(args.parentDocId || '').trim();
	const drawingDocId = String(args.drawingDocId || '').trim();
	if (!parentDocId || !drawingDocId) {
		return { ok: true, collaboratorCount: 0 };
	}
	return requestSyncAttachedDrawingCollaborators({ parentDocId, drawingDocId });
}

export async function readCachedNoteShareCollaborators(userId: string, docId: string): Promise<NoteShareCollaboratorSnapshot | null> {
	return readCachedCollaboratorSnapshot(userId, docId) as Promise<NoteShareCollaboratorSnapshot | null>;
}

export async function readPendingCollaboratorActions(userId: string, docId?: string): Promise<readonly PendingCollaboratorAction[]> {
	return readPendingCollaboratorQueue(userId, docId);
}

export async function moveCachedNoteShareCollaborators(userId: string, sourceDocId: string, targetDocId: string): Promise<void> {
	await moveCachedCollaboratorData(userId, sourceDocId, targetDocId);
}

export async function clearPendingCollaboratorActions(userId: string, docId: string): Promise<void> {
	await clearPendingCollaboratorActionsForDoc(userId, docId);
}

export async function syncNoteShareCollaborators(userId: string, docId: string, opts?: { suppressError?: boolean }): Promise<NoteShareCollaboratorSnapshot | null> {
	if (!userId || !docId) return null;
	try {
		const snapshot = await requestNoteShareCollaborators(docId);
		await cacheCollaboratorSnapshot({ userId, docId, snapshot: toCachedCollaboratorSnapshot(snapshot) });
		return (await readCachedCollaboratorSnapshot(userId, docId)) as NoteShareCollaboratorSnapshot | null;
	} catch (error) {
		if (isMissingAccessError(error)) {
			await clearCollaboratorSnapshot(userId, docId);
			return null;
		}
		if (opts?.suppressError) {
			return (await readCachedCollaboratorSnapshot(userId, docId)) as NoteShareCollaboratorSnapshot | null;
		}
		throw error;
	}
}

export async function queueNoteShareCollaboratorInviteAction(args: { userId: string; docId: string; identifier: string; role: NoteShareRole }): Promise<void> {
	// Nothing is queued that could only ever be refused.
	refuseSharingIfEncrypted('note', args.docId);
	await enqueuePendingCollaboratorAction({
		id: createActionId('note-share-invite'),
		userId: args.userId,
		docId: args.docId,
		kind: 'invite',
		identifier: args.identifier.trim(),
		collaboratorId: null,
		collaboratorUserId: null,
		role: normalizeRole(args.role),
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
}

export async function queueNoteShareCollaboratorRevokeAction(args: { userId: string; docId: string; collaboratorId: string; collaboratorUserId?: string | null }): Promise<void> {
	await enqueuePendingCollaboratorAction({
		id: createActionId('note-share-revoke'),
		userId: args.userId,
		docId: args.docId,
		kind: 'revoke',
		identifier: null,
		collaboratorId: args.collaboratorId,
		collaboratorUserId: args.collaboratorUserId ?? null,
		role: null,
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
}

export async function queueNoteShareCollaboratorRoleAction(args: { userId: string; docId: string; collaboratorId: string; collaboratorUserId?: string | null; role: NoteShareRole }): Promise<void> {
	await enqueuePendingCollaboratorAction({
		id: createActionId('note-share-role'),
		userId: args.userId,
		docId: args.docId,
		kind: 'update-role',
		identifier: null,
		collaboratorId: args.collaboratorId,
		collaboratorUserId: args.collaboratorUserId ?? null,
		role: normalizeRole(args.role),
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
}

/**
 * The server answered a queued sharing change with an error. True when that answer is final, so the
 * change stops being sent; whoever made it is told, unless what they wanted is how things are now.
 * False means it may still work later.
 */
function isSharingChangeSettled(action: PendingCollaboratorAction, error: unknown): boolean {
	if (isSharingRefusal(error)) {
		announceDroppedSharingChange({ reason: 'not-allowed' });
		return true;
	}
	// Queued before this device knew the note's workspace was encrypted.
	if (isEncryptedSharingRefusal(error)) {
		announceDroppedSharingChange({ reason: 'encrypted' });
		return true;
	}
	const status = (error as HttpError).status;
	if (action.kind !== 'invite') return status === 403 || status === 404;
	if (isPersonNotFound(error)) {
		announceDroppedSharingChange({ reason: 'person-not-found', name: action.identifier ?? '' });
		return true;
	}
	// Also a 409, but nothing like "already on the note": whoever typed the name has to say who.
	if (isPersonAmbiguous(error)) {
		announceDroppedSharingChange({ reason: 'person-ambiguous', name: action.identifier ?? '' });
		return true;
	}
	// 409: they're on the note already. 400: it's your own name. Nothing left to do either way.
	return status === 400 || status === 409;
}

export async function flushPendingCollaboratorActions(userId: string): Promise<void> {
	if (!userId || isOffline()) return;
	const existing = pendingCollaboratorFlushes.get(userId);
	if (existing) {
		await existing;
		return;
	}
	const task = (async () => {
		// Replay the collaborator queue in order so invite/revoke/role changes reach
		// the server deterministically, then refresh any touched docs from the source
		// of truth to collapse queued placeholders back into canonical state.
		const pending = await readPendingCollaboratorQueue(userId);
		const touchedDocIds = new Set<string>();
		// Notes with a change that has to wait. What was done to them after it waits as well, to
		// keep the order, but other notes don't: a "remove Bob" must not sit here because an
		// invitation to some other note can't go out yet.
		const waitingDocIds = new Set<string>();

		for (const action of pending) {
			if (waitingDocIds.has(action.docId)) continue;
			// Notes still awaiting Save hold their queued invites here rather than
			// letting them go out — see pendingCollaboratorInviteHold.ts. Leave them
			// queued (don't remove, don't send) until the doc is released.
			if (isCollaboratorInvitesHeldForDoc(action.docId)) continue;
			try {
				if (action.kind === 'invite') {
					if (!action.identifier || !action.role) continue;
					await requestCreateNoteShareInvitation({
						docId: action.docId,
						identifier: action.identifier,
						role: normalizeRole(action.role),
					});
				} else if (action.kind === 'revoke') {
					if (!action.collaboratorId) continue;
					await requestRevokeNoteShareCollaborator(action.collaboratorId);
				} else if (action.kind === 'update-role') {
					if (!action.collaboratorId || !action.role) continue;
					await requestUpdateNoteShareCollaboratorRole(action.collaboratorId, normalizeRole(action.role));
				}
				touchedDocIds.add(action.docId);
				await removePendingCollaboratorAction(action.id);
			} catch (error) {
				// Not an answer about this change: we couldn't get through, or we're signed out.
				if (isNetworkUnavailableError(error) || (error as HttpError).status === 401) break;
				if (!isSharingChangeSettled(action, error)) {
					waitingDocIds.add(action.docId);
					continue;
				}
				touchedDocIds.add(action.docId);
				await removePendingCollaboratorAction(action.id);
			}
		}

		for (const docId of touchedDocIds) {
			await syncNoteShareCollaborators(userId, docId, { suppressError: true });
		}
	})().finally(() => {
		if (pendingCollaboratorFlushes.get(userId) === task) {
			pendingCollaboratorFlushes.delete(userId);
		}
	});
	pendingCollaboratorFlushes.set(userId, task);
	await task;
}
