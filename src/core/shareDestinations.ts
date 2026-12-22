// The notes you last shared something into, newest first, so the "Save to" screen can offer them as
// one tap each. Per user, on this device: what one phone shares into is its own business, and it has
// to work offline, which rules out asking the server.
//
// The title and type are kept with each entry because the note may live in a workspace this device
// hasn't loaded, and the screen draws the row before anything else is read. They're refreshed every
// time the note is shared into again. A stale title is a small thing; a row that can't be drawn
// until a network round trip is not.

export type ShareDestinationType = 'text' | 'checklist' | 'drawing';

export type ShareDestination = {
	/** The note's Yjs room: what uploads are queued against and what identifies the note. */
	docId: string;
	/** What the grid opens it by (a shared note's `shared-placement:` alias, or its own id). */
	openNoteId: string;
	/** The workspace to be in to open it. */
	openWorkspaceId: string;
	title: string;
	type: ShareDestinationType;
	/** 'shared' for a note somebody shared with you, which opens inside a shared folder. */
	groupKind: 'workspace' | 'shared' | 'shared-workspace';
	folderName: string | null;
	/** When it was last shared into (epoch ms). */
	at: number;
};

const KEY_PREFIX = 'freemannotes.shareDestinations.v1:';
/** Kept: more than the screen shows, so one that turns out to be gone leaves others to fill in. */
const MAX_KEPT = 8;

function storageKey(userId: string): string {
	return `${KEY_PREFIX}${userId}`;
}

function asType(value: unknown): ShareDestinationType {
	return value === 'checklist' || value === 'drawing' ? value : 'text';
}

function asGroupKind(value: unknown): ShareDestination['groupKind'] {
	return value === 'shared' || value === 'shared-workspace' ? value : 'workspace';
}

function sanitize(value: unknown): ShareDestination | null {
	if (!value || typeof value !== 'object') return null;
	const entry = value as Record<string, unknown>;
	const docId = typeof entry.docId === 'string' ? entry.docId.trim() : '';
	const openNoteId = typeof entry.openNoteId === 'string' ? entry.openNoteId.trim() : '';
	const openWorkspaceId = typeof entry.openWorkspaceId === 'string' ? entry.openWorkspaceId.trim() : '';
	if (!docId || !openNoteId || !openWorkspaceId) return null;
	return {
		docId,
		openNoteId,
		openWorkspaceId,
		title: typeof entry.title === 'string' ? entry.title : '',
		type: asType(entry.type),
		groupKind: asGroupKind(entry.groupKind),
		folderName: typeof entry.folderName === 'string' && entry.folderName ? entry.folderName : null,
		at: Number.isFinite(Number(entry.at)) ? Number(entry.at) : 0,
	};
}

function storage(): Storage | null {
	try {
		return typeof window !== 'undefined' ? window.localStorage : null;
	} catch {
		return null;
	}
}

/** Newest first. Empty when there's no user, no storage, or nothing kept yet. */
export function readShareDestinations(userId: string | null | undefined): ShareDestination[] {
	const store = storage();
	if (!store || !userId) return [];
	try {
		const parsed = JSON.parse(store.getItem(storageKey(userId)) || '[]');
		if (!Array.isArray(parsed)) return [];
		const seen = new Set<string>();
		const out: ShareDestination[] = [];
		for (const raw of parsed) {
			const entry = sanitize(raw);
			if (!entry || seen.has(entry.docId)) continue;
			seen.add(entry.docId);
			out.push(entry);
		}
		return out.sort((left, right) => right.at - left.at);
	} catch {
		return [];
	}
}

function write(userId: string, entries: readonly ShareDestination[]): void {
	const store = storage();
	if (!store) return;
	try {
		store.setItem(storageKey(userId), JSON.stringify(entries.slice(0, MAX_KEPT)));
	} catch {
		// Storage full: the list is a convenience, so losing an update is fine.
	}
}

/** Puts this note at the front (or moves it there, with its title and type refreshed). */
export function rememberShareDestination(userId: string | null | undefined, entry: Omit<ShareDestination, 'at'> & { at?: number }): void {
	if (!userId) return;
	const next = sanitize({ ...entry, at: entry.at ?? Date.now() });
	if (!next) return;
	write(userId, [next, ...readShareDestinations(userId).filter((existing) => existing.docId !== next.docId)]);
}

/** Drops a note that turned out to be gone (deleted, trashed, no longer shared with you). */
export function forgetShareDestination(userId: string | null | undefined, docId: string): void {
	if (!userId) return;
	const current = readShareDestinations(userId);
	const next = current.filter((entry) => entry.docId !== docId);
	if (next.length !== current.length) write(userId, next);
}
