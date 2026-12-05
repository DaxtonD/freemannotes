// Which workspaces this person used most recently, on this device.
//
// Feeds the + button's workspace row and the recent rows at the bottom of the phone sidebar, which
// put the workspace you were just in one tap away so flipping between two works like alt-tab.
//
// Per device, not per account, on purpose: what you reach for on your phone and what you have open
// on a desktop are different habits, and a list that jumps around because of something you did on
// another machine is worse than one that's slightly stale. It also means no server and nothing to
// sync, so it works offline and is there on the very first paint.
//
// Written at the moment the active workspace changes (App's effect on authWorkspaceId), which
// covers every way of switching: the sidebar, the + row, Bubble view, an invite link.

const KEY_PREFIX = 'freemannotes.workspaceRecency.v1:';
// Far more than anyone has workspaces; only here so a pathological list can't grow forever.
const MAX_ENTRIES = 50;

function storageKey(userId: string, deviceId: string): string {
	return `${KEY_PREFIX}${userId}::${deviceId}`;
}

function getStorage(): Storage | null {
	try {
		if (typeof window === 'undefined' || !window.localStorage) return null;
		return window.localStorage;
	} catch {
		return null;
	}
}

/** Workspace ids, most recent first. Empty when nothing is stored or storage is unavailable. */
export function readWorkspaceRecency(userId: string | null | undefined, deviceId: string | null | undefined): string[] {
	if (!userId || !deviceId) return [];
	const storage = getStorage();
	if (!storage) return [];
	try {
		const parsed = JSON.parse(storage.getItem(storageKey(userId, deviceId)) || '[]');
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, MAX_ENTRIES);
	} catch {
		return [];
	}
}

/** Move `workspaceId` to the front, save, and return the new list. */
export function recordWorkspaceVisit(
	userId: string | null | undefined,
	deviceId: string | null | undefined,
	workspaceId: string | null | undefined
): string[] {
	const current = readWorkspaceRecency(userId, deviceId);
	if (!userId || !deviceId || !workspaceId) return current;
	if (current[0] === workspaceId) return current;
	const next = [workspaceId, ...current.filter((id) => id !== workspaceId)].slice(0, MAX_ENTRIES);
	const storage = getStorage();
	if (storage) {
		try {
			storage.setItem(storageKey(userId, deviceId), JSON.stringify(next));
		} catch {
			// Storage full or blocked: the in-memory order still works for this session.
		}
	}
	return next;
}

/**
 * Order workspaces for the quick switchers: the current one first, then the rest by how recently
 * they were used here, then any never used on this device, in the order they were given.
 * Workspaces in `recency` that no longer exist (left, deleted) are simply dropped.
 */
export function orderWorkspacesByRecency<T extends { id: string }>(
	workspaces: readonly T[],
	recency: readonly string[],
	currentWorkspaceId: string | null | undefined
): T[] {
	const rank = new Map<string, number>();
	recency.forEach((id, index) => {
		if (!rank.has(id)) rank.set(id, index);
	});
	const listed = workspaces.map((workspace, index) => ({ workspace, index }));
	listed.sort((a, b) => {
		const aCurrent = a.workspace.id === currentWorkspaceId;
		const bCurrent = b.workspace.id === currentWorkspaceId;
		if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
		const aRank = rank.get(a.workspace.id);
		const bRank = rank.get(b.workspace.id);
		if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
		if (aRank !== undefined) return -1;
		if (bRank !== undefined) return 1;
		return a.index - b.index;
	});
	return listed.map((entry) => entry.workspace);
}
