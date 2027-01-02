// Making an encrypted workspace's keys on this device, and opening them again (plan decisions 30-38).
//
// The first encrypted workspace a person makes also makes them: an identity (Ed25519), this device's
// keys (X25519 + ML-KEM-768, signed by the identity), and a recovery master key locked under their
// phrase with Argon2id. Every encrypted workspace then gets a fresh workspace key (WK), sealed to
// this device and wrapped under the recovery master key, and both copies go to the server in the
// same request that makes the workspace (POST /api/workspaces, server/e2eeKeys.js).
//
// Everything is written here BEFORE the request goes, so a workspace made offline works at once and
// its request can wait in the queue. Preparing the same workspace twice gives the same key: a retry
// whose first answer got lost must not leave this device with a different key from the server's.
//
// Notes use room keys derived from the WK (decision 38), so phase 3 needs no table of note keys:
//   room key = HKDF(WK, info = label "note-key", room id, epoch)
// Someone given one note's key (phase 6) can't work back to the WK or to any other note's key.
// Rotation (phase 8) makes later epochs' keys at random and wraps them; epoch 0 stays derived.

import { label } from '../crypto/algorithms';
import { type Bytes, encodeFields, equalBytes, toHex, u32be, utf8, wipe } from '../crypto/bytes';
import { type KeyDescriptor, generateContentKey, openSealedKey, sealKeyForDevice, wrapSecret } from '../crypto/contentKeys';
import { type DeviceKeys, decodeDevicePublicKeys, generateDeviceKeys } from '../crypto/deviceKeys';
import { CryptoFormatError, UntrustedKeyError } from '../crypto/errors';
import { exportIdentityPrivateKey, generateIdentityKey, type IdentityKeyPair, signDeviceKeys } from '../crypto/identityKeys';
import { AES_KEY_LENGTH, hkdf } from '../crypto/primitives';
import { createRecoveryMasterKey, wrapRecoveryMasterKey } from '../crypto/recovery';
import { toBase64Url } from './base64url';
import type { KeyStore, SetupPayload, StoredPerson, StoredWorkspaceKey } from './keyStore';
import { phraseSecret } from './recoveryPhrase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The `e2ee` part of POST /api/workspaces. */
export interface CreateE2eePayload {
	setup?: SetupPayload;
	deviceKeyId?: string;
	workspaceKey: { forDevice: string; forRecovery: string };
	/** Which recovery phrase `forRecovery` is wrapped under; the server refuses an old one (decision 53). */
	recoveryGeneration: number;
}

/** Thrown when a person's first encrypted workspace is prepared without their new phrase. */
export class PhraseRequiredError extends Error {
	constructor() {
		super('the first encrypted workspace needs a recovery phrase');
		this.name = 'PhraseRequiredError';
	}
}

function workspaceKeyDescriptor(workspaceId: string, epoch: number): KeyDescriptor {
	return { purpose: 'workspace-key', scopeId: workspaceId, epoch };
}

function canonicalWorkspaceId(workspaceId: string): string {
	const id = String(workspaceId || '').trim().toLowerCase();
	if (!UUID.test(id)) throw new CryptoFormatError('workspace id: not a canonical uuid');
	return id;
}

/** This device's own keys, as the crypto layer takes them. */
export function deviceKeysOf(person: StoredPerson): DeviceKeys {
	return {
		public: decodeDevicePublicKeys(person.device.encoded),
		encoded: person.device.encoded,
		keyId: person.device.keyId,
		x25519Private: person.device.x25519Private,
		mlkemSecret: person.device.mlkemSecret,
	};
}

