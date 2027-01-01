// A new recovery phrase, and every other device picking it up (plan decisions 52 and 53; the server's
// side is server/e2eeRecovery.js).
//
// A new phrase replaces the recovery master key (RMK), not just the words that open it: the old
// phrase must open nothing on the live server. So one device, holding the current RMK, makes a new
// one and, in a single request, sends everything that was sealed under the old:
//   - the recovery kit (the new RMK under the new words, Argon2id) and the identity wrapped under it;
//   - every workspace's recovery copy, opened with the old RMK and wrapped under the new;
//   - the new RMK sealed to each of the person's other devices (a "delivery"), signed by the
//     identity, to devices whose keys the identity signed, so the server can't add one of its own;
//   - optionally the asking device's passkey copy under the new key (the server deletes all others).
// The whole change is signed by the identity key, and the server refuses it unless the workspaces and
// devices are exactly the ones it has, so nothing sealed under the old key is left behind.
//
// The other devices pick their delivery up (pickUpRecoveryDelivery): on start, on the nudge the
// server sends, and before anything that needs the current key (answering a check, a passkey copy).
//
// A dropped connection is the awkward case: the server can store the change and the answer never
// arrive. The device making it gets no delivery of its own, so it keeps the new key as pending until
// it knows. If the server then counts that generation and the stored identity opens with the pending
// key, the change was ours and it went through.
//
// The honest limit (decision 52): until workspace keys rotate (a later phase), the old phrase plus a
// copy of the database from before the change still opens those workspaces. The live server can't.

import { type Bytes, equalBytes, toHex, wipe } from '../crypto/bytes';
import { type KeyDescriptor, openSealedKey, sealKeyForDevice, unwrapSecret, wrapSecret } from '../crypto/contentKeys';
import { decodeDevicePublicKeys, type DeviceKeys } from '../crypto/deviceKeys';
import { CryptoFormatError, DecryptionError } from '../crypto/errors';
import { exportIdentityPrivateKey, type IdentityKeyPair, importIdentityKey } from '../crypto/identityKeys';
import { createRecoveryMasterKey, openRecoveryKit, wrapRecoveryMasterKey } from '../crypto/recovery';
import { type RecoveryChange, signRecoveryChange } from '../crypto/recoverySignatures';
import { fromBase64Url, toBase64Url } from './base64url';
import { generationOf, NoIdentityError, WrongPhraseError } from './becomeDevice';
import type { KeyStore, StoredPerson } from './keyStore';
import { verifiedRemovals } from './deviceRemoval';
import { sealForPasskey } from './passkeyCopy';
import { readRemovedDevices, rememberRemovedDevices } from './removedDevicesHere';
import { phraseSecret } from './recoveryPhrase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RECOVERY_RECIPIENT = 'recovery';

/** The server calls this needs. pairingApi.ts supplies the real ones; tests supply the server's own code. */
export interface RecoveryChangeApi {
	/** GET /api/e2ee/me: the identity row and every device, with the keys the identity signed. */
	readOwnKeysAndDevices(): Promise<{
		identity: { identityWrapped: string; recoveryKit: string; recoveryGeneration?: number } | null;
		devices: Array<{ keyId: string; devicePublicKeys: string; deviceSignature: string; revokedAt: string | null; revocationSignature?: string | null }>;
	}>;
	/** GET /api/workspaces/:id/e2ee-keys?device=: this person's copies for one workspace. */
	readWorkspaceKeys(workspaceId: string, deviceKeyId: string): Promise<Array<{ recipient: string; epoch: number; wrapped: string }>>;
	/** GET /api/e2ee/recovery?device=: the server's generation, and a new key waiting for this device. */
	readDelivery(deviceKeyId: string): Promise<{ generation: number; delivery: { generation: number; sealed: string } | null }>;
	/** POST /api/e2ee/recovery. */
	postRecoveryChange(body: unknown): Promise<{ generation: number }>;
	/**
	 * GET /api/e2ee/archives: the workspaces Start over locked. Their copies are under the archived
	 * key, which this device doesn't hold, and a new phrase leaves them where they are (the old phrase
	 * opens them). Left out, nothing is taken as locked.
	 */
	readLockedWorkspaceIds?(): Promise<string[]>;
}

/** What a delivery is: the person's RMK of one generation. The device making a phrase seals with it; the others open with it. */
export function recoveryDeliveryDescriptor(userId: string, generation: number): KeyDescriptor {
	return { purpose: 'recovery-master-key', scopeId: userId, epoch: generation };
}

