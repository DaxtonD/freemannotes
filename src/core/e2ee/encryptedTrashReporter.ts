// Telling the server when an encrypted note goes into or out of the trash (plan decisions 15, 45b).
//
// The server can't read "trashed" out of an encrypted note, and the 30-day auto-delete, the
// reminder guard and the trash dates depend on it. So whenever a note is trashed or restored here,
// this sends POST /api/e2ee/trash {room, trashed}, and the server stamps the time from its own clock.
//
// Offline-first: what can't be sent waits in localStorage, the LATEST state per room (trash then
// restore offline sends one "restored", not two requests), and goes when the device is back online.
// A time is never sent, so a late send can't shorten anything: the server's clock starts when the
// request arrives, which errs on the side of keeping a note longer.

import { fetchWithTimeout } from '../network';

const STORAGE_PREFIX = 'freemannotes.encryptedTrashState.v1:';
// Giving up only decides when a slow send falls back to the queue: the request is idempotent, so one
// that timed out after the server got it repeats harmlessly. Generous, because the work is tiny.
const SEND_TIMEOUT_MS = 15000;

type Pending = Record<string, boolean>;

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

function readPending(userId: string): Pending {
	try {
		const raw = localStorage.getItem(storageKey(userId));
		const parsed: unknown = raw ? JSON.parse(raw) : null;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		const out: Pending = {};
		for (const [room, trashed] of Object.entries(parsed as Record<string, unknown>)) {
			if (typeof room === 'string' && room && typeof trashed === 'boolean') out[room] = trashed;
		}
		return out;
	} catch {
		return {};
	}
}

function writePending(userId: string, pending: Pending): void {
	try {
		if (Object.keys(pending).length === 0) localStorage.removeItem(storageKey(userId));
		else localStorage.setItem(storageKey(userId), JSON.stringify(pending));
	} catch {
		// Storage full or off: the note itself still says it's trashed; only the server's date waits.
	}
}

/** Answers that settle a room for good: done, or never going to be accepted. */
function isFinal(status: number): boolean {
	return (status >= 200 && status < 300) || status === 400 || status === 403 || status === 404 || status === 409 || status === 410;
}

const flushing = new Map<string, Promise<void>>();

/** Sends what's waiting for this person. One run at a time; a second call joins the first. */
export function flushEncryptedTrash(userId: string): Promise<void> {
	if (!userId) return Promise.resolve();
	const running = flushing.get(userId);
	if (running) return running;
	const run = (async () => {
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		const pending = readPending(userId);
		for (const [room, trashed] of Object.entries(pending)) {
			let status = 0;
			try {
				const response = await fetchWithTimeout('/api/e2ee/trash', {
					method: 'POST',
					credentials: 'include',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ room, trashed }),
					timeoutMs: SEND_TIMEOUT_MS,
					requestName: 'e2ee-trash',
				});
				status = response.status;
			} catch {
				// Unreachable: everything left stays for the next try.
				return;
			}
			if (!isFinal(status)) continue;
			// Only if nobody changed it meanwhile (trashed, then restored while this was in flight).
			const now = readPending(userId);
			if (now[room] === trashed) {
				delete now[room];
				writePending(userId, now);
			}
		}
	})().finally(() => flushing.delete(userId));
	flushing.set(userId, run);
	return run;
}

/** Remembers the note's latest state and tries to send it now. */
export function reportEncryptedTrash(userId: string, room: string, trashed: boolean): void {
	if (!userId || !room) return;
	const pending = readPending(userId);
	pending[room] = trashed;
	writePending(userId, pending);
	// A run already going read the queue before this change: go again once it's done.
	const running = flushing.get(userId);
	if (running) void running.then(() => flushEncryptedTrash(userId));
	else void flushEncryptedTrash(userId);
}

export function hasPendingEncryptedTrash(userId: string): boolean {
	return Object.keys(readPending(userId)).length > 0;
}

// Not cleared on sign-out, on purpose: like offline uploads, it waits for the same person to sign in
// again. Dropping it would leave the server without the trash date, so the note would never be
// auto-deleted. It holds room ids and a flag, nothing of the note.
