/**
 * Trash, restore, archive or unarchive a note this device has never had a copy of, and have it stick.
 *
 * ## The bug
 *
 * `getDocWithSync` hands back a note as soon as IndexedDB has loaded it, which is the offline-first
 * promise and the right call almost everywhere. But a note this device has never opened (a big Keep
 * import done on the PC, then batch-trashed from the phone) loads as an EMPTY doc. Writing
 * `trashed: true` into that empty doc is a write that has never seen the creator's
 * `trashed: false`, so when the real copy turns up the two are CONCURRENT, and Yjs settles a
 * concurrent Y.Map write by client id: a coin toss. Measured with the real library (2,000 runs):
 * exactly half the trashes were silently undone and the note walked back onto the grid.
 *
 * No timing gate can fix that, because the problem isn't when we wrote, it's what we knew when we
 * wrote. So we remember what the user asked for, and once the real copy lands we check whether it
 * held. If it didn't, we write it again, and this time the write comes after the creator's, so it
 * wins outright.
 *
 * ## Offline
 *
 * The card still goes the instant it's pressed, online or not. The intent is kept in localStorage,
 * so trashing a never-opened note offline, closing the app and coming back days later still ends
 * with it in the trash once the server's copy finally arrives.
 *
 * Only the LATEST thing asked for a room is kept: trash then restore means restore.
 */
import * as Y from 'yjs';

export type StubNoteAction = 'trash' | 'restore' | 'archive' | 'unarchive';

const STORAGE_KEY = 'freemannotes.stubNoteWrites.v1';
/** A batch of a thousand never-opened notes is the realistic ceiling; past this the oldest are dropped. */
const MAX_ENTRIES = 5000;

type Store = Record<string, StubNoteAction>;

function readStore(): Store {
	try {
		if (typeof localStorage === 'undefined') return {};
		const raw = localStorage.getItem(STORAGE_KEY);
		const parsed = raw ? JSON.parse(raw) : null;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Store : {};
	} catch {
		return {};
	}
}

function writeStore(store: Store): void {
	try {
		if (typeof localStorage === 'undefined') return;
		const rooms = Object.keys(store);
		if (rooms.length === 0) {
			localStorage.removeItem(STORAGE_KEY);
			return;
		}
		// Insertion order is preserved for string keys, so the first ones are the oldest.
		const trimmed: Store = {};
		for (const room of rooms.slice(-MAX_ENTRIES)) trimmed[room] = store[room];
		localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
	} catch {
		// Storage full or blocked: the write itself still happened, it just loses its safety net.
	}
}

export function rememberStubAction(room: string, action: StubNoteAction): void {
	const store = readStore();
	delete store[room]; // re-insert so it counts as the newest
	store[room] = action;
	writeStore(store);
}

export function readStubAction(room: string): StubNoteAction | null {
	return readStore()[room] ?? null;
}

export function forgetStubAction(room: string): void {
	const store = readStore();
	if (!(room in store)) return;
	delete store[room];
	writeStore(store);
}

/** Did what the user asked for survive the merge? */
export function stubActionHolds(doc: Y.Doc, action: StubNoteAction): boolean {
	const metadata = doc.getMap<unknown>('metadata');
	const trashed = metadata.get('trashed') === true;
	const archived = metadata.get('archived') === true;
	switch (action) {
		case 'trash': return trashed;
		case 'restore': return !trashed;
		case 'archive': return archived && !trashed;
		case 'unarchive': return !archived;
	}
}

const watched = new WeakMap<Y.Doc, (update: Uint8Array, origin: unknown, doc: Y.Doc, tr: Y.Transaction) => void>();

/**
 * Once `doc` stops being a stub, check the remembered action for `room` held, and re-apply it if not.
 *
 * Triggered by content arriving, not by any particular transport: the live socket and the bulk
 * first-load fetch both deliver a note's first real copy, and either can win.
 */
export function watchStubNote(args: {
	room: string;
	doc: Y.Doc;
	isStub: (doc: Y.Doc) => boolean;
	apply: (doc: Y.Doc, action: StubNoteAction) => void;
}): void {
	const { room, doc, isStub, apply } = args;
	const settle = (): void => {
		const action = readStubAction(room);
		if (!action) return;
		forgetStubAction(room);
		if (!stubActionHolds(doc, action)) apply(doc, action);
	};
	if (!isStub(doc)) {
		settle();
		return;
	}
	if (watched.has(doc)) return;
	const onUpdate = (_update: Uint8Array, _origin: unknown, _doc: Y.Doc, tr: Y.Transaction): void => {
		if (tr.local || isStub(doc)) return;
		doc.off('update', onUpdate);
		watched.delete(doc);
		// After the transaction that brought the copy has finished. A microtask, not a delay: it
		// runs before React paints, so a lost trash never flashes the card back on screen.
		queueMicrotask(settle);
	};
	watched.set(doc, onUpdate);
	doc.on('update', onUpdate);
}
