// Becoming another device of a person who already has encrypted workspaces (plan decision 46).
//
// Two ways in, one routine. After the check between two of their devices (phase 4) this device holds
// the recovery master key and the identity public key the other device sent; after recovery with the
// phrase (phase 5) it holds the recovery master key alone. Everything else comes from what the server
// already keeps, which it can't open: the identity private key wrapped under the master key, and a
// recovery copy of every workspace key wrapped under it too.
//
//   becomeDevice:        unwrap the identity, make this device's keys, sign them, register them,
//                        keep the person here, then adopt the workspaces' keys
//   adoptWorkspaceKeys:  for each encrypted workspace this device has no key for, open the recovery
//                        copy and seal the key to this device. Also what a device does for a workspace
//                        one of the person's OTHER devices makes later. And, for someone let in to
//                        another person's workspace (decision 66), open the copy that person sealed
//                        to this device, if they're someone this person checked, then write this
//                        person's own recovery copy so their other devices get in the usual way.
//
// What makes it safe against the server:
//   - the identity private key is authenticated by the master key (AES-GCM), so the server can't hand
//     over a different one; and its public half is checked against the private half
//     (importIdentityKey's probe), and against the one the other device sent when there is one;
//   - workspace keys likewise open only with the master key, bound to their workspace and epoch;
//   - the server works out this device's key id itself, and it has to match the one made here.

import { type Bytes, equalBytes, toHex, wipe } from '../crypto/bytes';
import { type KeyDescriptor, openSealedKey, sealKeyForDevice, unwrapSecret, wrapSecret } from '../crypto/contentKeys';
import { generateDeviceKeys } from '../crypto/deviceKeys';
import { CryptoFormatError, DecryptionError, UntrustedKeyError } from '../crypto/errors';
import { importIdentityKey, type IdentityKeyPair, signDeviceKeys } from '../crypto/identityKeys';
import { openRecoveryKit } from '../crypto/recovery';
import { fromBase64Url, toBase64Url } from './base64url';
import type { KeyStore, StoredPerson } from './keyStore';
import type { TrustRow } from './personCheckApi';
import { loadTrustedPeople, type TrustedPeople } from './trustedPeople';
import { phraseSecret } from './recoveryPhrase';
import { type CarriedKey, deviceKeysOf, isSupersededSetup, openKeysToCarryOver, sealCarriedKeys } from './workspaceKeys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RECOVERY_RECIPIENT = 'recovery';

/** The server calls this needs. encryptedWorkspaceApi.ts supplies the real ones; tests supply the server's own code. */
export interface BecomeDeviceApi {
	/** GET /api/e2ee/me: this person's identity row (or null) as the server keeps it. */
	readOwnKeys(): Promise<{ identity: { identityPublicKey: string; identityWrapped: string; recoveryKit: string; recoveryGeneration?: number } | null }>;
	/** POST /api/e2ee/devices. Answers with the key id the server worked out. */
	registerDevice(body: { devicePublicKeys: string; deviceSignature: string; appDeviceId: string }): Promise<{ deviceKeyId: string }>;
	/** GET /api/workspaces/:id/e2ee-keys?device=: this person's copies for one workspace. */
	readWorkspaceKeys(workspaceId: string, deviceKeyId: string): Promise<Array<{ recipient: string; epoch: number; wrapped: string; senderUserId: string }>>;
	/** POST /api/workspaces/:id/e2ee-keys. */
	addDeviceWrap(workspaceId: string, body: { deviceKeyId: string; epoch: number; wrapped: string }): Promise<void>;
	/** GET /api/e2ee/people/trust. Without it (and the next), keys sealed by other people are left alone. */
	readOwnTrust?(): Promise<TrustRow[]>;
	/** POST /api/workspaces/:id/e2ee-keys/recovery: this person's first recovery copy of someone else's workspace. */
	addRecoveryCopy?(workspaceId: string, body: { epoch: number; wrapped: string; recoveryGeneration: number }): Promise<void>;
}

