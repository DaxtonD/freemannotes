import React from 'react';
import { getImportJob, subscribeImportJob } from '../../core/import/importJob';
import { findHeldNotes, type ArrivalInput } from './findHeldNotes';

// The grid's side of notes arriving. What to leave out, and why, is in findHeldNotes.ts.

const NONE: ReadonlySet<string> = new Set<string>();
/**
 * Nothing at all has arrived for this long, so draw what there is. Counted from the last arrival, not
 * from the start: a slow connection that's still delivering never gets here. The same 20 seconds of
 * silence the splash and the grid's own watchdog use. Too short means grey cards on a poor connection;
 * too long means a stuck note takes longer to show that it's stuck.
 */
const SILENCE_MS = 20_000;

function useImportingNotes(): ReadonlySet<string> {
	const job = React.useSyncExternalStore(subscribeImportJob, getImportJob);
	return job?.state === 'running' ? job.noteIds : NONE;
}

type HeldNotesArgs = Omit<ArrivalInput, 'settled' | 'importing'> & { workspaceId: string | null | undefined };

/** The notes to leave out of the grid for now. Pass callbacks that change when their answers might. */
export function useHeldNotes({ workspaceId, orderedIds, isKnown, wasHereBefore, isArriving, topDown }: HeldNotesArgs): ReadonlySet<string> {
	const importing = useImportingNotes();
	const settledRef = React.useRef<{ workspaceId: typeof workspaceId; ids: Set<string> }>({ workspaceId, ids: new Set() });
	const [gaveUp, setGaveUp] = React.useState(0);
	if (settledRef.current.workspaceId !== workspaceId) settledRef.current = { workspaceId, ids: new Set() };

	const held = React.useMemo(() => {
		void gaveUp;
		const found = findHeldNotes({ orderedIds, settled: settledRef.current.ids, isKnown, wasHereBefore, isArriving, topDown, importing });
		return found.size > 0 ? found : NONE;
	}, [gaveUp, importing, isArriving, isKnown, orderedIds, topDown, wasHereBefore]);

	React.useLayoutEffect(() => {
		const { ids } = settledRef.current;
		for (const id of orderedIds) if (!held.has(id)) ids.add(id);
	}, [held, orderedIds]);

	React.useEffect(() => {
		const waiting = [...held].filter((id) => !importing.has(id));
		if (waiting.length === 0) return undefined;
		const timer = setTimeout(() => {
			for (const id of waiting) settledRef.current.ids.add(id);
			setGaveUp((count) => count + 1);
		}, SILENCE_MS);
		return () => clearTimeout(timer);
	}, [held, importing]);

	return held;
}

/** Loaded documents on their way into React, let through in bursts. */
const BURST_MS = 100;

/**
 * Collects documents as they finish loading and hands them over together.
 *
 * The grid works out its whole order, filters and layout again whenever one arrives, about 70 ms of
 * it at 1,343 notes. One at a time that's a minute and a half of work to show the same thing. The
 * first goes straight through, so opening a single note is as quick as it ever was.
 */
export function useLoadedInBursts<T>(commit: (loaded: ReadonlyMap<string, T>) => void): (id: string, value: T) => void {
	const commitRef = React.useRef(commit);
	commitRef.current = commit;
	const pendingRef = React.useRef(new Map<string, T>());
	const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

	React.useEffect(() => () => {
		if (timerRef.current !== null) clearTimeout(timerRef.current);
		timerRef.current = null;
	}, []);

	return React.useCallback((id: string, value: T): void => {
		pendingRef.current.set(id, value);
		if (timerRef.current !== null) return;
		const flush = (): void => {
			timerRef.current = null;
			if (pendingRef.current.size === 0) return;
			const loaded = pendingRef.current;
			pendingRef.current = new Map();
			commitRef.current(loaded);
			timerRef.current = setTimeout(flush, BURST_MS);
		};
		flush();
	}, []);
}
