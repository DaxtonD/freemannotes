import * as Y from 'yjs';
import * as idb from 'lib0/indexeddb';
import * as promise from 'lib0/promise';
import { Observable } from 'lib0/observable';
import { PausableWrites } from './pausableWrites';

// y-indexeddb 9.0.12, our copy. MIT licence, (c) 2014 Kevin Jahns and RWTH Aachen University; the
// original is in node_modules/y-indexeddb. Same storage layout (an `updates` store of Yjs updates and
// a `custom` store), so it reads and writes exactly what the package does, and a phone that ran
// the package before carries on with the same databases.
//
// Two changes, both from one bug (pausableWrites.ts has the whole story):
//
// 1. pause() / resume(). While paused nothing opens a transaction: updates wait in memory, and the
//    first read and any compaction wait too. DocumentManager pauses every room when the page is
//    hidden and resumes it when it's back, so a copy of the app that Android freezes in the
//    background is never frozen holding a write lock that a newer copy then waits on for ever.
//
// 2. A database that can't be opened or read now emits 'error'. The package rejected a promise
//    nobody catches, so it emitted neither 'synced' nor 'error', and everything waiting on the room
//    waited for ever without a word. DocumentManager.waitForSynced already listened for 'error'.
//
// Only DocumentManager uses this. Bubble view's cross-workspace viewer and PDF markup still use the
// package: their rooms are short-lived and opened on purpose, not left behind in a paused copy.

const customStoreName = 'custom';
const updatesStoreName = 'updates';

export const PREFERRED_TRIM_SIZE = 500;

/** lib0's types say a stored value is string | number | ArrayBuffer | Date; the package has always
 *  stored Uint8Arrays, which IndexedDB accepts. Typing only, the bytes are unchanged. */
const stored = (update: Uint8Array): ArrayBuffer => update as unknown as ArrayBuffer;

/** As in the package: read every stored update and apply it, inside one readwrite transaction. */
export const fetchUpdates = (
	persistence: IndexeddbPersistence,
	beforeApplyUpdatesCallback: (store: IDBObjectStore) => void = () => {},
	afterApplyUpdatesCallback: (store: IDBObjectStore) => void = () => {},
): Promise<IDBObjectStore> => {
	const [updatesStore] = idb.transact(persistence.db as IDBDatabase, [updatesStoreName]);
	return idb.getAll(updatesStore, idb.createIDBKeyRangeLowerBound(persistence._dbref, false))
		.then((updates) => {
			if (!persistence._destroyed) {
				beforeApplyUpdatesCallback(updatesStore);
				Y.transact(persistence.doc, () => {
					updates.forEach((value) => Y.applyUpdate(persistence.doc, value as Uint8Array));
				}, persistence, false);
				afterApplyUpdatesCallback(updatesStore);
			}
		})
		.then(() => idb.getLastKey(updatesStore).then((lastKey) => { persistence._dbref = (lastKey as number) + 1; }))
		.then(() => idb.count(updatesStore).then((count) => { persistence._dbsize = count; }))
		.then(() => updatesStore);
};

/** As in the package: write the whole document as one update and drop the ones it replaces. */
export const storeState = (persistence: IndexeddbPersistence, forceStore = true): Promise<void> =>
	fetchUpdates(persistence).then((updatesStore) => {
		if (forceStore || persistence._dbsize >= PREFERRED_TRIM_SIZE) {
			idb.addAutoKey(updatesStore, stored(Y.encodeStateAsUpdate(persistence.doc)))
				.then(() => idb.del(updatesStore, idb.createIDBKeyRangeUpperBound(persistence._dbref, true)))
				.then(() => idb.count(updatesStore).then((count) => { persistence._dbsize = count; }));
		}
	});

export const clearDocument = (name: string): Promise<void> => idb.deleteDB(name);

export class IndexeddbPersistence extends Observable<string> {
	doc: Y.Doc;
	name: string;
	_dbref = 0;
	_dbsize = 0;
	_destroyed = false;
	db: IDBDatabase | null = null;
	synced = false;
	/** Set when the database couldn't be opened or read (and 'error' was emitted). */
	failed = false;
	_db: Promise<IDBDatabase>;
	whenSynced: Promise<IndexeddbPersistence>;
	/** Debounce for compaction, as in the package (a write-coalescing delay, not a guess at the network). */
	_storeTimeout = 1000;
	_storeTimeoutId: ReturnType<typeof setTimeout> | null = null;
	private readonly writes: PausableWrites;
	private readonly _storeUpdate: (update: Uint8Array, origin: unknown) => void;

