// Where this device keeps a person's encrypted-workspaces keys (plan section 2, decisions 20 and 30).
//
// One IndexedDB database, `freemannotes-e2ee-v1`, with two stores:
//   person         one row per person signed in here: their identity, this device's keys, the
//                  recovery master key, and the setup the server hasn't confirmed yet
//   workspaceKey   each workspace key sealed to this device, exactly as the server keeps it
//
// What's kept how, and why:
//   - This device's X25519 private key is a NON-extractable CryptoKey: usable here, never readable
//     as bytes by any script. Its ML-KEM half is plain bytes (it comes from a JavaScript library,
//     decision 13); the hybrid means that half alone opens nothing.
//   - The identity private key is an EXTRACTABLE CryptoKey, because it has to travel to your own
//     next device through the check (phase 4). Matrix keeps its cross-signing keys the same way.
//   - The recovery master key is bytes, so a second encrypted workspace can get its recovery copy
//     without asking for the phrase again ("your recovery phrase covers it", canvas screen 2b).
//   - Workspace keys stay SEALED here, as the server has them, and are opened into memory when a
//     workspace is used. Opening one is a key exchange; it costs a millisecond or two.
//
// None of this protects against someone using the unlocked device or running script in this page:
// they could use any key here whether or not it can be read out. Encryption protects notes from the
// server, its admin and its backups (decision 20). Signing out deletes this person's rows.
//
// Tests use the memory backend; the browser uses IndexedDB. Both store the same shapes.

import type { Bytes } from '../crypto/bytes';

export interface StoredDevice {
	/** 16 bytes, from the public keys (deviceKeys.ts). */
	keyId: Bytes;
	/** The public keys as the server stores them and the identity signed them. */
	encoded: Bytes;
	x25519Private: CryptoKey;
	mlkemSecret: Bytes;
	/** The identity's signature over `encoded`. */
	signature: Bytes;
}

/** The first encrypted workspace's setup, as sent in POST /api/workspaces (server/e2eeKeys.js). */
export interface SetupPayload {
	identityPublicKey: string;
	identityWrapped: string;
	recoveryKit: string;
	devicePublicKeys: string;
	deviceSignature: string;
	appDeviceId: string;
}

export interface StoredPerson {
	userId: string;
	identityPublicKey: Bytes;
	identityPrivateKey: CryptoKey;
	recoveryMasterKey: Bytes;
	/**
	 * Which recovery phrase `recoveryMasterKey` belongs to: the server counts new phrases (plan decision
	 * 53), and a key from before one must never be sealed as the current one. Missing on rows kept
	 * before phase 5, when no phrase had ever been changed, so missing means 0.
	 */
	recoveryGeneration?: number;
	/**
	 * A new phrase this device has sent and not yet heard the answer to (recoveryChange.ts). Kept until
	 * the server is known to have it, or to have refused it: on a dropped connection the answer can be
	 * lost after the server stored it, and no other device would have this key for us.
	 */
	pendingRecovery?: { generation: number; recoveryMasterKey: Bytes } | null;
	device: StoredDevice;
	/**
	 * Sent with every encrypted workspace made here until the server has confirmed it once. Then a
	 * replay in any order works: the server accepts the same identity again and changes nothing.
	 */
	pendingSetup: SetupPayload | null;
	createdAt: string;
}

export interface StoredWorkspaceKey {
	userId: string;
	workspaceId: string;
	epoch: number;
	/** Sealed to this device (contentKeys.ts sealKeyForDevice). */
	sealed: Bytes;
	/** Whose identity signed it. Phase 3: always the person themselves. */
	senderUserId: string;
}

export interface KeyStore {
	getPerson(userId: string): Promise<StoredPerson | null>;
	putPerson(person: StoredPerson): Promise<void>;
	getWorkspaceKeys(userId: string, workspaceId: string): Promise<StoredWorkspaceKey[]>;
	putWorkspaceKey(key: StoredWorkspaceKey): Promise<void>;
	deleteWorkspaceKeys(userId: string, workspaceId: string): Promise<void>;
	/** The workspaces this device holds a key for, of one person's: each of them is encrypted. */
	listWorkspaceIds(userId: string): Promise<string[]>;
	/** Everything of one person's, for signing out. */
	deletePerson(userId: string): Promise<void>;
	/**
	 * One person's keys replaced in one step: the person, and every workspace key of theirs swapped for
	 * `workspaceKeys`. For setting this device up over keys it made offline that lost to another
	 * device's (becomeDevice.ts): the workspace keys are re-sealed to the new device keys, and a page
	 * that died between the two writes would leave them sealed to keys that no longer exist.
	 */
	replacePerson(person: StoredPerson, workspaceKeys: readonly StoredWorkspaceKey[]): Promise<void>;
}

const wkId = (userId: string, workspaceId: string, epoch: number) => `${userId}|${workspaceId}|${epoch}`;

export function createMemoryKeyStore(): KeyStore {
	const people = new Map<string, StoredPerson>();
	const keys = new Map<string, StoredWorkspaceKey>();
	return {
		async getPerson(userId) {
			return people.get(userId) ?? null;
		},
		async putPerson(person) {
			people.set(person.userId, person);
		},
		async getWorkspaceKeys(userId, workspaceId) {
			return [...keys.values()].filter((key) => key.userId === userId && key.workspaceId === workspaceId).sort((a, b) => a.epoch - b.epoch);
		},
		async putWorkspaceKey(key) {
			keys.set(wkId(key.userId, key.workspaceId, key.epoch), key);
		},
		async deleteWorkspaceKeys(userId, workspaceId) {
			for (const [id, key] of keys) if (key.userId === userId && key.workspaceId === workspaceId) keys.delete(id);
		},
		async listWorkspaceIds(userId) {
			return [...new Set([...keys.values()].filter((key) => key.userId === userId).map((key) => key.workspaceId))].sort();
		},
		async deletePerson(userId) {
			people.delete(userId);
			for (const [id, key] of keys) if (key.userId === userId) keys.delete(id);
		},
		async replacePerson(person, workspaceKeys) {
			for (const [id, key] of keys) if (key.userId === person.userId) keys.delete(id);
			people.set(person.userId, person);
			for (const key of workspaceKeys) keys.set(wkId(key.userId, key.workspaceId, key.epoch), key);
		},
	};
}

