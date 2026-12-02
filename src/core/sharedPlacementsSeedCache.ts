import type { SharedNotePlacement } from './noteShareApi';

// Synchronous localStorage copies of the shared-note state, so the very first render after a
// reload already knows where shared notes go. IndexedDB and the server still have the final say
// a moment later; these only stop the flash before they do. Moved out of App.tsx unchanged.

export const SHARED_WORKSPACES_PREFETCH_INFORMED_KEY_PREFIX = 'freemannotes.sharedWorkspacesPrefetchInformed.v1:';

// sharedWorkspacesPrefetchInformed (see its own declaration in App.tsx) starts false on every
// mount and only flips true once refreshNoteShareState has run with real knowledge
// of the workspace list — on a warm relaunch that's still an async round trip, even
// if usually a fast one. In the meantime, NoteGrid's Shared-With-Me folder filter
// can't apply yet, so a warm boot briefly renders every folder's shared notes
// unfiltered before the correct subset resolves a moment later — confirmed
// 2026-08-22 as a visible "wrong notes flash in, then the right ones settle" bug,
// the milder sibling of the "notes silently missing" bug this flag was originally
// added to fix. Persisting the last-known-good value lets a warm mount start
// already informed instead of starting blind every single time; a stale "true"
// from an account/workspace change is harmless since the underlying data is still
// verified fresh by the real async check that always follows on every mount, this
// only ever changes how early the filter is ALLOWED to apply.
//
// Turns out fixing THIS flag alone wasn't remotely enough — it was step one of four.
// sharedPlacements, sharedPlacementsHydrated, activeWorkspaceSystemKind, and
// activeSharedFolder all had the exact same "starts blank, only becomes true after an
// async round trip" disease, and any ONE of them still being wrong on first paint was
// enough to reproduce the bug in a slightly different shape. See each of their own
// useState declarations in App.tsx for the rest of this saga. If you're fixing a "shared
// notes flash / vanish / bounce back to the wrong folder on refresh" bug and you've
// only found one culprit, you have not found all of them. Go check the others too.
export function readSharedWorkspacesPrefetchInformedCache(userId: string | null | undefined): boolean {
	if (typeof window === 'undefined' || !userId) return false;
	try {
		return window.localStorage.getItem(`${SHARED_WORKSPACES_PREFETCH_INFORMED_KEY_PREFIX}${userId}`) === '1';
	} catch {
		return false;
	}
}

export function writeSharedWorkspacesPrefetchInformedCache(userId: string | null | undefined, informed: boolean): void {
	if (typeof window === 'undefined' || !userId) return;
	try {
		if (informed) {
			window.localStorage.setItem(`${SHARED_WORKSPACES_PREFETCH_INFORMED_KEY_PREFIX}${userId}`, '1');
		} else {
			window.localStorage.removeItem(`${SHARED_WORKSPACES_PREFETCH_INFORMED_KEY_PREFIX}${userId}`);
		}
	} catch {
		// Best effort only.
	}
}

export const SHARED_PLACEMENTS_CACHE_KEY_PREFIX = 'freemannotes.sharedPlacements.v1:';

// sharedWorkspacesPrefetchInformed's own synchronous seed (above) turned out to
// only be half of the "wrong notes flash in, then the right ones settle" bug —
// it lets NoteGrid's Shared-With-Me folder filter start ALLOWED to apply on a
// warm mount, but the filter also needs sharedPlacements itself (the actual
// folderName data it filters by) and sharedPlacementsHydrated (the other half
// of the gate NoteGrid checks) to be correct on that very first render too.
// Both of those still started from a blank/false state and only caught up once
// refreshNoteShareState's async IDB-cache read resolved a render or two later —
// so a page refresh while sitting in "Shared With Me / <folder>" briefly showed
// every folder's notes unfiltered before snapping to the right subset. Seeding
// this from localStorage (synchronous, unlike IndexedDB) closes that gap the
// same way sidebarWorkspaces/sharedWorkspacesPrefetchInformed already do — the
// real IDB/network read in App.tsx still runs on every mount and overwrites this
// with authoritative data shortly after.
export function readSharedPlacementsCache(userId: string | null | undefined): readonly SharedNotePlacement[] | null {
	if (typeof window === 'undefined' || !userId) return null;
	try {
		const raw = window.localStorage.getItem(`${SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}`);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as SharedNotePlacement[]) : null;
	} catch {
		return null;
	}
}

