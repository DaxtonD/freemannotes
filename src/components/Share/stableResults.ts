// Search results that hold still. The "Save to" screen searches the device first and the server
// second, so results for one query arrive in two or three batches. The global search merges each
// batch and re-sorts the lot, which is fine for reading, but here the user is about to TAP a row:
// a server result that sorts above the row under their finger pushes it down just as the finger
// lands, and the share goes into the wrong note.
//
// So: while the query is the same, the rows already on screen keep their places (their details may
// update, which is how a row greys out in place when the server says it's view-only), and anything
// new goes underneath. Only typing starts a fresh, sorted list. Typing changing the list right under
// the field you're typing in is the obvious result of what you just did; a list moving by itself
// is not. (PROJECT_PHILOSOPHY.md, "The Interface Must Not Move Under the User".)

/**
 * The rows to show after a new batch for the SAME query: everything shown, in place (updated from
 * the batch when it has them), then the batch's new rows in the batch's own order.
 */
export function keepPlaces<T>(shown: readonly T[], incoming: readonly T[], keyOf: (row: T) => string): T[] {
	const incomingByKey = new Map<string, T>();
	for (const row of incoming) {
		const key = keyOf(row);
		if (!incomingByKey.has(key)) incomingByKey.set(key, row);
	}
	const out: T[] = [];
	const seen = new Set<string>();
	for (const row of shown) {
		const key = keyOf(row);
		if (seen.has(key)) continue;
		seen.add(key);
		// A row the new batch doesn't have stays anyway: closing its gap would move every row below.
		out.push(incomingByKey.get(key) ?? row);
	}
	for (const [key, row] of incomingByKey) {
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(row);
	}
	return out;
}

export type StableResults<T> = { query: string; rows: T[] };

/**
 * The next list, given what's shown, the query that batch belongs to, and the batch (already sorted
 * the way a fresh list should be). A batch for a different query than the one shown replaces it.
 */
export function nextStableResults<T>(current: StableResults<T>, query: string, batch: readonly T[], keyOf: (row: T) => string): StableResults<T> {
	if (current.query !== query) return { query, rows: keepPlaces([], batch, keyOf) };
	return { query, rows: keepPlaces(current.rows, batch, keyOf) };
}
