import React from 'react';
import type { DocumentManager } from '../../core/DocumentManager';
import { useI18n } from '../../core/i18n';
import { searchNotes, type NoteSearchMatchKind, type NoteSearchResult } from '../../core/noteMediaApi';
import type { SharedNotePlacement } from '../../core/noteShareApi';
import { searchLoadedNotes, searchOfflineNotes } from '../../core/offlineSearch';
import { mergeSearchResults } from '../../core/searchResultMerge';
import { recordSyncDiagEvent } from '../../core/syncTimingDiagnostics';
import type { CollectionRecord } from '../../services/collectionService';
import type { LabelRecord } from '../../services/labelService';

/**
 * Global search: the query, running it (this device first, then the server), and the
 * filter chips over what came back.
 *
 * Carved out of App.tsx, where it was about 450 lines spread over two places. A hook
 * rather than a component because App reads the query in half a dozen places of its
 * own: the image and document galleries and Bubble view filter by it, the header
 * inputs write to it, and the sidebar's filters end it. The results panel is
 * `GlobalSearchResults`, which is plain markup over what this returns.
 *
 * Everything below moved verbatim, comments and all. What stayed in App is what
 * belongs to App: opening a result (that can switch workspaces), the document
 * viewer, and the effects tied to App's own layout and sidebar.
 *
 * Call it once, above App's early returns, after the values it takes are declared.
 */

/**
 * How long global search waits on the server before letting the device's own results stand alone.
 *
 * It used to inherit the 4 s default shared by every note-media call, which was far too short
 * here for a reason that is easy to miss: this request is not the thing you are waiting for.
 * Local results are already on screen before it even settles, so a longer deadline costs nothing
 * visible — it only decides how long the server gets to add what it alone knows (another
 * device's OCR text, collaborator names). At 4 s on a weak connection the server essentially
 * never got to contribute, and search quietly degraded to local-only on every query.
 *
 * Being this patient is only safe because the request is now aborted the moment the query
 * changes. Without that, a long deadline would just pile abandoned searches onto the same bad
 * connection as the one whose answer is actually wanted.
 */
const SEARCH_REMOTE_TIMEOUT_MS = 12000;

/**
 * How long typing has to pause before the full search runs.
 *
 * This was 50 ms, which is not a debounce so much as a formality: every keystroke fired its own
 * search, and each one returned a different set, so the list grew and shrank on every letter and
 * the filter row appeared and disappeared underneath it. "elevators" is nine searches, eight of
 * which nobody wanted to see the answer to.
 *
 * Fast in-memory results (phase 1) are deliberately NOT debounced — they are what keeps typing
 * feeling live. This only delays the expensive pass: the IndexedDB scan and the network.
 */
const SEARCH_DEBOUNCE_MS = 250;

/**
 * How long the results have to hold still before the filter chips are rebuilt from them.
 *
 * Longer than the search debounce on purpose. The chips are a *control surface*: you reach for
 * them after you have finished typing, so they are allowed to lag the results they describe, and
 * it is far better that they lag than that they move while you are aiming at one. Their counts
 * are not subject to this — a number changing in place costs nothing.
 */
const SEARCH_FACET_SETTLE_MS = 600;

// ── Search filter chips ────────────────────────────────────────────────────────────────────
//
// Three axes, because the obvious single row of chips conflates three different questions:
// where a result lives, what kind of note it is, and why it matched. A drawing found via a
// link is legitimately both "drawing" and "link", so one flat OR over everything gives
// answers nobody asked for. The rule is OR within an axis, AND across axes — pick Drawings
// and Links and you get drawings that matched a link.
//
// All of this is client-side, which is honest here specifically because the search endpoint
// applies no result cap (it returns `results.length` whole). Filtering what's in memory is
// therefore filtering everything that matched, not just the page we happened to be shown.
export type SearchFacetAxis = 'where' | 'what' | 'why';

export type SearchFacet = {
	key: string;
	axis: SearchFacetAxis;
	label: string;
	count: number;
	selected: boolean;
};

const searchFacetKeyForGroup = (group: NoteSearchResult['group']): string =>
	`where:${group.kind}:${group.workspaceId ?? group.label}`;

