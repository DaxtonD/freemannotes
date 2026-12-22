import React from 'react';
import type { DocumentManager } from '../../core/DocumentManager';
import { searchNotes, type NoteSearchResult } from '../../core/noteMediaApi';
import type { SharedNotePlacement } from '../../core/noteShareApi';
import { searchLoadedNotes, searchOfflineNotes } from '../../core/offlineSearch';
import { mergeSearchResults } from '../../core/searchResultMerge';
import type { CollectionRecord } from '../../services/collectionService';
import type { LabelRecord } from '../../services/labelService';
import { targetFromSearchResult, type ShareTarget } from './shareTargets';
import { nextStableResults, type StableResults } from './stableResults';

// Search for the "Save to" screen: every workspace, like the global search, in the same three
// passes (notes already in memory at once, then this device's index and the server side by side).
// It runs its own copy rather than borrowing useGlobalSearch, which belongs to App's header and
// carries filter chips and gallery rules this screen has no use for.
//
// The difference that matters is in what it does with the batches: see stableResults.ts. Rows on
// screen hold their places while the query stays the same; late ones go underneath.

/** Same patience as the global search, for the same reason: the device's results are already up. */
const REMOTE_TIMEOUT_MS = 12000;
/** Typing has to pause this long before the device index and the server are asked. A human pause. */
const DEBOUNCE_MS = 250;

type Args = {
	query: string;
	manager: DocumentManager;
	authUserId: string | null;
	workspaceId: string | null;
	workspaceName: string | null;
	workspaceCanEdit: boolean;
	collections: readonly CollectionRecord[];
	labels: readonly LabelRecord[];
	sharedPlacements: readonly SharedNotePlacement[];
	offlineMode: boolean;
};

export type ShareNoteSearch = {
	/** The rows for `query`, or for the last query anything came back for while a new one runs. */
	rows: readonly ShareTarget[];
	/** Nothing back yet for the current query. */
	busy: boolean;
	/** The server wasn't asked or didn't answer: only notes on this device were searched. */
	deviceOnly: boolean;
	/** The query `rows` belong to. */
	rowsQuery: string;
};

const keyOf = (target: ShareTarget): string => target.docId;

function toTargets(results: readonly NoteSearchResult[]): ShareTarget[] {
	const out: ShareTarget[] = [];
	for (const result of results) {
		const target = targetFromSearchResult(result);
		if (target) out.push(target);
	}
	return out;
}

export function useShareNoteSearch(args: Args): ShareNoteSearch {
	const query = args.query.trim();
	const [results, setResults] = React.useState<StableResults<ShareTarget>>({ query: '', rows: [] });
	const [busy, setBusy] = React.useState(false);
	const [deviceOnly, setDeviceOnly] = React.useState(false);

	// Read through a ref so a parent re-render (new array identities for the same lists) doesn't
	// restart the search and throw away the batches already shown.
	const argsRef = React.useRef(args);
	argsRef.current = args;

	React.useEffect(() => {
		if (!query) {
			setResults({ query: '', rows: [] });
			setBusy(false);
			setDeviceOnly(false);
			return;
		}
		const current = argsRef.current;
		let cancelled = false;
		const searchArgs = {
			manager: current.manager,
			query,
			authUserId: current.authUserId,
			activeWorkspaceId: current.workspaceId,
			activeWorkspaceName: current.workspaceName,
			collections: current.collections,
			labels: current.labels,
			sharedPlacements: current.sharedPlacements,
			activeWorkspaceCanEdit: current.workspaceCanEdit,
		};
		setBusy(true);

		const publish = (batch: readonly NoteSearchResult[]): void => {
			// An empty batch says nothing yet: the other side may still find something. Publishing it
			// would blank the last query's rows for a moment on every keystroke.
			if (cancelled || batch.length === 0) return;
			setResults((shown) => nextStableResults(shown, query, toTargets(batch), keyOf));
		};

		// Pass 1: notes already in memory, straight away, so typing feels live.
		void searchLoadedNotes(searchArgs).then((fast) => {
			publish(mergeSearchResults([], fast, query));
			if (fast.length > 0 && !cancelled) setBusy(false);
		}).catch(() => undefined);

		const remoteAbort = new AbortController();
		const timer = window.setTimeout(() => {
			const skipRemote = current.offlineMode || (typeof navigator !== 'undefined' && navigator.onLine === false);
			let local: readonly NoteSearchResult[] = [];
			let remote: readonly NoteSearchResult[] = [];
			let remoteFailed = skipRemote;
			let localDone = false;
			let remoteDone = skipRemote;
			const settle = (): void => {
				if (cancelled) return;
				// Each side is merged in as it lands. The merge sorts, but nextStableResults only uses
				// that order for rows not already on screen.
				publish(mergeSearchResults(remote, local, query));
				if (localDone && remoteDone) {
					setBusy(false);
					setDeviceOnly(remoteFailed);
					// The query changed under nothing: say so, rather than show the last query's rows.
					setResults((shown) => (shown.query === query ? shown : { query, rows: [] }));
				}
			};
			void searchOfflineNotes(searchArgs)
				.then((found) => { local = found; })
				.catch(() => undefined)
				.finally(() => { localDone = true; settle(); });
			if (!skipRemote) {
				void searchNotes(query, { signal: remoteAbort.signal, timeoutMs: REMOTE_TIMEOUT_MS })
					.then((response) => { remote = response.results; })
					.catch(() => { remoteFailed = true; })
					.finally(() => { remoteDone = true; settle(); });
			}
		}, DEBOUNCE_MS);

		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			remoteAbort.abort();
		};
	}, [query]);

	return { rows: results.rows, busy, deviceOnly, rowsQuery: results.query };
}
