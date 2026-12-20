import { NOTE_STATES_PER_REQUEST, type NoteStatesAnswer } from './noteStatesApi';
import { RequestError } from './patientFetch';

/**
 * Notes this device has never had, waiting to be fetched in bulk.
 *
 * They used to get a live connection each. That's a handshake per note, the server path manages four
 * to seven of those a second, and browsers stop at about 255 connections altogether: 1,343 imported
 * notes took seven minutes. Here they go a hundred to a request, the ones on screen first.
 *
 * This only decides what to ask for and when. It knows nothing about documents, so the rules can be
 * tested without a browser (tests/first-load-queue.test.js). DocumentManager does the merging.
 */

/** Two at a time keeps a slow link busy between answers and still leaves room for photos. */
const MAX_REQUESTS = 2;
/**
 * The second request waits until it has this many notes to ask for. The first never waits: notes turn
 * up here one by one as the device finishes looking for its own copies, and asking for the first one
 * straight away gives the rest time to gather.
 */
const WORTH_A_SECOND_REQUEST = 50;
const LONGEST_WAIT_MS = 30_000;

export type FirstLoadAnswer = {
	roomName: string;
	/** Null when the server has nothing here for us. */
	state: Uint8Array | null;
};

export type FirstLoadDeps = {
	load: (roomNames: readonly string[], signal: AbortSignal) => Promise<NoteStatesAnswer>;
	/** Negative when the left one is wanted sooner. Ties go in the order they were asked for. */
	compare: (left: string, right: string) => number;
	onAnswers: (answers: readonly FirstLoadAnswer[]) => void;
	/** The server won't do this (an older one, say), so these need to be fetched the old way. */
	onRefused: (roomNames: readonly string[]) => void;
	/** Started or stopped getting anywhere. */
	onChange: () => void;
};

export class FirstLoadQueue {
	/** Everything not answered yet, including what's being asked for right now. */
	private readonly waiting = new Set<string>();
	private readonly asking = new Map<AbortController, readonly string[]>();
	private enabled = false;
	private refused = false;
	private failures = 0;
	private retryTimer: ReturnType<typeof setTimeout> | null = null;

	public constructor(private readonly deps: FirstLoadDeps) {}

	/** Connected, and the last thing we tried worked. While this is false nothing should wait for us. */
	public get running(): boolean {
		return this.enabled && !this.refused && this.failures === 0;
	}

	public has(roomName: string): boolean {
		return this.waiting.has(roomName);
	}

	/** False when the server doesn't do this, and the caller has to fetch the note some other way. */
	public add(roomName: string): boolean {
		if (this.refused) return false;
		this.waiting.add(roomName);
		this.pump();
		return true;
	}

	public remove(roomName: string): void {
		this.waiting.delete(roomName);
	}

	public clear(): void {
		this.waiting.clear();
		this.stopAsking();
	}

	/** On once somebody's signed in and online. A fresh start is also a fresh chance for the server. */
	public setEnabled(enabled: boolean): void {
		if (this.enabled === enabled) return;
		this.enabled = enabled;
		this.refused = false;
		this.startOver();
		this.deps.onChange();
	}

	/**
	 * Drop whatever is in the air and ask again now. For when a device wakes up or finds a network: a
	 * request from before that can hang for minutes without ever failing.
	 */
	public retryNow(): void {
		if (!this.enabled || this.refused) return;
		const wasFailing = this.failures > 0;
		this.startOver();
		if (wasFailing) this.deps.onChange();
	}

	private startOver(): void {
		this.failures = 0;
		this.stopAsking();
		this.pump();
	}

	private stopAsking(): void {
		if (this.retryTimer !== null) clearTimeout(this.retryTimer);
		this.retryTimer = null;
		const controllers = [...this.asking.keys()];
		this.asking.clear();
		for (const controller of controllers) controller.abort();
	}

	private pump(): void {
		while (this.enabled && !this.refused && this.retryTimer === null) {
			const asked = new Set([...this.asking.values()].flat());
			const ready = [...this.waiting].filter((roomName) => !asked.has(roomName));
			if (ready.length === 0) return;
			if (this.asking.size > 0 && (this.failures > 0 || this.asking.size >= MAX_REQUESTS || ready.length < WORTH_A_SECOND_REQUEST)) return;
			// Array.sort is stable, so notes nobody is looking at keep the order they were asked for in.
			const batch = ready.sort(this.deps.compare).slice(0, NOTE_STATES_PER_REQUEST);
			const controller = new AbortController();
			this.asking.set(controller, batch);
			void this.ask(controller, batch);
		}
	}

	private async ask(controller: AbortController, batch: readonly string[]): Promise<void> {
		try {
			const { states, later } = await this.deps.load(batch, controller.signal);
			// Cancelled, and the answer arrived anyway. Whoever cancelled has already started over.
			if (!this.asking.delete(controller)) return;
			const unsent = new Set(later);
			const answers = batch
				.filter((roomName) => !unsent.has(roomName) && this.waiting.delete(roomName))
				.map((roomName) => ({ roomName, state: states.get(roomName) ?? null }));
			const wasFailing = this.failures > 0;
			this.failures = 0;
			this.deps.onAnswers(answers);
			if (wasFailing) this.deps.onChange();
		} catch (error) {
			if (!this.asking.delete(controller)) return;
			if (error instanceof RequestError && error.status < 500 && error.status !== 408 && error.status !== 429) {
				this.refuse();
				return;
			}
			this.failures += 1;
			if (this.retryTimer !== null) clearTimeout(this.retryTimer);
			this.retryTimer = setTimeout(() => {
				this.retryTimer = null;
				this.pump();
			}, Math.min(LONGEST_WAIT_MS, 1000 * 2 ** (this.failures - 1)));
			if (this.failures === 1) this.deps.onChange();
			return;
		}
		this.pump();
	}

	private refuse(): void {
		const left = [...this.waiting];
		this.refused = true;
		this.clear();
		this.deps.onRefused(left);
		this.deps.onChange();
	}
}