	constructor(name: string, doc: Y.Doc, options: { paused?: boolean } = {}) {
		super();
		this.doc = doc;
		this.name = name;
		this.writes = new PausableWrites(Boolean(options.paused));
		this._db = idb.openDB(name, (db) => idb.createStores(db, [
			['updates', { autoIncrement: true }],
			['custom'],
		]));
		this.whenSynced = promise.create((resolve) => this.on('synced', () => resolve(this)));

		this._db.then((db) => {
			this.db = db;
			const beforeApplyUpdatesCallback = (updatesStore: IDBObjectStore): void => {
				void idb.addAutoKey(updatesStore, stored(Y.encodeStateAsUpdate(doc)));
			};
			const afterApplyUpdatesCallback = (): void => {
				if (this._destroyed) return;
				this.synced = true;
				this.emit('synced', [this]);
			};
			this.writes.whenRunning('fetch', () => {
				if (this._destroyed) return;
				// The first read stores the whole document before applying what's on disk, which
				// already includes anything held while it waited.
				this.writes.dropHeld();
				fetchUpdates(this, beforeApplyUpdatesCallback, afterApplyUpdatesCallback).catch((error) => this.fail(error));
			});
		}, (error) => this.fail(error));

		this._storeUpdate = (update, origin) => {
			if (origin === this) return;
			this.writes.save(update, (toWrite) => this.writeUpdate(toWrite));
		};
		doc.on('update', this._storeUpdate);
		this.destroy = this.destroy.bind(this);
		doc.on('destroy', this.destroy);
	}

	/** Updates waiting for resume (for the diagnostics). */
	get heldUpdates(): number {
		return this.writes.heldCount;
	}

	get paused(): boolean {
		return this.writes.isPaused;
	}

	/** Start nothing new against IndexedDB until resume(). What's already in flight finishes. */
	pause(): void {
		this.writes.pause();
	}

	/** Run what waited (first read, compaction), then write the held updates as one. */
	resume(): void {
		if (this._destroyed) return;
		this.writes.resume((update) => this.writeUpdate(update), (updates) => Y.mergeUpdates(updates));
	}

	private writeUpdate(update: Uint8Array): void {
		// As in the package: before the database is open, updates are not stored one by one. The
		// first read writes the whole document, which includes them.
		if (!this.db || this._destroyed) return;
		const [updatesStore] = idb.transact(this.db, [updatesStoreName]);
		void idb.addAutoKey(updatesStore, stored(update));
		this._dbsize += 1;
		if (this._dbsize >= PREFERRED_TRIM_SIZE) {
			if (this._storeTimeoutId !== null) clearTimeout(this._storeTimeoutId);
			this._storeTimeoutId = setTimeout(() => {
				this._storeTimeoutId = null;
				this.writes.whenRunning('compact', () => {
					if (!this._destroyed && this.db) void storeState(this, false).catch(() => undefined);
				});
			}, this._storeTimeout);
		}
	}

	private fail(error: unknown): void {
		if (this._destroyed) return;
		this.failed = true;
		this.emit('error', [error instanceof Error ? error : new Error(String(error))]);
	}

	destroy(): Promise<void> {
		if (this._storeTimeoutId !== null) clearTimeout(this._storeTimeoutId);
		// Held updates are written on the way out rather than lost. Rare (a room torn down while the
		// page is hidden) and the same write the package would have made straight away.
		const held = this.writes.drain();
		if (held.length > 0 && this.db && this.synced && !this._destroyed) {
			try {
				const [updatesStore] = idb.transact(this.db, [updatesStoreName]);
				void idb.addAutoKey(updatesStore, stored(held.length === 1 ? held[0] : Y.mergeUpdates(held)));
			} catch {
				// Closing anyway.
			}
		}
		this.doc.off('update', this._storeUpdate);
		this.doc.off('destroy', this.destroy);
		this._destroyed = true;
		return this._db.then((db) => { db.close(); }, () => undefined);
	}

	/** Destroys this instance and removes all data from IndexedDB. */
	clearData(): Promise<void> {
		return this.destroy().then(() => { void idb.deleteDB(this.name); });
	}

	get(key: string | number | ArrayBuffer | Date): Promise<unknown> {
		return this._db.then((db) => {
			const [custom] = idb.transact(db, [customStoreName], 'readonly');
			return idb.get(custom, key);
		});
	}

	set(key: string | number | ArrayBuffer | Date, value: string | number | ArrayBuffer | Date): Promise<unknown> {
		return this._db.then((db) => {
			const [custom] = idb.transact(db, [customStoreName]);
			return idb.put(custom, value, key);
		});
	}

	del(key: string | number | ArrayBuffer | Date): Promise<unknown> {
		return this._db.then((db) => {
			const [custom] = idb.transact(db, [customStoreName]);
			return idb.del(custom, key);
		});
	}
}
