// The encrypted workspaces Start over locked (plan decision 63, server/e2eeStartOver.js), as the
// server last listed them, so the locked panel and Preferences > Encryption can say so straight away
// and without a connection.
//
// A locked workspace is read-only on the server for everyone, its owner too, and the relay drops
// whatever a read-only room is sent (EncryptedRelayProvider). So the panel shows on every device,
// one still holding the old keys included, rather than let someone type notes that would never be
// kept. This list only says when to show it: the server is what refuses the writes.
//
// Which way a stale list fails: "locked" when it isn't shows the panel until the next answer (nothing
// lost); "not locked" when it is lets edits be typed that wait on this device until the workspace is
// opened again with the old phrase, and go then. Only ids, the archive each is under and when: no
// keys, no kit. Forgotten on a sign-out the server confirmed, with the other caches.

import { createArchiveApi } from './pairingApi';
import type { ArchiveListing } from './oldPhrase';

export type LockedHere = { archiveId: string; archivedAt: string };
export type KnownLocked = {
	/** Whether the person has encryption keys on the server now (set up afresh since, or never started over). */
	currentIdentity: boolean;
	/** Locked workspace id (lower case) → the archive it's under. */
	workspaces: Record<string, LockedHere>;
};

const CHANGED_EVENT = 'freemannotes:locked-workspaces-changed';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cacheKey(userId: string): string {
	return `freemannotes.lockedWorkspaces.v1:${userId}`;
}

/** What was last known, or null if this device has never been told. */
export function readLockedWorkspaces(userId: string): KnownLocked | null {
	try {
		const raw = JSON.parse(window.localStorage.getItem(cacheKey(userId)) || 'null') as Partial<KnownLocked> | null;
		if (!raw || typeof raw !== 'object') return null;
		const workspaces: Record<string, LockedHere> = {};
		for (const [id, entry] of Object.entries(raw.workspaces && typeof raw.workspaces === 'object' ? raw.workspaces : {})) {
			if (!UUID.test(id) || !entry || typeof entry.archiveId !== 'string' || typeof entry.archivedAt !== 'string') continue;
			workspaces[id] = { archiveId: entry.archiveId, archivedAt: entry.archivedAt };
		}
		return { currentIdentity: raw.currentIdentity === true, workspaces };
	} catch {
		return null;
	}
}

/** The server's answer, kept for the screens (and announced). */
export function writeLockedWorkspaces(userId: string, listing: ArchiveListing): KnownLocked {
	const known: KnownLocked = { currentIdentity: listing.currentIdentity, workspaces: {} };
	for (const archive of listing.archives) {
		for (const workspace of archive.workspaces) {
			const id = String(workspace.workspaceId || '').toLowerCase();
			if (UUID.test(id)) known.workspaces[id] = { archiveId: archive.id, archivedAt: archive.archivedAt };
		}
	}
	writeKnown(userId, known);
	return known;
}

/**
 * These workspaces aren't locked any more: the server said so in answer to opening them. Taken off
 * straight away, so the panel goes even if asking the server for the whole list then fails.
 */
export function markUnlocked(userId: string, workspaceIds: readonly string[], currentIdentity: boolean): void {
	const known = readLockedWorkspaces(userId) ?? { currentIdentity, workspaces: {} };
	const workspaces = { ...known.workspaces };
	for (const id of workspaceIds) delete workspaces[String(id).toLowerCase()];
	writeKnown(userId, { currentIdentity, workspaces });
}

function writeKnown(userId: string, known: KnownLocked): void {
	try {
		window.localStorage.setItem(cacheKey(userId), JSON.stringify(known));
	} catch {
		// Storage full or blocked: the screens ask the server again next time.
	}
	window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { userId } }));
}

export function forgetLockedWorkspaces(userId: string): void {
	try {
		window.localStorage.removeItem(cacheKey(userId));
	} catch {
		// Nothing to forget.
	}
}

export function onLockedWorkspacesChanged(listener: (userId: string) => void): () => void {
	const handler = (event: Event) => listener(String((event as CustomEvent<{ userId: string }>).detail?.userId ?? ''));
	window.addEventListener(CHANGED_EVENT, handler);
	return () => window.removeEventListener(CHANGED_EVENT, handler);
}

/** Asks the server what's locked; the answer lands in the cache (and its event). Throws offline. */
export async function refreshLockedWorkspaces(userId: string): Promise<KnownLocked> {
	return writeLockedWorkspaces(userId, await createArchiveApi().listArchives());
}
