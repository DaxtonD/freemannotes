// Holds IndexedDB work while the app is in the background, and lets it go when the app is back.
//
// Why: Android pauses ("freezes") a backgrounded page, and a page frozen in the middle of an
// IndexedDB write keeps that write's lock on the note's database for as long as it stays frozen.
// A share then opens a fresh copy of the app, which asks for the same note, waits behind the frozen
// copy's lock, and waits for ever: "Adding…", then "Loading editor…" until the cache is cleared.
// Measured on his phone 2026-12-22 (?syncDiag=1: one room's storage never finished loading, no
// error, a fresh copy of the app) and reproduced in Playwright by freezing a page that holds a
// write on Grocery List: the second page sat on "Loading editor…" for good.
//
// A hidden page still runs for a while before it's frozen, so the fix is to start nothing new once
// it's hidden: whatever was already in flight finishes in that time, and by the moment the page is
// frozen it holds no lock. What would have been written waits here, in memory, and goes in on the
// way back. Nothing is lost that matters: nobody edits a hidden page, and what arrives from others
// while it's hidden is on the server too.
//
// Kept apart from the IndexedDB code (yIndexeddb.ts) so the rules can be tested in Node.

export class PausableWrites {
	private paused: boolean;
	private held: Uint8Array[] = [];
	/** Other work that opens a transaction (the first read, a compaction), latest per kind. */
	private heldActions = new Map<string, () => void>();

	constructor(paused = false) {
		this.paused = paused;
	}

	get isPaused(): boolean {
		return this.paused;
	}

	/** How many updates are waiting (for the diagnostics). */
	get heldCount(): number {
		return this.held.length;
	}

	/** An update to save: written now, or held until resume. */
	save(update: Uint8Array, write: (update: Uint8Array) => void): void {
		if (this.paused) {
			this.held.push(update);
			return;
		}
		write(update);
	}

	/**
	 * Anything else that opens a transaction: run now, or on resume. A second one of the same kind
	 * while held replaces the first (two compactions in a row are one compaction).
	 */
	whenRunning(kind: string, action: () => void): void {
		if (!this.paused) {
			action();
			return;
		}
		this.heldActions.delete(kind);
		this.heldActions.set(kind, action);
	}

	pause(): void {
		this.paused = true;
	}

	/**
	 * Back in the foreground: held actions first, in the order they were asked for, then the held
	 * updates as ONE write (merged), so coming back costs one transaction per note, not one per
	 * update. `write` may decline (no database yet): see dropHeld.
	 */
	resume(write: (update: Uint8Array) => void, merge: (updates: Uint8Array[]) => Uint8Array): void {
		if (!this.paused) return;
		this.paused = false;
		const actions = Array.from(this.heldActions.values());
		this.heldActions.clear();
		for (const action of actions) action();
		const held = this.drain();
		if (held.length === 0) return;
		write(held.length === 1 ? held[0] : merge(held));
	}

	/**
	 * Forget the held updates. For when the next write is the whole document anyway (the first read
	 * stores the full state before applying what's on disk), which already includes them.
	 */
	dropHeld(): void {
		this.held = [];
	}

	/** Takes the held updates out (for a provider being destroyed). */
	drain(): Uint8Array[] {
		const held = this.held;
		this.held = [];
		return held;
	}
}
