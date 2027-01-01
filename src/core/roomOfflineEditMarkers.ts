/**
 * Which individual rooms are believed to hold local edits the server hasn't seen yet.
 *
 * This is the per-room twin of `workspaceOfflineEditMarkers.ts`, and it exists because of a
 * hole that opens the moment we stop giving every note its own WebSocket.
 *
 * The workspace-level marker is enough when every room in the active workspace is connected:
 * the workspace gets marked, its rooms all sync, the marker clears, and nothing is left
 * owing. Once sockets are only opened for notes you are actually looking at, that stops
 * holding. The active workspace's marker is cleared as soon as its registry syncs (see
 * `onSync` in DocumentManager), which can easily happen while a note you edited offline sits
 * off-screen with no socket and no prospect of one. Its edits would then live in IndexedDB
 * forever, invisible, until something incidentally opened that room — and "your edit is
 * still on the device, it just never left" is the worst kind of data bug: nothing is lost,
 * nothing is wrong on screen, and the other person simply never sees it.
 *
 * So: mark a room the moment a local edit lands on it with no live connection to push it,
 * clear it when the server confirms it actually holds those edits, and treat a marked room as
 * always worth a socket regardless of where it is on screen. The set is normally empty, and
 * anything in it is something we owe the server.
 *
 * "When the server confirms" used to be "when that room syncs", which was wrong in a way that
 * took a field incident to notice: the provider's `synced` event fires when the server answers
 * OUR request for ITS state, and says nothing about whether ours ever arrived. See
 * `syncConfirm.ts` — the clear now waits for a state vector that covers our own.
 *
 * Encrypted rooms are marked on EVERY local edit, connected or not, and cleared when the relay
 * acknowledges it (attack review M1, 2026-12-28). Signing out takes an encrypted workspace's notes
 * off the device, and the server can't rebuild one, so "the socket looked connected" isn't good
 * enough: an edit still in flight on a half-dead socket, or on a page closed before the
 * acknowledgement came back, would otherwise be deleted by a sign-out that saw no marker. Those
 * marks are QUIET (no breadcrumb): on a fast link it's one mark and one clear per keystroke, and the
 * 80-entry breadcrumb ring is for the offline trail, which they would wash out in a minute of typing.
 *
 * `initialised` is the upgrade guard, same reasoning as the workspace version. On the first
 * boot after this ships nobody has ever written a room marker, and "no markers" would be
 * indistinguishable from "nothing to send" — which would strand any edit made offline
 * *before* the feature existed behind a socket that now never opens. So an uninitialised
 * store means "connect everything, the old way", exactly once. One slow boot is a fair price
 * for not silently orphaning an edit during the upgrade.
 *
 * Room names are stored whole (`workspaceId:noteId`), so this needs no workspace scoping of
 * its own. Deliberately not keyed by user, for the same reason as the workspace version:
 * threading a userId into DocumentManager, which has no business knowing one. Cleared on
 * logout alongside the other device caches.
 */

import { recordSyncBreadcrumb } from './syncBreadcrumbs';

const STORAGE_KEY = 'freemannotes.roomOfflineEdits.v1';

type MarkerState = {
	initialised: boolean;
	roomNames: string[];
};

const EMPTY: MarkerState = { initialised: false, roomNames: [] };

// The handler that calls markRoomOfflineEdit runs on every local transaction, so a
// localStorage read per keystroke is not acceptable. Cache the parsed state and keep it in
// step with our own writes; nothing else in the app touches this key.
let cached: MarkerState | null = null;

// Rooms marked quietly this page (an encrypted edit sent while connected): their clear isn't
// recorded either. Memory only, on purpose: a quiet mark that survives a reload is no longer the
// routine case, so clearing it then is worth a breadcrumb.
const quietMarks = new Set<string>();

function read(): MarkerState {
	if (cached) return cached;
	if (typeof localStorage === 'undefined') return EMPTY;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) {
			cached = EMPTY;
			return cached;
		}
		const parsed = JSON.parse(raw) as Partial<MarkerState> | null;
		if (!parsed || typeof parsed !== 'object') {
			cached = EMPTY;
			return cached;
		}
		cached = {
			initialised: parsed.initialised === true,
			roomNames: Array.isArray(parsed.roomNames)
				? parsed.roomNames.filter((name): name is string => typeof name === 'string' && name.length > 0)
				: [],
		};
		return cached;
	} catch {
		cached = EMPTY;
		return cached;
	}
}

function write(state: MarkerState): void {
	cached = state;
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	} catch {
		// Best effort. Losing a marker costs a deferred sync, not data — the edits are still
		// in IndexedDB and go out the next time that room is opened. The in-memory cache above
		// still carries it for the rest of this session, which covers the common case of
		// storage being full rather than unavailable.
	}
}

