// Where each encrypted room's place in the relay's log is kept between sessions
// (EncryptedRelayProvider's RelaySyncStateStore).
//
// Its own small IndexedDB database rather than a store inside each room's y-indexeddb copy. That's
// safe because the provider never trusts a saved position the document doesn't back up: on connect
// it checks that the document holds everything the saved state vector says the server has, and
// starts over from the checkpoint if not. So a position that outlives its document (cleared site
// data for one database and not the other, a crash between two writes) costs a re-download, never
// a skipped update.
//
// Forgetting positions is always safe for the same reason, which is why signing out simply clears
// every one of them.

import type { RelaySyncState, RelaySyncStateStore } from './EncryptedRelayProvider';

const DB_NAME = 'freemannotes-e2ee-relay-v1';
const STORE = 'position';

export function createMemoryRelaySyncStateStore(): RelaySyncStateStore & { clear(): Promise<void> } {
	const rows = new Map<string, RelaySyncState>();
	return {
		async load(roomId) {
			const row = rows.get(roomId);
			return row ? { ...row } : null;
		},
		async save(roomId, state) {
			rows.set(roomId, { ...state });
		},
		async clear() {
			rows.clear();
		},
	};
}

function promised<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

export function createIndexedDbRelaySyncStateStore(factory: IDBFactory = indexedDB): RelaySyncStateStore & { clear(): Promise<void> } {
	let opening: Promise<IDBDatabase> | null = null;
	const open = (): Promise<IDBDatabase> => {
		if (!opening) {
			opening = new Promise<IDBDatabase>((resolve, reject) => {
				const request = factory.open(DB_NAME, 1);
				request.onupgradeneeded = () => {
					if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
				};
				request.onsuccess = () => {
					const db = request.result;
					db.onversionchange = () => {
						db.close();
						opening = null;
					};
					resolve(db);
				};
				request.onerror = () => reject(request.error);
				request.onblocked = () => reject(new Error('the relay position store is held open by another tab'));
			});
			opening.catch(() => {
				opening = null;
			});
		}
		return opening;
	};

	return {
		async load(roomId) {
			const db = await open();
			const row = await promised(db.transaction(STORE, 'readonly').objectStore(STORE).get(roomId));
			if (!row || typeof row !== 'object') return null;
			const { generation, after, serverStateVector } = row as RelaySyncState;
			if (!Number.isInteger(generation) || !Number.isInteger(after)) return null;
			return { generation, after, serverStateVector: serverStateVector instanceof Uint8Array ? serverStateVector : null };
		},
		async save(roomId, state) {
			const db = await open();
			const tx = db.transaction(STORE, 'readwrite');
			tx.objectStore(STORE).put({ ...state }, roomId);
			await new Promise<void>((resolve, reject) => {
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error);
				tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
			});
		},
		async clear() {
			const db = await open();
			const tx = db.transaction(STORE, 'readwrite');
			tx.objectStore(STORE).clear();
			await new Promise<void>((resolve, reject) => {
				tx.oncomplete = () => resolve();
				tx.onerror = () => reject(tx.error);
				tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
			});
		},
	};
}

let browserStore: (RelaySyncStateStore & { clear(): Promise<void> }) | null = null;

export function deviceRelaySyncStateStore(): RelaySyncStateStore & { clear(): Promise<void> } {
	if (!browserStore) browserStore = createIndexedDbRelaySyncStateStore();
	return browserStore;
}