// ---- IndexedDB ----------------------------------------------------------------------------------

const DB_NAME = 'freemannotes-e2ee-v1';
const PERSON_STORE = 'person';
const WORKSPACE_KEY_STORE = 'workspaceKey';

function promised<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

function finished(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
	});
}

export function createIndexedDbKeyStore(factory: IDBFactory = indexedDB): KeyStore {
	let opening: Promise<IDBDatabase> | null = null;
	const open = (): Promise<IDBDatabase> => {
		if (!opening) {
			opening = new Promise<IDBDatabase>((resolve, reject) => {
				const request = factory.open(DB_NAME, 1);
				request.onupgradeneeded = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains(PERSON_STORE)) db.createObjectStore(PERSON_STORE, { keyPath: 'userId' });
					if (!db.objectStoreNames.contains(WORKSPACE_KEY_STORE)) {
						const store = db.createObjectStore(WORKSPACE_KEY_STORE, { keyPath: 'id' });
						store.createIndex('userId', 'userId');
						store.createIndex('userWorkspace', ['userId', 'workspaceId']);
					}
				};
				request.onsuccess = () => {
					const db = request.result;
					// Another tab upgrading or deleting the database: let go, open again next time.
					db.onversionchange = () => {
						db.close();
						opening = null;
					};
					resolve(db);
				};
				request.onerror = () => reject(request.error);
				request.onblocked = () => reject(new Error('the encryption key store is held open by another tab'));
			});
			opening.catch(() => {
				opening = null;
			});
		}
		return opening;
	};

	return {
		async getPerson(userId) {
			const db = await open();
			const row = await promised(db.transaction(PERSON_STORE, 'readonly').objectStore(PERSON_STORE).get(userId));
			return (row as StoredPerson | undefined) ?? null;
		},
		async putPerson(person) {
			const db = await open();
			const tx = db.transaction(PERSON_STORE, 'readwrite');
			tx.objectStore(PERSON_STORE).put(person);
			await finished(tx);
		},
		async getWorkspaceKeys(userId, workspaceId) {
			const db = await open();
			const index = db.transaction(WORKSPACE_KEY_STORE, 'readonly').objectStore(WORKSPACE_KEY_STORE).index('userWorkspace');
			const rows = (await promised(index.getAll([userId, workspaceId]))) as Array<StoredWorkspaceKey & { id: string }>;
			return rows.map(({ id: _id, ...key }) => key).sort((a, b) => a.epoch - b.epoch);
		},
		async putWorkspaceKey(key) {
			const db = await open();
			const tx = db.transaction(WORKSPACE_KEY_STORE, 'readwrite');
			tx.objectStore(WORKSPACE_KEY_STORE).put({ ...key, id: wkId(key.userId, key.workspaceId, key.epoch) });
			await finished(tx);
		},
		async deleteWorkspaceKeys(userId, workspaceId) {
			const db = await open();
			const tx = db.transaction(WORKSPACE_KEY_STORE, 'readwrite');
			const store = tx.objectStore(WORKSPACE_KEY_STORE);
			const ids = await promised(store.index('userWorkspace').getAllKeys([userId, workspaceId]));
			for (const id of ids) store.delete(id);
			await finished(tx);
		},
		async listWorkspaceIds(userId) {
			const db = await open();
			const index = db.transaction(WORKSPACE_KEY_STORE, 'readonly').objectStore(WORKSPACE_KEY_STORE).index('userId');
			// The row ids only (wkId: user|workspace|epoch), so the sealed keys aren't read out.
			const ids = (await promised(index.getAllKeys(userId))) as IDBValidKey[];
			const workspaceIds = ids.map((id) => String(id).split('|')[1] || '').filter(Boolean);
			return [...new Set(workspaceIds)].sort();
		},
		async deletePerson(userId) {
			const db = await open();
			const tx = db.transaction([PERSON_STORE, WORKSPACE_KEY_STORE], 'readwrite');
			tx.objectStore(PERSON_STORE).delete(userId);
			const store = tx.objectStore(WORKSPACE_KEY_STORE);
			const ids = await promised(store.index('userId').getAllKeys(userId));
			for (const id of ids) store.delete(id);
			await finished(tx);
		},
		async replacePerson(person, workspaceKeys) {
			const db = await open();
			const tx = db.transaction([PERSON_STORE, WORKSPACE_KEY_STORE], 'readwrite');
			const store = tx.objectStore(WORKSPACE_KEY_STORE);
			const ids = await promised(store.index('userId').getAllKeys(person.userId));
			for (const id of ids) store.delete(id);
			tx.objectStore(PERSON_STORE).put(person);
			for (const key of workspaceKeys) store.put({ ...key, id: wkId(key.userId, key.workspaceId, key.epoch) });
			await finished(tx);
		},
	};
}

let browserStore: KeyStore | null = null;

/** The device's own store. One per page. */
export function deviceKeyStore(): KeyStore {
	if (!browserStore) browserStore = createIndexedDbKeyStore();
	return browserStore;
}
