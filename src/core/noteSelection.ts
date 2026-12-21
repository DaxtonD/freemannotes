/**
 * Picking several notes at once, so you can trash, archive or restore them together.
 *
 * Asked for after a Keep import left a thousand-odd notes to delete one menu at a time. You start
 * from a card's ⋯ menu ("Select") or the Select button above the Archive and Trash views; while
 * it's on, tapping a card ticks it instead of opening it, and a bar at the bottom holds the count
 * and the actions.
 *
 * The rules are pure functions down here so the tests can hold them without React. The hook
 * that owns the state lives next to them, and nothing in this file touches the DOM except the
 * history entry, which is what lets a phone's Back button leave select mode instead of the view.
 */
import React from 'react';

/** Everything the grid can see right now (after filters), in the order it shows them. */
export function selectAllVisible(visibleIds: readonly string[]): Set<string> {
	return new Set(visibleIds);
}

/** Tick what isn't ticked, untick what is. Only counts notes still on screen. */
export function invertSelection(visibleIds: readonly string[], current: ReadonlySet<string>): Set<string> {
	const next = new Set<string>();
	for (const id of visibleIds) if (!current.has(id)) next.add(id);
	return next;
}

export function toggleInSelection(current: ReadonlySet<string>, noteId: string): Set<string> {
	const next = new Set(current);
	if (next.has(noteId)) next.delete(noteId);
	else next.add(noteId);
	return next;
}

/**
 * Drop picks that are no longer on screen: trashed by someone else, filtered away, moved.
 * Returns the same set when nothing changed, so a state setter can skip the re-render.
 */
export function pruneToVisible(current: ReadonlySet<string>, visibleIds: readonly string[]): ReadonlySet<string> {
	if (current.size === 0) return current;
	const visible = new Set(visibleIds);
	let changed = false;
	const next = new Set<string>();
	for (const id of current) {
		if (visible.has(id)) next.add(id);
		else changed = true;
	}
	return changed ? next : current;
}

/** The history entry select mode owns. App's popstate treats it like any other dismiss layer. */
export const NOTE_SELECTION_HISTORY_KEY = '__noteSelection';

function isSelectionHistoryState(value: unknown): boolean {
	return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>)[NOTE_SELECTION_HISTORY_KEY] === true);
}

export type NoteSelectionController = {
	active: boolean;
	ids: ReadonlySet<string>;
	/** Turn select mode on, optionally with one note already ticked (the card whose menu you used). */
	start: (firstNoteId?: string) => void;
	toggle: (noteId: string) => void;
	selectAll: () => void;
	selectNone: () => void;
	invert: () => void;
	/** Leave select mode. Pops our history entry when it's still the current one. */
	exit: () => void;
	/** The grid reports what it's showing, so All / Invert know what "all" means. */
	reportVisibleIds: (ids: readonly string[]) => void;
	/** What the grid last reported. Archive's "Move all to trash" takes this, so "all" means what you can see. */
	getVisibleIds: () => readonly string[];
};

/**
 * @param resetKey anything that should end select mode when it changes: the view, the workspace.
 *   A selection made in Archive must never carry into Trash, where the buttons mean something else.
 */
export function useNoteSelection(resetKey: string): NoteSelectionController {
	const [active, setActive] = React.useState(false);
	const [ids, setIds] = React.useState<ReadonlySet<string>>(() => new Set());
	const visibleRef = React.useRef<readonly string[]>([]);
	const activeRef = React.useRef(active);
	activeRef.current = active;

	const leaveLocally = React.useCallback(() => {
		setActive(false);
		setIds(new Set());
	}, []);

	const exit = React.useCallback(() => {
		if (!activeRef.current) return;
		leaveLocally();
		// Our entry is on top: step back off it, so Back afterwards does what it did before.
		if (typeof window !== 'undefined' && isSelectionHistoryState(window.history.state)) {
			window.history.back();
		}
	}, [leaveLocally]);

	const start = React.useCallback((firstNoteId?: string) => {
		setIds(firstNoteId ? new Set([firstNoteId]) : new Set());
		if (activeRef.current) return;
		setActive(true);
		if (typeof window === 'undefined') return;
		const entry = { [NOTE_SELECTION_HISTORY_KEY]: true };
		// Started from a card's ⋯ menu on a phone, the menu's own entry is still on top (it closes
		// without popping it, the same as every modal it opens). Take that entry over rather than
		// stacking on it, or the first Back would land on a menu that's already gone.
		const state = window.history.state as Record<string, unknown> | null;
		if (state && state.__moreMenu === true) window.history.replaceState(entry, '');
		else window.history.pushState(entry, '');
	}, []);

	React.useEffect(() => {
		if (!active) return;
		const onPopState = () => {
			if (!isSelectionHistoryState(window.history.state)) leaveLocally();
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') exit();
		};
		window.addEventListener('popstate', onPopState);
		window.addEventListener('keydown', onKeyDown);
		return () => {
			window.removeEventListener('popstate', onPopState);
			window.removeEventListener('keydown', onKeyDown);
		};
	}, [active, exit, leaveLocally]);

	// A different view or workspace ends it. Left in history if it's there: App ignores a
	// landing on our entry, the same as it ignores a stale menu entry.
	React.useEffect(() => {
		leaveLocally();
	}, [resetKey, leaveLocally]);

	const toggle = React.useCallback((noteId: string) => setIds((current) => toggleInSelection(current, noteId)), []);
	const selectAll = React.useCallback(() => setIds(selectAllVisible(visibleRef.current)), []);
	const selectNone = React.useCallback(() => setIds(new Set()), []);
	const invert = React.useCallback(() => setIds((current) => invertSelection(visibleRef.current, current)), []);
	const reportVisibleIds = React.useCallback((visible: readonly string[]) => {
		visibleRef.current = visible;
		if (activeRef.current) setIds((current) => pruneToVisible(current, visible));
	}, []);

	const getVisibleIds = React.useCallback(() => visibleRef.current, []);

	return React.useMemo(() => ({
		active, ids, start, toggle, selectAll, selectNone, invert, exit, reportVisibleIds, getVisibleIds,
	}), [active, ids, start, toggle, selectAll, selectNone, invert, exit, reportVisibleIds, getVisibleIds]);
}