/** True when the caller should fall back to connecting every room, the pre-laziness way. */
export function isRoomOfflineEditTrackingInitialised(): boolean {
	return read().initialised;
}

/** Called once a boot has connected everything, so later boots can trust the markers. */
export function markRoomOfflineEditTrackingInitialised(): void {
	const state = read();
	if (state.initialised) return;
	write({ ...state, initialised: true });
}

// Told when a room starts or stops owing the server edits (never per keystroke: only on a real
// change), for screens that list what hasn't been sent, such as signing out with encrypted workspaces.
const changeListeners = new Set<() => void>();

function announceChange(): void {
	for (const listener of changeListeners) {
		try {
			listener();
		} catch {
			// A screen's listener failing is no reason to stop the next one.
		}
	}
}

/** Calls `listener` whenever a room gains or loses its marker. Returns the way to stop. */
export function onRoomOfflineEditsChanged(listener: () => void): () => void {
	changeListeners.add(listener);
	return () => {
		changeListeners.delete(listener);
	};
}

export function readRoomsWithOfflineEdits(): string[] {
	return read().roomNames;
}

export function hasRoomOfflineEdit(roomName: string): boolean {
	const name = String(roomName || '').trim();
	if (!name) return false;
	return read().roomNames.includes(name);
}

/**
 * A local edit landed on this room with no live connection to push it, or (`quiet`) on an
 * encrypted room whose relay hasn't acknowledged it yet (see the note at the top).
 *
 * Called from DocumentManager's transaction handler, so it must stay cheap — it early-returns
 * on the common case of an already-marked room without touching storage at all.
 */
export function markRoomOfflineEdit(roomName: string, options?: { quiet?: boolean }): void {
	const name = String(roomName || '').trim();
	if (!name) return;
	const quiet = options?.quiet === true;
	const state = read();
	if (state.roomNames.includes(name)) {
		// Marked quietly while connected, and now edited offline as well: that's the offline trail
		// the breadcrumbs exist for, so from here on it's an ordinary mark.
		if (!quiet && quietMarks.delete(name)) recordSyncBreadcrumb('marker-set', { room: name, owing: state.roomNames.length, wasQuiet: true });
		return;
	}
	write({ initialised: state.initialised, roomNames: [...state.roomNames, name] });
	if (quiet) quietMarks.add(name);
	// Past the early-return, so this only fires on a real transition - never per keystroke.
	else recordSyncBreadcrumb('marker-set', { room: name, owing: state.roomNames.length + 1 });
	announceChange();
}

/**
 * Drop this room's marker.
 *
 * `reason` is recorded, not acted on. It exists because this used to be called on the
 * provider's `synced` event, which fires when the SERVER answers OUR state request - not when
 * the server receives ours. Those are two different, uncorrelated messages, and the protocol
 * has no acknowledgement at all, so "this room completed a sync" was evidence about the wrong
 * direction of transfer entirely. That is settled now: the only clear on the sync path is
 * `ws-confirmed`, which means the server sent us a state vector covering our own (see
 * `syncConfirm.ts`).
 *
 * The reason stays, because it is what makes the breadcrumb trail able to answer "we believed
 * we owed the server this room, and then stopped believing it - on what grounds?" As of now
 * `ws-confirmed` is the ONLY reason any single room's marker is dropped; the only other way one
 * goes away is `clearRoomOfflineEditMarkers()` wiping the lot on logout. A breadcrumb showing
 * some other reason means a new clear path appeared, and that is the thing to go and read.
 */
export function clearRoomOfflineEdit(roomName: string, reason?: string): void {
	const name = String(roomName || '').trim();
	if (!name) return;
	const state = read();
	if (!state.roomNames.includes(name)) return;
	const roomNames = state.roomNames.filter((candidate) => candidate !== name);
	write({ initialised: state.initialised, roomNames });
	// Only reached when a marker genuinely existed, so this records the interesting case -
	// "we believed we owed the server this room, and then stopped believing it". Not for a quiet
	// mark's clear: the relay acknowledging an edit it was sent while connected is routine.
	if (!quietMarks.delete(name)) recordSyncBreadcrumb('marker-cleared', { room: name, by: reason ?? 'unlabelled', stillOwing: roomNames.length });
	announceChange();
}

/** Must be called on logout — the next user on this device has no business seeing these. */
export function clearRoomOfflineEditMarkers(): void {
	cached = null;
	quietMarks.clear();
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// ignore
	}
}

/** Test seam. Drops the in-memory cache so a fresh read hits storage again. */
export function resetRoomOfflineEditMarkerCacheForTests(): void {
	cached = null;
	quietMarks.clear();
}