function workspaceKeyDescriptor(workspaceId: string, epoch: number): KeyDescriptor {
	return { purpose: 'workspace-key', scopeId: workspaceId, epoch };
}

function identityOf(person: StoredPerson): IdentityKeyPair {
	return { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
}

function deviceKeysOf(person: StoredPerson): DeviceKeys {
	return {
		public: decodeDevicePublicKeys(person.device.encoded),
		encoded: person.device.encoded,
		keyId: person.device.keyId,
		x25519Private: person.device.x25519Private,
		mlkemSecret: person.device.mlkemSecret,
	};
}

/** Whether `rmk` opens the identity the server keeps now: only the current RMK does. */
async function opensCurrentIdentity(rmk: Uint8Array, userId: string, identityWrapped: string): Promise<boolean> {
	try {
		wipe(await unwrapSecret(rmk, fromBase64Url(identityWrapped), { purpose: 'identity-key', scopeId: userId, epoch: 0 }));
		return true;
	} catch {
		return false;
	}
}

export type PickUpOutcome =
	/** This device's key is the current one. */
	| 'current'
	/** A newer key was waiting (or this device's own change had gone through): now held. */
	| 'picked-up'
	/** The server has a newer phrase and nothing for this device: the phrase itself is the way. */
	| 'no-delivery'
	/** This device has no keys of this person's. */
	| 'no-keys';

/**
 * Brings this device's RMK up to the server's generation, if the server has moved on. Never goes
 * backwards: a delivery older than or equal to what this device holds is ignored. A request that
 * fails throws, and nothing here changes.
 */
export async function pickUpRecoveryDelivery(args: { store: KeyStore; api: RecoveryChangeApi; userId: string }): Promise<PickUpOutcome> {
	const person = await args.store.getPerson(args.userId);
	if (!person) return 'no-keys';
	const mine = person.recoveryGeneration ?? 0;
	const answer = await args.api.readDelivery(toHex(person.device.keyId));
	const serverGeneration = generationOf(answer.generation);
	if (serverGeneration <= mine) return 'current';

	// Our own change, its answer lost? Then the identity the server keeps opens with the pending key.
	const pending = person.pendingRecovery;
	if (pending && pending.generation === serverGeneration) {
		const me = await args.api.readOwnKeysAndDevices();
		if (me.identity && generationOf(me.identity.recoveryGeneration) === serverGeneration && (await opensCurrentIdentity(pending.recoveryMasterKey, args.userId, me.identity.identityWrapped))) {
			await promote(args.store, args.userId, pending.recoveryMasterKey, serverGeneration);
			return 'picked-up';
		}
	}

	const delivery = answer.delivery;
	if (!delivery || generationOf(delivery.generation) !== serverGeneration) return 'no-delivery';
	// Sealed by the person's own identity to this device's keys, bound to this generation: the server
	// can neither make one nor pass an old one off as new. Throws DecryptionError otherwise.
	const rmk = await openSealedKey({
		sealed: fromBase64Url(delivery.sealed),
		descriptor: recoveryDeliveryDescriptor(args.userId, serverGeneration),
		recipient: deviceKeysOf(person),
		senderIdentity: person.identityPublicKey,
	});
	try {
		if (rmk.length !== 32) throw new CryptoFormatError('recovery delivery: not a master key');
		await promote(args.store, args.userId, rmk, serverGeneration);
	} finally {
		wipe(rmk);
	}
	return 'picked-up';
}

async function promote(store: KeyStore, userId: string, rmk: Uint8Array, generation: number): Promise<void> {
	// Read again, so a change made meanwhile (a setup confirmed) isn't written over.
	const latest = await store.getPerson(userId);
	if (!latest) return;
	await store.putPerson({ ...latest, recoveryMasterKey: new Uint8Array(rmk), recoveryGeneration: generation, pendingRecovery: null });
}

/** This device holds a key from before a phrase changed elsewhere, and there's no new one waiting for it. */
export class RecoveryOutOfDateError extends Error {
	constructor() {
		super('your recovery phrase was changed on another device');
		this.name = 'RecoveryOutOfDateError';
	}
}

/**
 * The server lists as live a device this one has seen removed, with a signed removal (decision 55).
 * That's a removed device being brought back, so the new phrase is sealed to nobody: the change stops.
 */
export class RemovedDeviceListedError extends Error {
	constructor() {
		super('a device you removed is listed as one of yours again');
		this.name = 'RemovedDeviceListedError';
	}
}

/** Another device made a new phrase while this one was making its own. This device now holds that one's key. */
export class RecoveryChangedElsewhereError extends Error {
	constructor() {
		super('your recovery phrase was just changed on another device');
		this.name = 'RecoveryChangedElsewhereError';
	}
}

/** Whether `words` open the recovery kit the server keeps now, to `rmk`. Argon2id: slow, so only when it matters. */
async function wordsOpenCurrentKit(api: RecoveryChangeApi, userId: string, words: readonly string[], rmk: Uint8Array): Promise<boolean> {
	const me = await api.readOwnKeysAndDevices();
	if (!me.identity) return false;
	try {
		const opened = await openRecoveryKit({ kit: fromBase64Url(me.identity.recoveryKit), passphrase: phraseSecret(words), userId });
		try {
			return equalBytes(opened, rmk);
		} finally {
			wipe(opened);
		}
	} catch {
		return false;
	}
}

/**
 * Makes `words` the person's recovery phrase, replacing the RMK. `passkey` (the fingerprint the screen
 * asked for first) gets its copy under the new key in the same request. Returns the new generation.
 *
 * Throws RecoveryOutOfDateError when this device can't hold the current key; the server's refusals
 * as PairingRequestError (E2EE_WORKSPACES_CHANGED, E2EE_DEVICES_CHANGED: something changed meanwhile,
 * try again); PairingUnreachableError when the answer didn't come back, in which case the change may
 * have gone through: the next pickUpRecoveryDelivery settles it.
 */
export async function makeNewRecoveryPhrase(args: {
	store: KeyStore;
	api: RecoveryChangeApi;
	userId: string;
	words: readonly string[];
	/** The person's encrypted workspaces, from the workspace list. The server checks the set is complete. */
	workspaceIds: readonly string[];
	passkey?: { credentialId: string; prfSecret: Uint8Array } | null;
	onProgress?: (fraction: number) => void;
}): Promise<{ generation: number }> {
	// Never replace a phrase this device doesn't hold the current key of.
	const pendingBefore = (await args.store.getPerson(args.userId))?.pendingRecovery ?? null;
	const picked = await pickUpRecoveryDelivery(args);
	if (picked === 'no-delivery') throw new RecoveryOutOfDateError();
	if (picked === 'picked-up' && pendingBefore) {
		// An earlier attempt whose answer was lost went through. Done, if it was these words.
		const now = await args.store.getPerson(args.userId);
		if (now && now.recoveryGeneration === pendingBefore.generation && equalBytes(now.recoveryMasterKey, pendingBefore.recoveryMasterKey) && (await wordsOpenCurrentKit(args.api, args.userId, args.words, now.recoveryMasterKey))) {
			return { generation: pendingBefore.generation };
		}
	}
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new CryptoFormatError('new phrase: this device has no keys for this person');
	const me = await args.api.readOwnKeysAndDevices();
	if (!me.identity) throw new NoIdentityError();
	const generation = generationOf(me.identity.recoveryGeneration);
	if ((person.recoveryGeneration ?? 0) !== generation) throw new RecoveryOutOfDateError();
	const next = generation + 1;
	const deviceKeyId = toHex(person.device.keyId);
	const oldRmk = person.recoveryMasterKey;

	// Kept before anything is sent: if the answer is lost, this is the only copy of the new key. A
	// pending key for this same generation is reused, so trying again can't leave two candidates.
	const newRmk = person.pendingRecovery?.generation === next ? new Uint8Array(person.pendingRecovery.recoveryMasterKey) : createRecoveryMasterKey();
	await args.store.putPerson({ ...person, pendingRecovery: { generation: next, recoveryMasterKey: new Uint8Array(newRmk) } });

	try {
		const workspaces: Array<{ workspaceId: string; epoch: number; wrapped: Uint8Array }> = [];
		// Locked by Start over: under the old phrase, which stays theirs. Asked fresh, as the rest is.
		const locked = new Set((await args.api.readLockedWorkspaceIds?.()) ?? []);
		for (const raw of args.workspaceIds) {
			const workspaceId = String(raw || '').trim().toLowerCase();
			if (!UUID.test(workspaceId)) throw new CryptoFormatError('new phrase: invalid workspace id');
			if (locked.has(workspaceId)) continue;
			const rows = await args.api.readWorkspaceKeys(workspaceId, deviceKeyId);
			for (const row of rows.filter((r) => r.recipient === RECOVERY_RECIPIENT)) {
				const descriptor = workspaceKeyDescriptor(workspaceId, row.epoch);
				let workspaceKey: Bytes;
				try {
					workspaceKey = await unwrapSecret(oldRmk, fromBase64Url(row.wrapped), descriptor);
				} catch (error) {
					// Sealed under a key this device doesn't hold: another device's phrase landed a moment ago.
					if (error instanceof DecryptionError) throw await changedElsewhere(args, next);
					throw error;
				}
				try {
					workspaces.push({ workspaceId, epoch: row.epoch, wrapped: await wrapSecret(newRmk, workspaceKey, descriptor) });
				} finally {
					wipe(workspaceKey);
				}
			}
		}

		const pkcs8 = await exportIdentityPrivateKey(identityOf(person));
		let identityWrapped: Bytes;
		try {
			identityWrapped = await wrapSecret(newRmk, pkcs8, { purpose: 'identity-key', scopeId: args.userId, epoch: 0 });
		} finally {
			wipe(pkcs8);
		}

		// Only to devices this person's identity signed: sealKeyForDevice refuses any other, so a device
		// the server slipped into the list stops the whole change instead of receiving the key.
		// And never to a device this one has seen removed with a signed removal, whatever the server
		// says now (decision 55). Removals in this very list are checked and remembered first.
		const justVerified = await verifiedRemovals(person.identityPublicKey, args.userId, me.devices.map((device) => ({
			keyId: device.keyId,
			revokedAt: device.revokedAt,
			revocationSignature: device.revocationSignature ?? null,
		})));
		rememberRemovedDevices(args.userId, justVerified);
		const removedHere = readRemovedDevices(args.userId);
		const deliveries: Array<{ deviceKeyId: string; sealed: Uint8Array }> = [];
		for (const device of me.devices) {
			if (device.revokedAt || device.keyId === deviceKeyId) continue;
			if (removedHere.has(device.keyId)) throw new RemovedDeviceListedError();
			deliveries.push({
				deviceKeyId: device.keyId,
				sealed: await sealKeyForDevice({
					secret: newRmk,
					descriptor: recoveryDeliveryDescriptor(args.userId, next),
					recipient: {
						userId: args.userId,
						identityPublicKey: person.identityPublicKey,
						encodedDeviceKeys: fromBase64Url(device.devicePublicKeys),
						deviceSignature: fromBase64Url(device.deviceSignature),
					},
					sender: identityOf(person),
				}),
			});
		}

		const passkeyWrap = args.passkey
			? { credentialId: args.passkey.credentialId, wrapped: await sealForPasskey({ recoveryMasterKey: newRmk, prfSecret: args.passkey.prfSecret, userId: args.userId, credentialId: args.passkey.credentialId, generation: next }) }
			: null;

		// The slow part (Argon2id, 64 MiB), last, so a refusal-to-be costs nothing before it.
		const recoveryKit = await wrapRecoveryMasterKey({ masterKey: newRmk, passphrase: phraseSecret(args.words), userId: args.userId, onProgress: args.onProgress });

		const change: RecoveryChange = { userId: args.userId, generation, fromDeviceKeyId: deviceKeyId, recoveryKit, identityWrapped, workspaces, deliveries, passkeyWrap };
		const signature = await signRecoveryChange(identityOf(person), change);
		let result: { generation: number };
		try {
			result = await args.api.postRecoveryChange({
				generation,
				fromDeviceKeyId: deviceKeyId,
				recoveryKit: toBase64Url(recoveryKit),
				identityWrapped: toBase64Url(identityWrapped),
				workspaces: workspaces.map((w) => ({ workspaceId: w.workspaceId, epoch: w.epoch, wrapped: toBase64Url(w.wrapped) })),
				deliveries: deliveries.map((d) => ({ deviceKeyId: d.deviceKeyId, sealed: toBase64Url(d.sealed) })),
				passkeyWrap: passkeyWrap ? { credentialId: passkeyWrap.credentialId, wrapped: toBase64Url(passkeyWrap.wrapped) } : null,
				signature: toBase64Url(signature),
			});
		} catch (error) {
			if (await settleAfterFailure({ ...args, next, newRmk, error })) return { generation: next };
			throw error;
		}
		if (generationOf(result.generation) !== next) throw new CryptoFormatError('new phrase: the server counted a different generation');
		await promote(args.store, args.userId, newRmk, next);
		return { generation: next };
	} finally {
		wipe(newRmk);
	}
}

export type AdoptOutcome =
	/** The new phrase's key is this device's now. */
	| 'adopted'
	/** Nothing to do: the server hasn't moved on past what this device holds. */
	| 'current';

/**
 * A device holding a key from before a phrase changed elsewhere, with nothing waiting for it
 * (pickUpRecoveryDelivery said 'no-delivery'), takes the new key from the new phrase, typed once.
 * The words are the proof, as for a new device: the kit opens only with them. And the key they open
 * must unlock this person's own identity, the one this device already holds, so a kit and identity
 * the server made up between them can't pass. WrongPhraseError when the words don't open it; nothing
 * changes here unless everything checks out.
 */
export async function adoptNewPhrase(args: {
	store: KeyStore;
	api: RecoveryChangeApi;
	userId: string;
	words: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<AdoptOutcome> {
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new CryptoFormatError('new phrase: this device has no keys for this person');
	const me = await args.api.readOwnKeysAndDevices();
	if (!me.identity) throw new NoIdentityError();
	const generation = generationOf(me.identity.recoveryGeneration);
	const mine = person.recoveryGeneration ?? 0;
	// Never backwards: a server claiming an older phrase gets nothing from the words.
	if (generation < mine) return 'current';

	let rmk: Bytes;
	try {
		rmk = await openRecoveryKit({ kit: fromBase64Url(me.identity.recoveryKit), passphrase: phraseSecret(args.words), userId: args.userId, onProgress: args.onProgress });
	} catch (error) {
		if (error instanceof DecryptionError) throw new WrongPhraseError();
		throw error;
	}
	try {
		if (rmk.length !== 32) throw new CryptoFormatError('new phrase: not a master key');
		// Already up to date: the words were still checked, so wrong ones aren't taken as right.
		if (generation === mine) return 'current';
		const pkcs8 = await unwrapSecret(rmk, fromBase64Url(me.identity.identityWrapped), { purpose: 'identity-key', scopeId: args.userId, epoch: 0 });
		try {
			// Signs and verifies against the public key this device already trusts: throws if they differ.
			await importIdentityKey(pkcs8, person.identityPublicKey, false);
		} finally {
			wipe(pkcs8);
		}
		await promote(args.store, args.userId, rmk, generation);
		return 'adopted';
	} finally {
		wipe(rmk);
	}
}

async function dropPending(store: KeyStore, userId: string, next: number): Promise<void> {
	const person = await store.getPerson(userId);
	if (person?.pendingRecovery?.generation === next) await store.putPerson({ ...person, pendingRecovery: null });
}

/** Another device's phrase got there first: take its key if it's waiting, and say so. */
async function changedElsewhere(args: { store: KeyStore; api: RecoveryChangeApi; userId: string }, next: number): Promise<Error> {
	await dropPending(args.store, args.userId, next);
	try {
		await pickUpRecoveryDelivery(args);
	} catch {
		// Offline now: the next start picks it up.
	}
	return new RecoveryChangedElsewhereError();
}

/**
 * After the request failed: true if the change went through anyway (ours, its answer lost, then
 * refused as already done, and with these words). Throws RecoveryChangedElsewhereError when another
 * device's phrase won. A definite refusal drops the pending key; a lost answer keeps it.
 */
async function settleAfterFailure(args: { store: KeyStore; api: RecoveryChangeApi; userId: string; words: readonly string[]; next: number; newRmk: Uint8Array; error: unknown }): Promise<boolean> {
	const code = (args.error as { code?: unknown } | null)?.code;
	const refused = typeof (args.error as { status?: unknown } | null)?.status === 'number';
	if (!refused) return false; // Unreachable: keep the pending key; the next pick-up settles it.
	if (code !== 'E2EE_RECOVERY_CHANGED') {
		await dropPending(args.store, args.userId, args.next);
		return false;
	}
	// Perhaps our own earlier attempt: if the server holds it, pick-up promotes the pending key. Or
	// another device's phrase won: pick-up takes its key instead.
	try {
		await pickUpRecoveryDelivery(args);
	} catch {
		return false;
	}
	const person = await args.store.getPerson(args.userId);
	if (person && (person.recoveryGeneration ?? 0) === args.next && equalBytes(person.recoveryMasterKey, args.newRmk) && (await wordsOpenCurrentKit(args.api, args.userId, args.words, args.newRmk))) return true;
	throw await changedElsewhere(args, args.next);
}
