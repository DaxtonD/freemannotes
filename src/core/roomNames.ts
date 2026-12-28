// ─────────────────────────────────────────────────────────────────────────────
// A room always names its workspace: "<workspaceId>:<id>".
//
// One Yjs room here is one IndexedDB database on the device and one room on the server, all under
// that name. DocumentManager used to fall back to the bare id ("__notes_registry__") while the app
// didn't know its workspace yet, signing in or out. That gave every workspace ONE shared local copy
// of the note list, and the server filed a bare name under whichever workspace the sign-in cookie
// named at that moment. Open it once while the cookie said Personal and again while it said another
// workspace, and the shared copy carries Personal's whole list into the other room and back. The
// server now refuses bare names and refuses a list that holds another list's entries
// (server/roomAccess.js, server/registryCrossover.js); these are the device's half.
// ─────────────────────────────────────────────────────────────────────────────

export const REGISTRY_ROOM_IDS: readonly string[] = Object.freeze([
	'__notes_registry__',
	'__labels_registry__',
	'__collections_registry__',
]);

/** Why the server closes a list's socket when the list holds another workspace's entries. */
export const LIST_REFUSED_CLOSE_REASON = 'list-from-another-workspace';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a room name that says which workspace it is in. An aliased room is a full name too. */
export function namesAWorkspace(roomName: string): boolean {
	return typeof roomName === 'string' && roomName.indexOf(':') > 0;
}

/**
 * A local database left behind by a room opened without its workspace: one of the three lists
 * under its bare name, or a bare note id. The app's own stores are named "freemannotes.*" and a
 * room's database carries its workspace, so neither matches.
 */
export function isUnscopedRoomName(name: string): boolean {
	if (typeof name !== 'string' || name.length === 0) return false;
	return REGISTRY_ROOM_IDS.includes(name) || UUID_PATTERN.test(name);
}