/** This device already holds this person's keys: there's nothing to become. */
export class AlreadyHasKeysError extends Error {
	constructor() {
		super('this device already has encrypted-workspace keys for this person');
		this.name = 'AlreadyHasKeysError';
	}
}

/** The person has no encrypted workspaces yet, so there's nothing to join. */
export class NoIdentityError extends Error {
	constructor() {
		super('there are no encrypted workspaces to open yet');
		this.name = 'NoIdentityError';
	}
}

function workspaceKeyDescriptor(workspaceId: string, epoch: number): KeyDescriptor {
	return { purpose: 'workspace-key', scopeId: workspaceId, epoch };
}

/** The server's count of new phrases, as it sent it: missing (an older server) is 0. */
export function generationOf(value: unknown): number {
	if (value === undefined || value === null) return 0;
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new CryptoFormatError('recovery generation: not a whole number');
	return value;
}

function identityOf(person: StoredPerson): IdentityKeyPair {
	return { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
}

export interface AdoptResult {
	/** Workspaces this device can now open (including ones it already could). */
	opened: string[];
	/** Workspaces whose key couldn't be adopted now; trying again later is safe. */
	failed: string[];
}

export interface BecomeDeviceResult extends AdoptResult {
	deviceKeyId: string;
	/**
	 * Workspaces made on this device while offline under keys of its own, which lost to another
	 * device's: now under the person's real keys, and waiting in the queue to be sent (also in `opened`).
	 */
	carriedOver: string[];
}

/**
 * Makes this device one of the person's devices. `expectedIdentityPublicKey` is what the other device
 * sent in the check (phase 4); null after recovery with the phrase (phase 5), where the master key's
 * authentication of the identity is the whole check. Nothing is kept here unless registration worked.
 *
 * A device already holding keys is refused, with one exception: keys it made itself, offline, for a
 * first encrypted workspace, when another device set up first (workspaceKeys.ts isSupersededSetup).
 * Workspaces made under those have notes only this device holds, so their keys are opened before
 * anything is sent and sealed again to this device's new keys, in the same write that stores them.
 */
export async function becomeDevice(args: {
	store: KeyStore;
	api: BecomeDeviceApi;
	userId: string;
	appDeviceId: string;
	recoveryMasterKey: Uint8Array;
	expectedIdentityPublicKey: Uint8Array | null;
	/** The person's encrypted workspaces, from the workspace list. */
	workspaceIds: readonly string[];
}): Promise<BecomeDeviceResult> {
	const existing = await args.store.getPerson(args.userId);
	if (existing && !existing.pendingSetup) throw new AlreadyHasKeysError();
	if (args.recoveryMasterKey.length !== 32) throw new CryptoFormatError('recovery master key: must be 32 bytes');

	const me = await args.api.readOwnKeys();
	if (existing && (!me.identity || !isSupersededSetup(existing, fromBase64Url(me.identity.identityPublicKey)))) throw new AlreadyHasKeysError();
	if (!me.identity) throw new NoIdentityError();
	const identityPublicKey = fromBase64Url(me.identity.identityPublicKey);
	const recoveryGeneration = generationOf(me.identity.recoveryGeneration);
	if (args.expectedIdentityPublicKey && !equalBytes(identityPublicKey, args.expectedIdentityPublicKey)) {
		throw new UntrustedKeyError("identity: the server's copy isn't the one your other device sent");
	}

	// Throws DecryptionError on a wrong master key or a changed row: nothing has been sent or kept yet.
	const pkcs8 = await unwrapSecret(args.recoveryMasterKey, fromBase64Url(me.identity.identityWrapped), { purpose: 'identity-key', scopeId: args.userId, epoch: 0 });
	let identity: IdentityKeyPair;
	try {
		// Extractable, as decision 39 keeps it: this device may hand it to the person's next one.
		identity = await importIdentityKey(pkcs8, identityPublicKey, true);
	} finally {
		wipe(pkcs8);
	}

	// Opened before anything is sent, so a key that won't open stops here with nothing registered.
	let carried: CarriedKey[] = existing ? await openKeysToCarryOver(args.store, existing) : [];
	const carriedOver = [...new Set(carried.map((key) => key.workspaceId))];
	try {
		const device = await generateDeviceKeys();
		const signature = await signDeviceKeys(identity, args.userId, device.encoded);
		const registered = await args.api.registerDevice({
			devicePublicKeys: toBase64Url(device.encoded),
			deviceSignature: toBase64Url(signature),
			appDeviceId: String(args.appDeviceId || '').slice(0, 200),
		});
		const deviceKeyId = toHex(device.keyId);
		if (registered.deviceKeyId !== deviceKeyId) throw new UntrustedKeyError('device: the server named a different key id for this device');

		const person = personFrom({ userId: args.userId, identityPublicKey, identity, recoveryMasterKey: args.recoveryMasterKey, recoveryGeneration, device, signature });
		if (existing) {
			// The superseded setup goes in the same write that brings the new keys and its workspaces' keys.
			const rows = await sealCarriedKeys(person, carried);
			carried = [];
			await args.store.replacePerson(person, rows);
		} else {
			await args.store.putPerson(person);
		}

		// The carried-over workspaces aren't on the server yet: nothing there to adopt.
		const adopted = await adoptWorkspaceKeys({
			store: args.store,
			api: args.api,
			userId: args.userId,
			workspaceIds: args.workspaceIds.filter((id) => !carriedOver.includes(String(id || '').trim().toLowerCase())),
		});
		return { deviceKeyId, opened: [...carriedOver, ...adopted.opened], failed: adopted.failed, carriedOver };
	} finally {
		for (const { key } of carried) wipe(key);
	}
}

/**
 * Whether this device holds keys it made itself, offline, that lost to another device's (workspaceKeys.ts
 * isSupersededSetup). Asks the server only when the device's setup is unconfirmed, which it almost
 * never is. Throws when the server can't be asked.
 */
export async function hasSupersededSetupHere(args: { store: KeyStore; api: Pick<BecomeDeviceApi, 'readOwnKeys'>; userId: string }): Promise<boolean> {
	const person = await args.store.getPerson(args.userId);
	if (!person?.pendingSetup) return false;
	const me = await args.api.readOwnKeys();
	return isSupersededSetup(person, me.identity ? fromBase64Url(me.identity.identityPublicKey) : null);
}

function personFrom(args: {
	userId: string;
	identityPublicKey: Bytes;
	identity: IdentityKeyPair;
	recoveryMasterKey: Uint8Array;
	recoveryGeneration: number;
	device: Awaited<ReturnType<typeof generateDeviceKeys>>;
	signature: Bytes;
}): StoredPerson {
	const { device, signature } = args;
	return {
		userId: args.userId,
		identityPublicKey: args.identityPublicKey,
		identityPrivateKey: args.identity.privateKey,
		recoveryMasterKey: new Uint8Array(args.recoveryMasterKey),
		// The master key just opened this row's wrapped identity, which a new phrase replaces, so it
		// belongs to this row's generation.
		recoveryGeneration: args.recoveryGeneration,
		device: {
			keyId: device.keyId,
			encoded: device.encoded,
			x25519Private: device.x25519Private,
			mlkemSecret: device.mlkemSecret,
			signature,
		},
		// Registered already: later workspaces made here just name this device.
		pendingSetup: null,
		createdAt: new Date().toISOString(),
	};
}

/** The six words don't open this person's recovery kit (or the kit was changed: the two look alike). */
export class WrongPhraseError extends Error {
	constructor() {
		super("those words don't open your keys");
		this.name = 'WrongPhraseError';
	}
}

/**
 * Makes this device one of the person's devices with their recovery phrase instead of another device
 * (decision 46: the same routine, a different source of the master key). The phrase is what makes it
 * safe to take the identity from the server without a check: a kit the server swapped in wouldn't
 * open with these words. Nothing is kept here, and nothing sent, unless the words open the kit.
 */
export async function becomeDeviceWithPhrase(args: {
	store: KeyStore;
	api: BecomeDeviceApi;
	userId: string;
	appDeviceId: string;
	words: readonly string[];
	workspaceIds: readonly string[];
	onProgress?: (fraction: number) => void;
}): Promise<BecomeDeviceResult> {
	// Asked before the words are stretched (a second or two on a phone): the same rule as becomeDevice's.
	const existing = await args.store.getPerson(args.userId);
	if (existing && !existing.pendingSetup) throw new AlreadyHasKeysError();
	const me = await args.api.readOwnKeys();
	if (existing && (!me.identity || !isSupersededSetup(existing, fromBase64Url(me.identity.identityPublicKey)))) throw new AlreadyHasKeysError();
	if (!me.identity) throw new NoIdentityError();
	let recoveryMasterKey: Bytes;
	try {
		recoveryMasterKey = await openRecoveryKit({
			kit: fromBase64Url(me.identity.recoveryKit),
			passphrase: phraseSecret(args.words),
			userId: args.userId,
			onProgress: args.onProgress,
		});
	} catch (error) {
		if (error instanceof DecryptionError) throw new WrongPhraseError();
		throw error;
	}
	try {
		return await becomeDevice({
			store: args.store,
			api: args.api,
			userId: args.userId,
			appDeviceId: args.appDeviceId,
			recoveryMasterKey,
			expectedIdentityPublicKey: null,
			workspaceIds: args.workspaceIds,
		});
	} finally {
		wipe(recoveryMasterKey);
	}
}

/**
 * Gives this device its own copy of each workspace's key, from the recovery copy. Skips workspaces it
 * already has every epoch of. A workspace that fails (offline, removed from it, a bad row) is listed
 * and the rest carry on.
 */
export async function adoptWorkspaceKeys(args: {
	store: KeyStore;
	api: BecomeDeviceApi;
	userId: string;
	workspaceIds: readonly string[];
}): Promise<AdoptResult> {
	const person = await args.store.getPerson(args.userId);
	if (!person) throw new CryptoFormatError('adopt: this device has no keys for this person');
	const deviceKeyId = toHex(person.device.keyId);
	const opened: string[] = [];
	const failed: string[] = [];
	// Who this person checked, fetched once, only if some workspace has a key from someone else.
	let trusted: TrustedPeople | null = null;
	for (const raw of args.workspaceIds) {
		const workspaceId = String(raw || '').trim().toLowerCase();
		if (!UUID.test(workspaceId)) {
			failed.push(String(raw));
			continue;
		}
		try {
			const haveEpochs = new Set((await args.store.getWorkspaceKeys(args.userId, workspaceId)).map((key) => key.epoch));
			const rows = await args.api.readWorkspaceKeys(workspaceId, deviceKeyId);
			const recoveryRows = rows.filter((row) => row.recipient === RECOVERY_RECIPIENT && !haveEpochs.has(row.epoch));
			for (const row of recoveryRows) {
				const descriptor = workspaceKeyDescriptor(workspaceId, row.epoch);
				let workspaceKey: Bytes | null = null;
				try {
					workspaceKey = await unwrapSecret(person.recoveryMasterKey, fromBase64Url(row.wrapped), descriptor);
					const sealed = await sealKeyForDevice({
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
					// Kept here first, so this device opens the workspace whatever happens next. The server's
					// copy is bookkeeping (which devices hold which workspace, what removing a device
					// deletes); this device reads its own key from here, so a failed upload costs it nothing.
					await args.store.putWorkspaceKey({ userId: args.userId, workspaceId, epoch: row.epoch, sealed, senderUserId: args.userId });
					try {
						await args.api.addDeviceWrap(workspaceId, { deviceKeyId, epoch: row.epoch, wrapped: toBase64Url(sealed) });
					} catch (error) {
						console.warn(`[e2ee] kept the key for ${workspaceId} here, but could not tell the server`, error);
					}
				} finally {
					if (workspaceKey) wipe(workspaceKey);
				}
			}
			// Still missing: a copy sealed to this device by someone who let this person in.
			const heldNow = new Set((await args.store.getWorkspaceKeys(args.userId, workspaceId)).map((key) => key.epoch));
			const fromOthers = rows.filter((row) => row.recipient === deviceKeyId && row.senderUserId !== args.userId && !heldNow.has(row.epoch));
			if (fromOthers.length > 0 && args.api.readOwnTrust && args.api.addRecoveryCopy) {
				trusted ??= await loadTrustedPeople({ api: { readOwnTrust: () => args.api.readOwnTrust!() }, userId: args.userId, ownIdentityPublicKey: person.identityPublicKey });
				for (const row of fromOthers) await adoptFromSomeoneElse({ ...args, person, workspaceId, row, trusted });
			}
			const nowHave = new Set((await args.store.getWorkspaceKeys(args.userId, workspaceId)).map((key) => key.epoch));
			if (nowHave.has(0)) opened.push(workspaceId);
			else failed.push(workspaceId);
		} catch (error) {
			console.warn(`[e2ee] could not adopt the key for ${workspaceId}; it can be tried again`, error);
			failed.push(workspaceId);
		}
	}
	return { opened, failed };
}

/**
 * A workspace key sealed to this device by someone who let this person in (decision 66). It opens only
 * if that sender is someone this person checked, with the identity key they had then: anyone else, a
 * server-made key included, is refused (decision 24). Then this person's recovery copy goes to the
 * server first, so their other devices can get in; only once it's there is the key kept here, sealed by
 * this person themselves, so a failure leaves nothing half done and the next try starts clean. After
 * that the key reads like any other of theirs (openWorkspaceKey).
 */
async function adoptFromSomeoneElse(args: {
	store: KeyStore;
	api: BecomeDeviceApi;
	userId: string;
	person: StoredPerson;
	workspaceId: string;
	row: { epoch: number; wrapped: string; senderUserId: string };
	trusted: TrustedPeople;
}): Promise<void> {
	const { person, workspaceId, row } = args;
	const descriptor = workspaceKeyDescriptor(workspaceId, row.epoch);
	// Looked up by the sender the server names. The signature is what decides: a copy really signed by
	// someone else this person checked would open under their key too, and that's still a key from
	// someone checked; one signed by anybody unchecked opens under no key here, whatever the label says.
	const candidates = args.trusted.get(row.senderUserId) ?? [];
	if (candidates.length === 0) throw new UntrustedKeyError('workspace key: sealed by someone this person has not checked');
	let workspaceKey: Bytes | null = null;
	for (const senderIdentity of candidates) {
		try {
			workspaceKey = await openSealedKey({ sealed: fromBase64Url(row.wrapped), descriptor, recipient: deviceKeysOf(person), senderIdentity });
			break;
		} catch (error) {
			if (!(error instanceof DecryptionError)) throw error;
		}
	}
	if (!workspaceKey) throw new UntrustedKeyError('workspace key: not signed by the person it says it is from');
	try {
		const forRecovery = await wrapSecret(person.recoveryMasterKey, workspaceKey, descriptor);
		await args.api.addRecoveryCopy!(workspaceId, { epoch: row.epoch, wrapped: toBase64Url(forRecovery), recoveryGeneration: person.recoveryGeneration ?? 0 });
		const sealed = await sealKeyForDevice({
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
		await args.store.putWorkspaceKey({ userId: args.userId, workspaceId, epoch: row.epoch, sealed, senderUserId: args.userId });
	} finally {
		wipe(workspaceKey);
	}
}
