import React from 'react';

// Phone Back with one of the drawing's sheets up (Layers, pages, bookmarks) closes the sheet, not
// the drawing. Same arrangement as the note editor's media sheet: the sheet gets a history entry of
// its own while it's open, Back pops it, and the drawing underneath stays put.
//
// The entry uses the media sheet's key (`__noteEditorMediaDock`) on purpose. App already treats that
// key as "still inside the editor": landing on it never collapses anything, and opening another
// note from on top of it replaces it instead of stacking (App.tsx, isNoteEditorMediaDockHistoryState).
// A key of our own would need teaching to App, which is being carved up and shouldn't grow.
//
// The token is ours alone, so the note editor's own sheet can tell its entries from these.

type SheetHistoryState = { __noteEditorMediaDock?: unknown } | null;

let nextToken = 0;

/**
 * Gives an open sheet a Back entry on phones. `close` shuts every sheet this covers (on a phone only
 * one shows at a time). Returns `beforeLeave`, for anything that closes the whole drawing while a
 * sheet might be up (Done, Cancel): see its comment.
 */
export function useSheetBackEntry(enabled: boolean, open: boolean, close: () => void): { beforeLeave: (leave: () => void) => void } {
	const closeRef = React.useRef(close);
	closeRef.current = close;
	const tokenRef = React.useRef('');
	if (!tokenRef.current) {
		nextToken += 1;
		tokenRef.current = `drawing-sheet-${nextToken}-${Date.now().toString(36)}`;
	}
	const pendingCleanupRef = React.useRef<number | null>(null);
	// Set while beforeLeave is taking the entry away itself, so the effect's cleanup doesn't too.
	const handedOffRef = React.useRef(false);

	React.useEffect(() => {
		if (!enabled || !open || typeof window === 'undefined') return;
		if (pendingCleanupRef.current != null) {
			window.clearTimeout(pendingCleanupRef.current);
			pendingCleanupRef.current = null;
		}
		handedOffRef.current = false;
		let active = true;
		let didPush = false;
		const token = tokenRef.current;
		const onPopState = (event: PopStateEvent): void => {
			if (!active) return;
			// Landed on our own entry (Forward, or something above it closed): the sheet is still right.
			if ((event.state as SheetHistoryState)?.__noteEditorMediaDock === token) return;
			closeRef.current();
		};
		window.addEventListener('popstate', onPopState);
		if ((window.history.state as SheetHistoryState)?.__noteEditorMediaDock !== token) {
			// Opening a sheet is a tap, so Chrome on Android counts this entry as user-made and Back stops at it.
			window.history.pushState({ __noteEditorMediaDock: token }, '');
			didPush = true;
		}
		return () => {
			active = false;
			window.removeEventListener('popstate', onPopState);
			if (!didPush || handedOffRef.current) return;
			// Closed on screen (its X, the dimmed page): step back over the entry so the next Back
			// closes the drawing, as it should. Deferred a tick, the same as the media sheet, so React
			// running the effect again straight away (Strict Mode) finds the entry still there instead
			// of popping it and pushing a new one. (Swapping Layers for pages keeps `open` true, so
			// that never gets here at all.)
			pendingCleanupRef.current = window.setTimeout(() => {
				pendingCleanupRef.current = null;
				if ((window.history.state as SheetHistoryState)?.__noteEditorMediaDock === tokenRef.current) window.history.back();
			}, 0);
		};
	}, [enabled, open]);

	React.useEffect(() => () => {
		if (pendingCleanupRef.current != null) window.clearTimeout(pendingCleanupRef.current);
	}, []);

	/**
	 * Run `leave` (close the drawing) once the sheet's entry is gone. With the entry still on top,
	 * App can't step back over the drawing's own entry, closes it directly instead, and the sheet's
	 * clean-up Back then lands on the drawing's entry and opens the drawing again. So: close the
	 * sheet, take its entry off, and leave when that Back has actually landed. Waiting on the
	 * popstate itself, not a timer, so a slow phone can't get the order wrong.
	 */
	const beforeLeave = React.useCallback((leave: () => void): void => {
		if (typeof window === 'undefined' || (window.history.state as SheetHistoryState)?.__noteEditorMediaDock !== tokenRef.current) {
			leave();
			return;
		}
		handedOffRef.current = true;
		if (pendingCleanupRef.current != null) {
			window.clearTimeout(pendingCleanupRef.current);
			pendingCleanupRef.current = null;
		}
		const onLanded = (): void => {
			window.removeEventListener('popstate', onLanded);
			leave();
		};
		window.addEventListener('popstate', onLanded);
		closeRef.current();
		window.history.back();
	}, []);

	return { beforeLeave };
}
