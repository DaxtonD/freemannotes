import React from 'react';

/**
 * Loads per-note attachment lists for a gallery: what this device has first, then what the server
 * says, each note at most once per round, no matter how often the gallery's note list changes.
 *
 * Why it's a thing: the gallery's list of notes is recomputed every time another note finishes
 * loading, which on open is roughly once per note in the workspace. The old loader was an effect
 * keyed on that list, so it restarted from the top a thousand times while the gallery opened, and
 * each restart re-read and re-asked about everything before it. That (plus asking about one note
 * per request) is how 75 photos took 20 seconds.
 *
 * So instead:
 * - `sync(ids)` takes the current list. Only ids never seen before do any work.
 * - New ids are read from the device straight away (`readStored`), and only then queued for the
 *   server, so what's here is always on screen before anything is asked.
 * - One request runs at a time. Ids that turn up while it's out wait for the next one, so a burst
 *   of new ids becomes one request instead of many. That's coalescing by "a request is already out",
 *   which works the same on gigabit and on two bars; there's no timer in here to get wrong.
 * - `refreshAll()` asks the server about everything again (coming back online). It still goes in
 *   chunks through the same queue.
 */
export class IncrementalDocLoader {
	private readonly storedSeen = new Set<string>();
	private readonly refreshQueued = new Set<string>();
	private queue: string[] = [];
	private running = false;
	private stopped = false;
	private current: readonly string[] = [];

	constructor(private readonly handlers: {
		readStored: (docIds: string[]) => Promise<void>;
		refresh: (docIds: string[]) => Promise<void>;
		chunkSize: number;
	}) {}

	/** The gallery's current notes. Returns a promise for the device read of any new ones. */
	sync(docIds: readonly string[]): Promise<void> {
		this.current = docIds;
		const fresh = docIds.filter((id) => id && !this.storedSeen.has(id));
		if (fresh.length === 0 || this.stopped) return Promise.resolve();
		for (const id of fresh) this.storedSeen.add(id);
		return this.handlers.readStored(fresh)
			.catch(() => undefined)
			.then(() => {
				if (this.stopped) return;
				this.enqueue(fresh);
			});
	}

	/** Ask the server about every current note again. */
	refreshAll(): void {
		if (this.stopped) return;
		this.refreshQueued.clear();
		this.enqueue(this.current.filter((id) => this.storedSeen.has(id)));
	}

	stop(): void {
		this.stopped = true;
		this.queue = [];
	}

	/** True while a server request is out or waiting. For tests and a "still checking" hint. */
	get busy(): boolean {
		return this.running || this.queue.length > 0;
	}

	private enqueue(ids: readonly string[]): void {
		for (const id of ids) {
			if (this.refreshQueued.has(id)) continue;
			this.refreshQueued.add(id);
			this.queue.push(id);
		}
		void this.pump();
	}

	private async pump(): Promise<void> {
		if (this.running) return;
		this.running = true;
		try {
			while (!this.stopped && this.queue.length > 0) {
				const chunk = this.queue.splice(0, this.handlers.chunkSize);
				await this.handlers.refresh(chunk).catch(() => undefined);
			}
		} finally {
			this.running = false;
		}
	}
}

/**
 * React wrapper. `resetKey` starts over (another user); the loader is otherwise kept for the life
 * of the gallery, which is the point. Handlers are read through a ref, so they can close over
 * fresh props without restarting anything.
 */
export function useIncrementalDocLoader(args: {
	docIds: readonly string[];
	resetKey: string;
	readStored: (docIds: string[]) => Promise<void>;
	refresh: (docIds: string[]) => Promise<void>;
	chunkSize: number;
}): { refreshAll: () => void } {
	const handlersRef = React.useRef(args);
	handlersRef.current = args;
	const loaderRef = React.useRef<IncrementalDocLoader | null>(null);

	React.useEffect(() => {
		const loader = new IncrementalDocLoader({
			readStored: (ids) => handlersRef.current.readStored(ids),
			refresh: (ids) => handlersRef.current.refresh(ids),
			chunkSize: args.chunkSize,
		});
		loaderRef.current = loader;
		return () => {
			loader.stop();
			if (loaderRef.current === loader) loaderRef.current = null;
		};
	}, [args.resetKey, args.chunkSize]);

	const signature = args.docIds.join('|');
	React.useEffect(() => {
		void loaderRef.current?.sync(handlersRef.current.docIds);
		// Keyed on the ids' content, not the array: the array is rebuilt on every render upstream.
	}, [signature, args.resetKey, args.chunkSize]);

	const refreshAll = React.useCallback(() => loaderRef.current?.refreshAll(), []);
	return { refreshAll };
}