/**
 * Which "why" chip a match kind belongs to. A picture can match by the text read off it ('ocr') or
 * by its name ('imageName'); those were two chips, "OCR" and "Image name", and nobody looking for
 * "the results that are pictures" recognised either. One "Images" chip now, beside "Document".
 */
type SearchFacetKind = NoteSearchMatchKind | 'image';
const facetKindFor = (kind: NoteSearchMatchKind): SearchFacetKind => (kind === 'ocr' || kind === 'imageName' ? 'image' : kind);

/** Does `result` satisfy the chips selected on one axis? Within an axis, selections are OR. */
const matchesSearchFacetAxis = (result: NoteSearchResult, axis: SearchFacetAxis, selected: ReadonlySet<string>): boolean => {
	if (axis === 'where') return selected.has(searchFacetKeyForGroup(result.group));
	if (axis === 'what') return selected.has(`what:${result.type}`);
	return result.matchKinds.some((kind) => selected.has(`why:${facetKindFor(kind)}`));
};

type UseGlobalSearchArgs = {
	authStatus: 'loading' | 'authed' | 'unauth';
	authOfflineMode: boolean;
	/** Search has no results surface in Bubble view or the image and document galleries. */
	viewMode: string;
	sidebarView: string;
	manager: DocumentManager;
	authUserId: string | null;
	authWorkspaceId: string | null;
	activeWorkspaceName: string | null;
	collections: readonly CollectionRecord[];
	labels: readonly LabelRecord[];
	sharedPlacements: readonly SharedNotePlacement[];
};

