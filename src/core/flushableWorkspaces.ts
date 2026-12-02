import { readCachedWorkspaceSnapshot } from './workspaceMetadataStore';
import {
	isWorkspaceOfflineEditTrackingInitialised,
	markWorkspaceOfflineEditTrackingInitialised,
	readWorkspacesWithOfflineEdits,
} from './workspaceOfflineEditMarkers';

// Moved out of App.tsx unchanged.

/**
 * Workspaces that have local IndexedDB data AND that this user still actually belongs to.
 *
 * `discoverLocalWorkspaceIds()` reports a workspace for every room this device has ever cached,
 * including ones the user has since left, been removed from, or deleted — the note data stays
 * resident on disk afterwards. The reconnect flush loop would then activate those on the server
 * every single time, get a 403/404 every single time, and never stop, because nothing prunes them.
 * Intersecting with the cached workspace list is the guard CLAUDE.md already prescribes for this;
 * it just was not applied on this path.
 *
 * Both fallbacks matter and they fail in opposite directions:
 *
 *  - no scan results: `indexedDB.databases()` is not implemented everywhere (Firefox, Safari), so
 *    an empty scan means "cannot tell", not "nothing cached". Use the cached list instead.
 *
 *  - no cached list: a cold device, cleared site data, or a first run while offline all leave the
 *    workspace cache empty. Filtering against an empty set would drop EVERY workspace and quietly
 *    strand the user's offline edits with no flush and no error — far worse than the wasted
 *    activate call this function exists to avoid. So when we have nothing to check against, we
 *    trust the scan and accept the noise.
 */
export async function resolveFlushableWorkspaceIds(
	manager: { discoverLocalWorkspaceIds: () => Promise<string[]> },
	userId: string,
	deviceId: string,
): Promise<string[]> {
	const scanned = await manager.discoverLocalWorkspaceIds();
	const snapshot = await readCachedWorkspaceSnapshot(userId, deviceId);
	const known = new Set(snapshot.workspaces.map((w) => w.id));
	const present = scanned.length === 0
		? Array.from(known)
		: known.size === 0
			? scanned
			: scanned.filter((id) => known.has(id));

	// Having local data is not the same as owing the server anything, and the difference is
	// most of the app's startup time. Each workspace returned here costs a POST /activate plus
	// a flush that opens an IndexedDB provider AND a WebSocket for every room in it and waits
	// up to five seconds — all sequentially, all with the active workspace's own sync held off.
	// Measured on a phone over Cloudflare: 23 s before the first note socket was allowed to
	// start connecting, ~15 s of it this, while the grid sat there showing cached content and
	// looking perfectly settled. Desktop: 10.5 s.
	//
	// So flush only the workspaces that have actually recorded an offline edit. The markers are
	// written by DocumentManager the moment a local edit lands on a room with no live
	// connection, which is exactly the condition this flush exists to rescue.
	if (!isWorkspaceOfflineEditTrackingInitialised()) {
		// First boot after this shipped: nobody has written a marker yet, so an empty set is
		// indistinguishable from "nothing to send". Do it the old way once, then trust markers.
		markWorkspaceOfflineEditTrackingInitialised();
		return present;
	}
	const owing = new Set(readWorkspacesWithOfflineEdits());
	return present.filter((id) => owing.has(id));
}