export function writeSharedPlacementsCache(userId: string | null | undefined, placements: readonly SharedNotePlacement[]): void {
	if (typeof window === 'undefined' || !userId) return;
	try {
		window.localStorage.setItem(`${SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}`, JSON.stringify(placements));
	} catch {
		// Best effort only — if this fails (e.g. quota), the IDB/network read still corrects things.
	}
}

export function clearSharedPlacementsCache(userId: string | null | undefined): void {
	if (typeof window === 'undefined' || !userId) return;
	try {
		window.localStorage.removeItem(`${SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}`);
	} catch {
		// Best effort only.
	}
}

export const ACTIVE_WORKSPACE_SHARED_PLACEMENTS_CACHE_KEY_PREFIX = 'freemannotes.activeWorkspaceSharedPlacements.v1:';

// Sibling gap to sharedPlacements above, and this is the one actually on the hook for
// "shared notes pop in a beat after everything else on a cold app open" — a bug a user
// reported as back AGAIN right after the sharedPlacements/folder-flash saga shipped.
// It isn't back. It's a different, adjacent piece of the exact same disease that got
// explicitly called out and deliberately left alone at the time: activeWorkspaceSharedPlacements
// starting blank on every mount is what visibleSharedPlacements resolves to for any
// non-Shared-With-Me workspace (i.e. a normal Personal workspace with some accepted
// shares mixed in, post-1.8.6), and THAT is what NoteGrid actually reads to render a
// shared note's title/content at all — not a chip, the whole card. It was scoped out
// of the earlier fix because the reported symptom at the time was a chip flash, not a
// card popping in — reasonable at the time, wrong in hindsight now that it's the more
// visible bug. Workspace-scoped (unlike sharedPlacements, which is deliberately the
// same array across every workspace) because activeWorkspaceSharedPlacements only ever
// means "for THIS workspace" — a stale cross-workspace read here isn't a flash, it's
// rendering the wrong notes.
export function readActiveWorkspaceSharedPlacementsCache(userId: string | null | undefined, workspaceId: string | null | undefined): readonly SharedNotePlacement[] | null {
	if (typeof window === 'undefined' || !userId || !workspaceId) return null;
	try {
		const raw = window.localStorage.getItem(`${ACTIVE_WORKSPACE_SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}:${workspaceId}`);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as SharedNotePlacement[]) : null;
	} catch {
		return null;
	}
}

export function writeActiveWorkspaceSharedPlacementsCache(userId: string | null | undefined, workspaceId: string | null | undefined, placements: readonly SharedNotePlacement[]): void {
	if (typeof window === 'undefined' || !userId || !workspaceId) return;
	try {
		window.localStorage.setItem(`${ACTIVE_WORKSPACE_SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}:${workspaceId}`, JSON.stringify(placements));
	} catch {
		// Best effort only — if this fails (e.g. quota), the IDB/network read still corrects things.
	}
}

export function clearActiveWorkspaceSharedPlacementsCache(userId: string | null | undefined, workspaceId: string | null | undefined): void {
	if (typeof window === 'undefined' || !userId || !workspaceId) return;
	try {
		window.localStorage.removeItem(`${ACTIVE_WORKSPACE_SHARED_PLACEMENTS_CACHE_KEY_PREFIX}${userId}:${workspaceId}`);
	} catch {
		// Best effort only.
	}
}