function identityOf(person: StoredPerson): IdentityKeyPair {
	return { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
}

/** Whether this device already holds this person's keys, which decides screen 2 or 2b. */
export async function hasEncryptionKeysHere(store: KeyStore, userId: string): Promise<boolean> {
	return Boolean(await store.getPerson(userId));
}

/** The person's identity, this device's keys and their recovery, made once, on this device. */
async function setUpPerson(args: {
	store: KeyStore;
	userId: string;
	appDeviceId: string;
	phraseWords: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<StoredPerson> {
	const identity = await generateIdentityKey();
	const device = await generateDeviceKeys();
	const recoveryMasterKey = createRecoveryMasterKey();
	const signature = await signDeviceKeys(identity, args.userId, device.encoded);
	const pkcs8 = await exportIdentityPrivateKey(identity);
	let identityWrapped: Bytes;
	try {
		identityWrapped = await wrapSecret(recoveryMasterKey, pkcs8, { purpose: 'identity-key', scopeId: args.userId, epoch: 0 });
	} finally {
		wipe(pkcs8);
	}
	// The slow part (Argon2id, 64 MiB): a second or two on a phone.
	const recoveryKit = await wrapRecoveryMasterKey({
		masterKey: recoveryMasterKey,
		passphrase: phraseSecret(args.phraseWords),
		userId: args.userId,
		onProgress: args.onProgress,
	});
	const person: StoredPerson = {
		userId: args.userId,
		identityPublicKey: identity.publicKey,
		identityPrivateKey: identity.privateKey,
		recoveryMasterKey,
		// A person's first phrase: the server starts counting from 0 too.
		recoveryGeneration: 0,
		device: {
			keyId: device.keyId,
			encoded: device.encoded,
			x25519Private: device.x25519Private,
			mlkemSecret: device.mlkemSecret,
			signature,
		},
		pendingSetup: {
			identityPublicKey: toBase64Url(identity.publicKey),
			identityWrapped: toBase64Url(identityWrapped),
			recoveryKit: toBase64Url(recoveryKit),
			devicePublicKeys: toBase64Url(device.encoded),
			deviceSignature: toBase64Url(signature),
			appDeviceId: String(args.appDeviceId || '').slice(0, 200),
		},
		createdAt: new Date().toISOString(),
	};
	await args.store.putPerson(person);
	return person;
}

/**
 * Everything the server needs to make `workspaceId` encrypted, with this device's copy of the key
 * already stored. `phraseWords` is needed only the first time (PhraseRequiredError otherwise).
 */
export async function prepareEncryptedWorkspace(args: {
	store: KeyStore;
	userId: string;
	workspaceId: string;
	appDeviceId: string;
	phraseWords?: readonly string[] | null;
	onProgress?: (fraction: number) => void;
}): Promise<CreateE2eePayload> {
	const workspaceId = canonicalWorkspaceId(args.workspaceId);
	let person = await args.store.getPerson(args.userId);
	if (!person) {
		if (!args.phraseWords || args.phraseWords.length === 0) throw new PhraseRequiredError();
		person = await setUpPerson({ store: args.store, userId: args.userId, appDeviceId: args.appDeviceId, phraseWords: args.phraseWords, onProgress: args.onProgress });
	}

	const descriptor = workspaceKeyDescriptor(workspaceId, 0);
	const existing = (await args.store.getWorkspaceKeys(args.userId, workspaceId)).find((key) => key.epoch === 0);
	let workspaceKey: Bytes;
	let forDevice: Bytes;
	if (existing) {
		// Prepared before (a retry, or a replay from the offline queue): the same key again.
		workspaceKey = await openSealedKey({ sealed: existing.sealed, descriptor, recipient: deviceKeysOf(person), senderIdentity: person.identityPublicKey });
		forDevice = existing.sealed;
	} else {
		workspaceKey = generateContentKey();
		forDevice = await sealKeyForDevice({
			secret: workspaceKey,
			descriptor,
			recipient: {
				userId: args.userId,
				identityPublicKey: person.identityPublicKey,
				encodedDeviceKeys: person.device.encoded,
				deviceSignature: person.device.signature,
			},
			sender: identityOf(person),
		});
		await args.store.putWorkspaceKey({ userId: args.userId, workspaceId, epoch: 0, sealed: forDevice, senderUserId: args.userId });
	}
	try {
		const forRecovery = await wrapSecret(person.recoveryMasterKey, workspaceKey, descriptor);
		const keys = { forDevice: toBase64Url(forDevice), forRecovery: toBase64Url(forRecovery) };
		const recoveryGeneration = person.recoveryGeneration ?? 0;
		return person.pendingSetup
			? { setup: person.pendingSetup, workspaceKey: keys, recoveryGeneration }
			: { deviceKeyId: toHex(person.device.keyId), workspaceKey: keys, recoveryGeneration };
	} finally {
		wipe(workspaceKey);
	}
}

/**
 * Setting up encryption to join someone else's workspace (decision 66): the person's identity, this
 * device's keys and their recovery, made here, with no workspace of their own. Returns what
 * POST /api/e2ee/setup takes as `setup` (confirmSetup once the server has it), or null when this
 * person is already set up here and the server has it.
 */
export async function prepareJoinSetup(args: {
	store: KeyStore;
	userId: string;
	appDeviceId: string;
	phraseWords: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<SetupPayload | null> {
	const existing = await args.store.getPerson(args.userId);
	if (existing) return existing.pendingSetup ?? null;
	if (args.phraseWords.length === 0) throw new PhraseRequiredError();
	const person = await setUpPerson(args);
	return person.pendingSetup ?? null;
}

/** The server has accepted this person's setup: later workspaces just name this device. */
export async function confirmSetup(store: KeyStore, userId: string): Promise<void> {
	const person = await store.getPerson(userId);
	if (!person || !person.pendingSetup) return;
	await store.putPerson({ ...person, pendingSetup: null });
}

/**
 * The server already holds a different identity for this person (409 E2EE_IDENTITY_EXISTS), so
 * the one made here never counted. Only an UNCONFIRMED setup is ever thrown away: one the server
 * accepted is the real identity. And only one that nothing uses yet: a workspace made offline under
 * it has notes encrypted with its key, which would be unreadable for good (attack review, 2026-12-28).
 * That setup stays, and is carried over when this device is set up (becomeDevice.ts). Returns whether
 * anything was removed.
 */
export async function discardUnconfirmedSetup(store: KeyStore, userId: string): Promise<boolean> {
	const person = await store.getPerson(userId);
	if (!person || !person.pendingSetup) return false;
	if ((await store.listWorkspaceIds(userId)).length > 0) return false;
	await store.deletePerson(userId);
	forgetOpenedKeys(userId);
	return true;
}

/**
 * Keys this device made itself, offline, for a setup the server never took because another of the
 * person's devices set up first: the server holds a different identity. Workspaces made here under it
 * still open here, but nothing made under it can be sent until this device is set up with the
 * person's real keys, which carries those workspaces over (becomeDevice.ts).
 */
export function isSupersededSetup(person: StoredPerson | null, serverIdentityPublicKey: Bytes | null): boolean {
	return Boolean(person?.pendingSetup && serverIdentityPublicKey && !equalBytes(person.identityPublicKey, serverIdentityPublicKey));
}

/** A workspace key opened to be sealed again to this device's new keys. */
export type CarriedKey = { workspaceId: string; epoch: number; key: Bytes };

/**
 * Every workspace key of a superseded setup, opened, before anything is sent: one that won't open
 * stops the set-up with nothing changed, rather than losing that workspace's notes. The caller wipes
 * them (sealCarriedKeys does).
 */
export async function openKeysToCarryOver(store: KeyStore, person: StoredPerson): Promise<CarriedKey[]> {
	const opened: CarriedKey[] = [];
	try {
		for (const workspaceId of await store.listWorkspaceIds(person.userId)) {
			for (const row of await store.getWorkspaceKeys(person.userId, workspaceId)) {
				// A setup the server never took was never shared: every key in it is this person's own.
				if (row.senderUserId !== person.userId) throw new UntrustedKeyError('carry over: a key sealed by someone else');
				const key = await openSealedKey({
					sealed: row.sealed,
					descriptor: workspaceKeyDescriptor(workspaceId, row.epoch),
					recipient: deviceKeysOf(person),
					senderIdentity: person.identityPublicKey,
				});
				opened.push({ workspaceId, epoch: row.epoch, key });
			}
		}
	} catch (error) {
		for (const carried of opened) wipe(carried.key);
		throw error;
	}
	return opened;
}

/** Those keys sealed to `person`, the device's new keys, ready for KeyStore.replacePerson. Wipes them. */
export async function sealCarriedKeys(person: StoredPerson, carried: readonly CarriedKey[]): Promise<StoredWorkspaceKey[]> {
	const rows: StoredWorkspaceKey[] = [];
	try {
		for (const { workspaceId, epoch, key } of carried) {
			const sealed = await sealKeyForDevice({
				secret: key,
				descriptor: workspaceKeyDescriptor(workspaceId, epoch),
				recipient: {
					userId: person.userId,
					identityPublicKey: person.identityPublicKey,
					encodedDeviceKeys: person.device.encoded,
					deviceSignature: person.device.signature,
				},
				sender: identityOf(person),
			});
			rows.push({ userId: person.userId, workspaceId, epoch, sealed, senderUserId: person.userId });
		}
	} finally {
		for (const { key } of carried) wipe(key);
	}
	return rows;
}

// ---- opening keys -------------------------------------------------------------------------------

// Opened workspace keys, in memory only, for this page's life.
const opened = new Map<string, Bytes>();
const openedKey = (userId: string, workspaceId: string, epoch: number) => `${userId}|${workspaceId}|${epoch}`;

/** This device's copy of a workspace key, or null if it doesn't have one for that epoch. */
export async function openWorkspaceKey(store: KeyStore, userId: string, workspaceId: string, epoch = 0): Promise<Bytes | null> {
	const id = canonicalWorkspaceId(workspaceId);
	const cacheKey = openedKey(userId, id, epoch);
	const cached = opened.get(cacheKey);
	if (cached) return cached;
	const person = await store.getPerson(userId);
	if (!person) return null;
	const row = (await store.getWorkspaceKeys(userId, id)).find((key) => key.epoch === epoch);
	if (!row) return null;
	// Phase 3 has no other people's keys: a row sealed by anyone else is refused, not trusted.
	if (row.senderUserId !== userId) throw new UntrustedKeyError('workspace key: sealed by someone this device has not checked');
	const workspaceKey = await openSealedKey({
		sealed: row.sealed,
		descriptor: workspaceKeyDescriptor(id, epoch),
		recipient: deviceKeysOf(person),
		senderIdentity: person.identityPublicKey,
	});
	opened.set(cacheKey, workspaceKey);
	return workspaceKey;
}

/** A room's key (decision 38). The room must be in the workspace whose key is given. */
export async function deriveRoomKey(workspaceKey: Uint8Array, workspaceId: string, roomId: string, epoch = 0): Promise<Bytes> {
	const id = canonicalWorkspaceId(workspaceId);
	if (!roomId.startsWith(`${id}:`) || roomId.length <= id.length + 1) throw new CryptoFormatError('room key: the room is not in this workspace');
	if (workspaceKey.length !== AES_KEY_LENGTH) throw new CryptoFormatError('room key: workspace key must be 32 bytes');
	return hkdf(
		workspaceKey,
		new Uint8Array(0),
		encodeFields([
			['label', label('note-key')],
			['room', utf8(roomId)],
			['epoch', u32be(epoch)],
		]),
		AES_KEY_LENGTH,
	);
}

/** This device's key id, which names it as the writer in every frame; null if it has no keys here. */
export async function deviceKeyIdHere(store: KeyStore, userId: string): Promise<Bytes | null> {
	const person = await store.getPerson(userId);
	return person ? person.device.keyId : null;
}

function forgetOpenedKeys(userId: string): void {
	for (const [cacheKey, key] of opened) {
		if (cacheKey.startsWith(`${userId}|`)) {
			wipe(key);
			opened.delete(cacheKey);
		}
	}
}

/** Signing out: every key of this person's leaves this device. */
export async function removeEncryptionKeysHere(store: KeyStore, userId: string): Promise<void> {
	forgetOpenedKeys(userId);
	await store.deletePerson(userId);
}