export function useGlobalSearch(args: UseGlobalSearchArgs) {
	const {
		authStatus,
		authOfflineMode,
		viewMode,
		sidebarView,
		manager,
		authUserId,
		authWorkspaceId,
		activeWorkspaceName,
		collections,
		labels,
		sharedPlacements,
	} = args;
	const { t } = useI18n();

	// What a search reads but must not restart for. These lists are replaced all the time while the
	// app is online and idle: every share refresh replaces the shared-note list (twice, cached then
	// fresh), and one runs on any workspace event over the socket (somebody's edit, an upload) and on
	// every push. As effect dependencies, each replacement aborted the server search and started over,
	// so a search you weren't touching kept blinking "Loading…" and jumping 30 → 18 → 12 → 30 results,
	// and on a slow link the server's answer never arrived at all. Offline nothing replaces them,
	// which is why offline search was fast and steady. Now a search uses the lists as they were when
	// it started; a share that arrives mid-search is in the next one.
	const searchInputsRef = React.useRef({ manager, activeWorkspaceName, collections, labels, sharedPlacements, t });
	searchInputsRef.current = { manager, activeWorkspaceName, collections, labels, sharedPlacements, t };

	const [searchQuery, setSearchQuery] = React.useState('');
	const deferredSearchQuery = React.useDeferredValue(searchQuery.trim());
	const [searchResults, setSearchResults] = React.useState<readonly NoteSearchResult[]>([]);
	const [searchResultsBusy, setSearchResultsBusy] = React.useState(false);
	const [searchResultsError, setSearchResultsError] = React.useState<string | null>(null);
	/** The network side of the search didn't come back, so what's listed is only what this
	 *  device holds. Shown, not hidden: results that exist only on the server are missing. */
	const [searchResultsDegraded, setSearchResultsDegraded] = React.useState(false);
	/** The result set the filter chips are drawn from. Updated only when typing settles — see
	 *  the effect below and the note on the chip SET inside the searchFacets memo. */
	const [settledFacetSource, setSettledFacetSource] = React.useState<readonly NoteSearchResult[]>([]);
	/** Selected filter chips, as `axis:value` keys. Cleared whenever the query changes — a filter
	 *  held over from the previous search silently hides results for the new one. */
	const [searchFacetSelection, setSearchFacetSelection] = React.useState<readonly string[]>([]);
	/** Whether the filter chips are showing. Collapsed by default: three labelled rows of chips
	 *  above every result is a lot of furniture for something most searches never touch, and the
	 *  toggle carries a count so an active filter is never hidden. */
	const [searchFacetsOpen, setSearchFacetsOpen] = React.useState(false);
	const searchFacetsPanelId = React.useId();

	React.useEffect(() => {
		if (authStatus !== 'authed') return;
		if (viewMode === 'bubble' || sidebarView === 'images' || sidebarView === 'documents') {
			setSearchResults([]);
			setSearchResultsBusy(false);
			setSearchResultsError(null);
			setSearchResultsDegraded(false);
			return;
		}
		// A new query gets a clean slate. Keeping chips selected across queries means typing a new
		// search and being told there are no results, when really there are and a filter from the
		// last one is hiding them.
		setSearchFacetSelection([]);
		if (!deferredSearchQuery) {
			setSearchResults([]);
			setSearchResultsBusy(false);
			setSearchResultsError(null);
			setSearchResultsDegraded(false);
			return;
		}

		let cancelled = false;
		const inputs = searchInputsRef.current;
		const searchArgs = {
			manager: inputs.manager,
			query: deferredSearchQuery,
			authUserId,
			activeWorkspaceId: authWorkspaceId,
			activeWorkspaceName: inputs.activeWorkspaceName,
			collections: inputs.collections,
			labels: inputs.labels,
			sharedPlacements: inputs.sharedPlacements,
		};
		const startedAt = performance.now();
		const elapsed = (): number => Math.round(performance.now() - startedAt);
		// ?syncDiag=1: one line per search and per answer, so a report shows whether searches restart
		// on their own and how long the server takes (the query's length, never its text).
		recordSyncDiagEvent(`search: started (${deferredSearchQuery.length} characters)`);
		// Set once the full search has put something on screen. The quick pass below can resolve
		// after it, and must not replace a fuller list with its shorter one.
		let fullResultsShown = false;

		// Phase 1: search already-loaded in-memory Yjs docs synchronously (no IDB
		// reads). Produces near-instant first results for title/content matches in
		// the warm case (user has been using the app and docs are resident).
		void searchLoadedNotes(searchArgs).then((fastResults) => {
			if (!cancelled && !fullResultsShown && fastResults.length > 0) {
				// Through the same ordering as everything else, or the instant results arrive in
				// recency order and then visibly reshuffle when the real search lands a moment
				// later. Merging against an empty remote side is just "sort these".
				setSearchResults(mergeSearchResults([], fastResults, deferredSearchQuery));
			}
		});

		// Phase 2: the device's own index, and the server, as two INDEPENDENT requests.
		//
		// These used to be a single Promise.all, which quietly made the local results hostage to
		// the network: one rejected fetch threw away a perfectly good offline result set that had
		// already resolved, blanked the list (including the Phase 1 hits already on screen), and
		// printed the raw DOMException — "signal is aborted without reason" — where the results
		// should be. On a weak connection that is most searches, and it is the opposite of what
		// an offline-first app should do with a slow network.
		//
		// Now whichever arrives first is shown, the other is merged in when it lands, and the
		// network failing is a non-event: you keep the local results and a quiet note saying so.
		const remoteAbort = new AbortController();
		const timer = window.setTimeout(() => {
			setSearchResultsBusy(true);
			setSearchResultsError(null);
			setSearchResultsDegraded(false);
			const skipRemote = authOfflineMode || (typeof navigator !== 'undefined' && navigator.onLine === false);

			let offlineResults: readonly NoteSearchResult[] | null = null;
			let remoteResults: readonly NoteSearchResult[] | null = null;
			let remoteSettled = skipRemote;
			let remoteFailed = false;
			let offlineFailed = false;

			const publish = (): void => {
				if (cancelled) return;
				const offlineDone = offlineResults !== null || offlineFailed;
				const everythingSettled = remoteSettled && offlineDone;
				const merged = mergeSearchResults(remoteResults ?? [], offlineResults ?? [], deferredSearchQuery);

				// Nothing to show YET is not the same as nothing to show. The device's index can
				// legitimately come back empty for a note only the server knows about, and
				// announcing "0 notes" while the server is still being asked would flash an
				// answer that is about to be contradicted.
				if (merged.length === 0 && !everythingSettled) return;

				if (merged.length === 0 && offlineFailed && remoteFailed) {
					// Both sides are genuinely gone. This is the only case that earns an error,
					// and it still doesn't wipe whatever Phase 1 already put on screen.
					setSearchResultsError(searchInputsRef.current.t('search.failed'));
					setSearchResultsBusy(false);
					return;
				}

				fullResultsShown = true;
				setSearchResults(merged);
				setSearchResultsError(null);
				// There is something on screen, so stop saying "Loading…" over the top of it.
				// Busy means "nothing to show yet", not "a request is still open" — otherwise the
				// header contradicts the results beneath it for as long as the server has left to
				// run, and every second of the deadline would be a second of that.
				setSearchResultsBusy(false);
				// Said plainly rather than silently: these results are this device's, so a note
				// that only the server could have matched (another device's OCR text) is missing.
				setSearchResultsDegraded(remoteSettled && remoteFailed);
			};

			const offlineRequest = searchOfflineNotes(searchArgs)
				.then((results) => {
					offlineResults = results;
					if (!cancelled) recordSyncDiagEvent(`search: this device found ${results.length} in ${elapsed()} ms`);
				})
				.catch(() => { offlineFailed = true; })
				.finally(publish);

			const remoteRequest = skipRemote
				? Promise.resolve()
				: searchNotes(deferredSearchQuery, { signal: remoteAbort.signal, timeoutMs: SEARCH_REMOTE_TIMEOUT_MS })
					.then((response) => {
						remoteResults = response.results;
						if (cancelled) return;
						// The server says how much of the wait was its own work, so the report can tell
						// a slow network from a slow server.
						const timing = response.timing;
						recordSyncDiagEvent(timing
							? `search: server found ${response.results.length} in ${elapsed()} ms (server work ${timing.totalMs} ms: loading ${timing.loadMs}, reading ${timing.decodeMs}, over ${timing.documents} notes)`
							: `search: server found ${response.results.length} in ${elapsed()} ms`);
					})
					.catch(() => {
						remoteFailed = true;
						if (!cancelled) recordSyncDiagEvent(`search: server failed or timed out after ${elapsed()} ms`);
					})
					.finally(() => { remoteSettled = true; publish(); });

			void Promise.all([offlineRequest, remoteRequest]).finally(() => {
				if (cancelled) return;
				setSearchResultsBusy(false);
			});
		}, SEARCH_DEBOUNCE_MS);

		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			// Typing another character supersedes this search. Without this the old request runs
			// to completion, and on the slow connection that made the long deadline worth having
			// in the first place, several abandoned searches would be competing for the same
			// bandwidth as the one whose answer is actually wanted.
			remoteAbort.abort();
		};
		// Only what should start a new search: the query, who is signed in and which workspace,
		// going offline, and the view. Not the lists in searchInputsRef (see there).
	}, [authOfflineMode, authStatus, authUserId, authWorkspaceId, deferredSearchQuery, sidebarView, viewMode]);

	const clearSearch = React.useCallback(() => {
		setSearchQuery('');
		setSearchResults([]);
		setSearchResultsError(null);
		setSearchResultsDegraded(false);
		setSearchResultsBusy(false);
	}, []);

	const formatSearchMatchLabel = React.useCallback((kind: NoteSearchMatchKind): string => {
		if (kind === 'ocr') return t('search.matchOcr');
		if (kind === 'imageName') return t('search.matchImageName');
		if (kind === 'collaborator') return t('search.matchCollaborator');
		if (kind === 'link') return t('search.matchLink');
		if (kind === 'document') return t('search.matchDocument');
		if (kind === 'collection') return t('search.matchCollection');
		if (kind === 'label') return t('search.matchLabel');
		return t('search.matchNote');
	}, [t]);

	const searchFacetSelectionByAxis = React.useMemo(() => {
		const byAxis = new Map<SearchFacetAxis, Set<string>>();
		for (const key of searchFacetSelection) {
			const axis = key.slice(0, key.indexOf(':')) as SearchFacetAxis;
			if (!byAxis.has(axis)) byAxis.set(axis, new Set());
			byAxis.get(axis)!.add(key);
		}
		return byAxis;
	}, [searchFacetSelection]);

	const filteredSearchResults = React.useMemo(() => {
		if (searchFacetSelectionByAxis.size === 0) return searchResults;
		return searchResults.filter((result) => {
			for (const [axis, selected] of searchFacetSelectionByAxis) {
				if (!matchesSearchFacetAxis(result, axis, selected)) return false;
			}
			return true;
		});
	}, [searchResults, searchFacetSelectionByAxis]);

	// When the filter chips are allowed to change.
	//
	// Every keystroke produces a different result set, so chips derived straight from it came
	// and went on every letter — and with the panel open that reflowed it continuously. The
	// chips are only ever reached for once you have stopped typing, so they are rebuilt from the
	// results as they stand once those have been quiet for a beat, and left alone until then.
	//
	// The first fill is immediate. Waiting would mean opening Filters just after results land
	// and finding it empty, which is a worse trade than one settle at the start.
	const settledFacetSourceRef = React.useRef<readonly NoteSearchResult[]>([]);
	settledFacetSourceRef.current = settledFacetSource;
	React.useEffect(() => {
		if (!deferredSearchQuery) {
			if (settledFacetSourceRef.current.length > 0) setSettledFacetSource([]);
			return undefined;
		}
		// Still working: whatever is on screen is about to change, so there is nothing to settle.
		if (searchResultsBusy) return undefined;
		const delay = settledFacetSourceRef.current.length === 0 ? 0 : SEARCH_FACET_SETTLE_MS;
		const timer = window.setTimeout(() => setSettledFacetSource(searchResults), delay);
		// Each new result set restarts the clock, so this only fires once typing actually stops.
		return () => window.clearTimeout(timer);
	}, [deferredSearchQuery, searchResults, searchResultsBusy]);

	const searchFacets = React.useMemo((): SearchFacet[] => {
		// Counts are live: they answer "how many results would I have if I picked this, given what
		// is already picked". The critical part is that a chip is counted against every selected
		// axis EXCEPT ITS OWN. Count it against its own axis too and picking "Personal" drops
		// "Work" to zero, which would make the workspace you are not currently looking at
		// impossible to switch to — the chip would be telling you there is nothing there when
		// really you just have the other one selected. This is the standard disjunctive-facet
		// rule and the whole reason the per-axis split exists.
		const subsetForAxis = (axis: SearchFacetAxis): readonly NoteSearchResult[] => {
			let subset = searchResults;
			for (const [otherAxis, selected] of searchFacetSelectionByAxis) {
				if (otherAxis === axis) continue;
				subset = subset.filter((result) => matchesSearchFacetAxis(result, otherAxis, selected));
			}
			return subset;
		};
		const subsets: Record<SearchFacetAxis, readonly NoteSearchResult[]> = {
			where: subsetForAxis('where'),
			what: subsetForAxis('what'),
			why: subsetForAxis('why'),
		};

		// The chip SET and its ORDER come from a SETTLED snapshot of the results — not the live
		// ones — and deliberately so. If chips appeared and vanished, or re-sorted by live count,
		// the row would reshuffle under the finger that just tapped it and the next tap would
		// land on something else. Positions stay put; only the numbers move.
		//
		// That rule originally held only within one result set. Typing broke it from the outside:
		// every keystroke is a new result set, so chips and whole rows came and went on each
		// letter and the expanded panel reflowed continuously. Extending the same rule across
		// keystrokes is what `settledFacetSource` is — the chips describe the search you have
		// stopped typing, while the counts beside them stay live. A chip whose count falls to
		// zero needs no special handling here: it is already drawn dimmed, disabled and in place,
		// which is exactly the right thing for "this no longer matches anything".
		const facets = new Map<string, { axis: SearchFacetAxis; label: string; total: number }>();
		const bump = (key: string, axis: SearchFacetAxis, label: string): void => {
			const existing = facets.get(key);
			if (existing) existing.total += 1;
			else facets.set(key, { axis, label, total: 1 });
		};
		for (const result of settledFacetSource) {
			bump(searchFacetKeyForGroup(result.group), 'where', result.group.label);
			bump(`what:${result.type}`, 'what', t(`search.noteType.${result.type}`));
			// A result carries every kind it matched, so it counts once per chip it belongs to.
			// These are overlapping sets, not a partition of the total. A picture matched by both its
			// text and its name is still one result under "Images".
			for (const kind of new Set(result.matchKinds.map(facetKindFor))) {
				bump(`why:${kind}`, 'why', kind === 'image' ? t('search.matchImages') : formatSearchMatchLabel(kind));
			}
		}

		const countIn = (subset: readonly NoteSearchResult[], key: string, axis: SearchFacetAxis): number => {
			const single = new Set([key]);
			return subset.reduce((total, result) => total + (matchesSearchFacetAxis(result, axis, single) ? 1 : 0), 0);
		};

		const axisOrder: Record<SearchFacetAxis, number> = { where: 0, what: 1, why: 2 };
		return Array.from(facets.entries())
			.map(([key, value]) => ({
				key,
				axis: value.axis,
				label: value.label,
				count: countIn(subsets[value.axis], key, value.axis),
				selected: searchFacetSelection.includes(key),
			}))
			.sort((a, b) => (axisOrder[a.axis] - axisOrder[b.axis]) || (b.label < a.label ? 1 : b.label > a.label ? -1 : 0));
	}, [searchResults, settledFacetSource, searchFacetSelection, searchFacetSelectionByAxis, formatSearchMatchLabel, t]);

	// Which axes actually have a row worth drawing. A row with one chip can't filter anything
	// within its own axis (picking it selects everything the row describes), so it isn't worth a
	// line — and if no axis clears that bar there is nothing to disclose at all. The old gate
	// counted chips across all axes, so three axes with one chip each opened an empty panel.
	const searchFacetAxesWithRows = React.useMemo(() => (
		(['where', 'what', 'why'] as const).filter((axis) => searchFacets.filter((facet) => facet.axis === axis).length >= 2)
	), [searchFacets]);

	// Whether the Filters bar exists, and separately whether it can be opened.
	//
	// These have to be two different questions. Tying the bar's existence to the chip arithmetic
	// made it unmount mid-search: narrowing from 84 notes to 12 can drop every axis below the
	// two-chip threshold, so the bar vanished, the results jumped up to fill the gap, and the
	// next keystroke put it back. A control that disappears while you are typing at it is worse
	// than one that is present and says it has nothing to offer.
	//
	// So the bar is here whenever there is anything to filter, full stop, and holds its height.
	// When no axis has enough chips to be a filter, the toggle simply disables.
	const showSearchFacetBar = filteredSearchResults.length > 0;
	const canExpandSearchFacets = searchFacetAxesWithRows.length > 0;
	// Collapse when there is nothing to show, so that an open panel can't spring back into
	// existence a keystroke later and shift everything again.
	const searchFacetsExpanded = searchFacetsOpen && canExpandSearchFacets;

	const groupedSearchResults = React.useMemo(() => {
		const groups = new Map<string, { label: string; items: NoteSearchResult[] }>();
		for (const result of filteredSearchResults) {
			const key = `${result.group.kind}:${result.group.label}`;
			const existing = groups.get(key);
			if (existing) {
				existing.items.push(result);
				continue;
			}
			groups.set(key, { label: result.group.label, items: [result] });
		}
		return Array.from(groups.values());
	}, [filteredSearchResults]);
	const formatSearchGroupLabel = React.useCallback((group: NoteSearchResult['group']): string => {
		if (group.kind === 'shared') return `${t('search.sharedPrefix')} ${group.label}`;
		return `${t('search.workspacePrefix')} ${group.label}`;
	}, [t]);
	const canShowGlobalSearchResults = viewMode !== 'bubble' && sidebarView !== 'images' && sidebarView !== 'documents';
	const hasGlobalSearchResults = canShowGlobalSearchResults && Boolean(deferredSearchQuery);

	/** Ends the search after something in it was opened. Unlike clearSearch, leaves busy alone. */
	const clearSearchAfterOpening = React.useCallback((): void => {
		setSearchQuery('');
		setSearchResults([]);
		setSearchResultsError(null);
		setSearchResultsDegraded(false);
	}, []);

	return {
		searchQuery,
		setSearchQuery,
		deferredSearchQuery,
		searchResultsBusy,
		searchResultsError,
		searchResultsDegraded,
		filteredSearchResults,
		groupedSearchResults,
		searchFacets,
		searchFacetAxesWithRows,
		searchFacetSelection,
		setSearchFacetSelection,
		searchFacetsPanelId,
		setSearchFacetsOpen,
		showSearchFacetBar,
		canExpandSearchFacets,
		searchFacetsExpanded,
		formatSearchMatchLabel,
		formatSearchGroupLabel,
		hasGlobalSearchResults,
		clearSearch,
		clearSearchAfterOpening,
	};
}

export type GlobalSearch = ReturnType<typeof useGlobalSearch>;
