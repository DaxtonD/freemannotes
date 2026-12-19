const KEY = 'freemannotes.session-restore.v1';
/** In sessionStorage, so it lasts exactly as long as this window does: there after a refresh, gone after closing the app. */
const WINDOW_MARKER_KEY = 'freemannotes.session-restore.window';

type Entry = { noteId: string; workspaceId: string; documentId?: string };

export type SessionRestoreEntry = { noteId: string; documentId: string | null };

/**
 * Is this page one the browser is bringing BACK (a refresh, or a page it dropped to save memory
 * while you were in another app), rather than the app being opened?
 *
 * Reopening the last note is right for the first and wrong for the second: closing the app and
 * opening it again should start on your notes, not on whatever was open last time (his report,
 * 2026-12-18). No clock is involved: the browser says which it is. `wasDiscarded` is Chrome's
 * direct answer; the navigation type is 'reload' or 'back_forward' for a page being restored and
 * 'navigate' for a fresh start; and the marker is still there only if this same window was.
 *
 * Pure, with everything passed in, so the rule can be tested without a browser.
 */
export function isRestoredPage(page: { wasDiscarded: boolean; navigationType: string | null; windowSurvived: boolean }): boolean {
    return page.wasDiscarded || page.windowSurvived || page.navigationType === 'reload' || page.navigationType === 'back_forward';
}

// Asked once, as the app loads: the marker is written straight after, so asking later would
// always say yes.
const restoredPage: boolean = (() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    let windowSurvived = false;
    let navigationType: string | null = null;
    try {
        windowSurvived = window.sessionStorage.getItem(WINDOW_MARKER_KEY) === '1';
        window.sessionStorage.setItem(WINDOW_MARKER_KEY, '1');
    } catch { /* storage blocked */ }
    try {
        navigationType = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? null;
    } catch { /* not supported */ }
    return isRestoredPage({
        wasDiscarded: (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true,
        navigationType,
        windowSurvived,
    });
})();

/** isRestoredPage, for this page. */
export function pageWasRestored(): boolean {
    return restoredPage;
}

/**
 * Persist the currently-open note (and the document open on top of it, if any) so both can be
 * re-opened if the OS kills and restarts the PWA process (Android/iOS page discard). Pass a
 * null noteId to clear (note was explicitly closed or user signed out).
 *
 * Note that the caller has to hold off on this until the restore attempt below has run — a cold
 * boot starts with no note selected, so writing unconditionally wipes the entry we're about to
 * read. That is exactly how this whole mechanism sat dead from the day it was written.
 */
export function setSessionRestoreNote(noteId: string | null, workspaceId: string | null, documentId?: string | null): void {
    try {
        if (noteId && workspaceId) {
            const entry: Entry = { noteId, workspaceId };
            if (documentId) entry.documentId = documentId;
            localStorage.setItem(KEY, JSON.stringify(entry));
        } else {
            localStorage.removeItem(KEY);
        }
    } catch { /* quota */ }
}

/**
 * Returns what to restore if the stored workspaceId matches the current one, otherwise null.
 * Does not clear the key — the tracking effect that mirrors selectedNoteId owns its lifecycle.
 */
export function readSessionRestoreNote(currentWorkspaceId: string): SessionRestoreEntry | null {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return null;
        const entry = JSON.parse(raw) as Entry;
        if (!entry.noteId || entry.workspaceId !== currentWorkspaceId) return null;
        return { noteId: entry.noteId, documentId: entry.documentId || null };
    } catch { return null; }
}

export function clearSessionRestoreNote(): void {
    try { localStorage.removeItem(KEY); } catch { /* */ }
}
