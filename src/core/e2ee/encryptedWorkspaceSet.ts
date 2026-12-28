// Which of the signed-in person's workspaces this device knows to be encrypted, kept on the device.
//
// The app used to learn that only from the server's workspace list, every start. So a server that
// was lying, or broken, or taken over, could say "not encrypted" about a workspace this device holds
// keys and notes for, and the device would open its rooms over /yjs: y-websocket hands the whole note
// to the other end the moment it connects, in plain text. Also any photo, document or link the
// person added next. Three separate reviewers found that one.
//
// So the answer lives here, and it only ever grows. A workspace can't stop being encrypted: once
// this device has heard it is, from any source, that is final. Sources:
//   - the server's list saying encrypted (a "yes" is always believed: it's the safe direction)
//   - this device creating an encrypted workspace
//   - /yjs refusing a room with 1008 'encrypted-room'
//   - this device holding a workspace key for it
// A later "no" from the server for one of these is ignored, with a warning in the console.
//
// The one thing that takes entries away is a sign-out the person chose, which takes those
// workspaces off the device altogether (signOutHere.ts). The list is per person, kept under
// freemannotes.encryptedWorkspaces.v1:<userId>; only the signed-in person's is loaded.

const STORAGE_PREFIX = 'freemannotes.encryptedWorkspaces.v1:';

let owner: string | null = null;
let known = new Set<string>();
const listeners = new Set<() => void>();
let storageListening = false;

function storage(): Storage | null {
	try {
		return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
	} catch {
		return null;
	}
}

function normalize(id: unknown): string {
	return String(id ?? '').trim().toLowerCase();
}

function storageKey(userId: string): string {
	return `${STORAGE_PREFIX}${userId}`;
}

function readStored(userId: string): Set<string> {
	const result = new Set<string>();
	const local = storage();
	if (!local) return result;
	try {
		const parsed: unknown = JSON.parse(local.getItem(storageKey(userId)) || '[]');
		if (Array.isArray(parsed)) {
			for (const entry of parsed) {
				const id = normalize(entry);
				if (id) result.add(id);
			}
		}
	} catch {
		// Unreadable: start from what memory has. Writing it back below repairs the entry.
	}
	return result;
}

function writeStored(userId: string, ids: ReadonlySet<string>): void {
	const local = storage();
	if (!local) return;
	try {
		local.setItem(storageKey(userId), JSON.stringify([...ids].sort()));
	} catch {
		// Storage full or refused. Memory still holds the answer for this page, which is what
		// decides where rooms connect; the next start learns it again from its sources.
	}
}

function notify(): void {
	for (const listener of [...listeners]) {
		try {
			listener();
		} catch (error) {
			console.warn('[e2ee] a listener for the encrypted workspace list failed', error);
		}
	}
}

// Another tab learned one: take it too. A union, never a replacement, so another tab's sign-out
// can't shrink this one's list while it's still signed in.
function listenToOtherTabs(): void {
	if (storageListening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
	storageListening = true;
	window.addEventListener('storage', (event: StorageEvent) => {
		if (!owner || event.key !== storageKey(owner)) return;
		let added = false;
		for (const id of readStored(owner)) {
			if (known.has(id)) continue;
			known.add(id);
			added = true;
		}
		if (added) notify();
	});
}

/**
 * Whose list is loaded: the signed-in person, or null when nobody is. Called by the app as soon as
 * it knows, the first render included, before any room is asked for.
 */
export function setEncryptedWorkspaceOwner(userId: string | null | undefined): void {
	const next = String(userId ?? '').trim() || null;
	if (next === owner) return;
	owner = next;
	known = next ? readStored(next) : new Set();
	listenToOtherTabs();
	notify();
}

/** The person whose list is loaded, if anyone's. */
export function encryptedWorkspaceOwner(): string | null {
	return owner;
}

/**
 * These workspaces are encrypted. Adds to the list (of `userId`, or the signed-in person), never
 * removes. Returns the ids that are new to it.
 */
export function rememberEncryptedWorkspaces(workspaceIds: Iterable<string>, userId?: string | null): string[] {
	const target = String(userId ?? owner ?? '').trim();
	if (!target) return [];
	const incoming = new Set<string>();
	for (const id of workspaceIds) {
		const normalized = normalize(id);
		if (normalized) incoming.add(normalized);
	}
	if (incoming.size === 0) return [];
	// Read what's stored first: another tab may have added to it since this one loaded.
	const stored = readStored(target);
	const storedBefore = stored.size;
	const loaded = target === owner;
	const added: string[] = [];
	for (const id of incoming) {
		if (!(loaded ? known : stored).has(id)) added.push(id);
		stored.add(id);
		if (loaded) known.add(id);
	}
	// Memory may hold some that an earlier write failed to keep.
	if (loaded) for (const id of known) stored.add(id);
	if (stored.size !== storedBefore) writeStored(target, stored);
	if (added.length > 0 && loaded) notify();
	return added;
}

/**
 * Whether this device knows the workspace to be encrypted: for the signed-in person, or for
 * `userId` when a cache keyed by person asks about someone else's.
 */
export function isEncryptedWorkspaceHere(workspaceId: string | null | undefined, userId?: string | null): boolean {
	const id = normalize(workspaceId);
	if (!id) return false;
	const target = String(userId ?? '').trim();
	if (!target || target === owner) return known.has(id);
	return readStored(target).has(id);
}

/**
 * Whether a note's room ("<workspaceId>:<noteId>", the docId everywhere in the app) is in one of
 * them. Markup rooms ("markup:<versionId>") belong to a document version, never to a workspace.
 */
export function isEncryptedDocHere(docId: string | null | undefined): boolean {
	const value = String(docId ?? '').trim();
	const colon = value.indexOf(':');
	if (colon <= 0) return false;
	return isEncryptedWorkspaceHere(value.slice(0, colon));
}

/**
 * Thrown by the upload and link-preview requests for a note in an encrypted workspace. Photos,
 * documents and link previews would go to the server as they are, readable, so they aren't sent at
 * all until they can be encrypted too (plan phase 7). The server refuses them as well (409,
 * WORKSPACE_ENCRYPTED); this stops them before they leave the device.
 */
export class EncryptedNoteContentError extends Error {
	readonly code = 'WORKSPACE_ENCRYPTED';
	constructor(public readonly docId: string) {
		super('This note is in an end-to-end encrypted workspace, so photos, documents and link previews can\u2019t be added to it yet.');
		this.name = 'EncryptedNoteContentError';
	}
}

/** For the requests that would send a note's photos, documents or links to the server. */
export function refuseIfEncryptedDoc(docId: string | null | undefined): void {
	if (isEncryptedDocHere(docId)) throw new EncryptedNoteContentError(String(docId));
}

/** Every workspace on the list (the signed-in person's, or `userId`'s), lower-case. */
export function encryptedWorkspacesHere(userId?: string | null): string[] {
	const target = String(userId ?? '').trim();
	if (!target || target === owner) return [...known].sort();
	return [...readStored(target)].sort();
}

/**
 * A chosen sign-out has taken these workspaces off the device: they come off the list too. Nothing
 * else may call this, and nothing on the server can cause it.
 */
export function forgetEncryptedWorkspacesHere(userId: string, workspaceIds: Iterable<string>): void {
	const target = String(userId || '').trim();
	if (!target) return;
	const gone = new Set<string>();
	for (const id of workspaceIds) {
		const normalized = normalize(id);
		if (normalized) gone.add(normalized);
	}
	if (gone.size === 0) return;
	const stored = readStored(target);
	for (const id of gone) stored.delete(id);
	const local = storage();
	try {
		if (stored.size === 0) local?.removeItem(storageKey(target));
		else writeStored(target, stored);
	} catch {
		// Nothing more to do: a stale entry only ever errs towards "encrypted".
	}
	if (target === owner) {
		let removed = false;
		for (const id of gone) removed = known.delete(id) || removed;
		if (removed) notify();
	}
}

/** Called whenever the list changes. Returns the way to stop. */
export function onEncryptedWorkspacesChanged(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * The server's word on one workspace, against the device's. Encrypted if either says so; a server
 * "no" for a workspace this device knows is encrypted is noted in the console and changes nothing.
 * Learning a "yes" adds it to the list.
 */
export function encryptedPerDevice(workspaceId: string, serverSaysEncrypted: boolean): boolean {
	if (serverSaysEncrypted) {
		rememberEncryptedWorkspaces([workspaceId]);
		return true;
	}
	if (isEncryptedWorkspaceHere(workspaceId)) {
		const id = normalize(workspaceId);
		if (!warnedDowngrades.has(id)) {
			warnedDowngrades.add(id);
			console.warn(`[e2ee] the server lists workspace ${id} as not encrypted, but this device knows it is. It stays encrypted here.`);
		}
		return true;
	}
	return false;
}

// Once per workspace per page: the list is mapped on every refresh.
const warnedDowngrades = new Set<string>();

/** Tests only: forget whose list is loaded and every listener. */
export function resetEncryptedWorkspaceSetForTests(): void {
	owner = null;
	known = new Set();
	listeners.clear();
	warnedDowngrades.clear();
}
