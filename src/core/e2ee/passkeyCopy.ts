// A passkey's sealed copy of your keys (plan decisions 52 and 53): how the fingerprint that unlocks
// Freeman also opens your encrypted workspaces, after a cleared browser or on a new device.
//
// WebAuthn's PRF extension lets a passkey hand the page a secret of its own: 32 bytes made inside the
// authenticator from the passkey and a fixed input (appLock.ts PASSKEY_PRF_INPUT), the same every
// time, on every device a password manager syncs that passkey to. The server never sees it.
//
//   PRF secret --HKDF(person, passkey)--> wrapping key --wraps--> recovery master key
//
// Made with no extra touch: every fingerprint check asks for the secret, and a device holding the keys
// that unlocks with a passkey whose copy is missing (or doesn't open) makes one (keepPasskeyCopy).
// After a cleared browser, "Unlock with fingerprint" asks only the passkeys with copies, opens the
// master key with the secret, and becomes a device exactly as the recovery phrase does
// (becomeDeviceWithPasskey, becomeDevice.ts).
//
// Why the server can't use it: it never sees the secret, so it can't make a copy that opens, and
// AES-GCM means a copy it changed won't open either. Each copy is bound to one person, one passkey and
// one recovery generation, so one can't be passed off as another's, nor a copy of a replaced key
// (a new phrase deletes them all, decision 53) as the current one. The identity signature on each
// copy is for the server's sake: it stops a stolen session alone from overwriting one.
//
// What it doesn't protect against: whoever holds the passkey (the unlocked phone, the password
// manager's account) holds the keys too, exactly as whoever holds the phrase does.

import { label } from '../crypto/algorithms';
import { type Bytes, encodeFields, equalBytes, utf8, wipe } from '../crypto/bytes';
import { type KeyDescriptor, unwrapSecret, wrapSecret } from '../crypto/contentKeys';
import { CryptoFormatError, DecryptionError } from '../crypto/errors';
import type { IdentityKeyPair } from '../crypto/identityKeys';
import { AES_KEY_LENGTH, hkdf, sha256 } from '../crypto/primitives';
import { signPasskeyWrap } from '../crypto/recoverySignatures';
import { fromBase64Url, toBase64Url } from './base64url';
import { type AdoptResult, type BecomeDeviceApi, becomeDevice } from './becomeDevice';
import type { KeyStore, StoredPerson } from './keyStore';

/** The server calls this needs. pairingApi.ts supplies the real ones; tests supply the server's own code. */
export interface PasskeyCopyApi {
	/** GET /api/e2ee/passkey-wraps: the copies at the current generation (null: no encrypted workspaces yet). */
	listCopies(): Promise<{ generation: number | null; copies: Array<{ credentialId: string; wrapped: string }> }>;
	/** PUT /api/e2ee/passkey-wraps/:credentialId. */
	putCopy(credentialId: string, body: { generation: number; wrapped: string; signature: string }): Promise<void>;
}

async function wrappingKey(prfSecret: Uint8Array, userId: string, credentialId: string): Promise<Bytes> {
	if (prfSecret.length !== AES_KEY_LENGTH) throw new CryptoFormatError('passkey secret: must be 32 bytes');
	if (!userId || !credentialId) throw new CryptoFormatError('passkey copy: no person or passkey');
	// Bound to what it opens here, so one passkey's secret could never open another person's copy, or
	// another passkey's. The id is hashed in: WebAuthn allows ids long enough to overflow HKDF's info.
	return hkdf(
		prfSecret,
		new Uint8Array(0),
		encodeFields([
			['label', label('passkey-copy')],
			['user', utf8(userId)],
			['credential', await sha256(utf8(credentialId))],
		]),
		AES_KEY_LENGTH,
	);
}

function copyDescriptor(userId: string, generation: number): KeyDescriptor {
	if (!Number.isSafeInteger(generation) || generation < 0) throw new CryptoFormatError('passkey copy: generation must be a whole number');
	return { purpose: 'recovery-master-key', scopeId: userId, epoch: generation };
}

/** The recovery master key, sealed so only this passkey (and this person, and this generation) opens it. */
export async function sealForPasskey(args: { recoveryMasterKey: Uint8Array; prfSecret: Uint8Array; userId: string; credentialId: string; generation: number }): Promise<Bytes> {
	const key = await wrappingKey(args.prfSecret, args.userId, args.credentialId);
	try {
		return await wrapSecret(key, args.recoveryMasterKey, copyDescriptor(args.userId, args.generation));
	} finally {
		wipe(key);
	}
}

/** Throws DecryptionError when it doesn't open: a different passkey, person or generation, or a changed copy. */
export async function openPasskeyCopy(args: { wrapped: Uint8Array; prfSecret: Uint8Array; userId: string; credentialId: string; generation: number }): Promise<Bytes> {
	const key = await wrappingKey(args.prfSecret, args.userId, args.credentialId);
	try {
		const opened = await unwrapSecret(key, args.wrapped, copyDescriptor(args.userId, args.generation));
		if (opened.length !== AES_KEY_LENGTH) {
			wipe(opened);
			throw new DecryptionError('passkey copy: not a master key');
		}
		return opened;
	} finally {
		wipe(key);
	}
}

function identityOf(person: StoredPerson): IdentityKeyPair {
	return { privateKey: person.identityPrivateKey, publicKey: person.identityPublicKey };
}

export type KeepOutcome =
	/** A copy was made, or one that didn't open was replaced. */
	| 'made'
	/** The server's copy already opens to this device's key. */
	| 'kept'
	/** This device has no keys of this person's: nothing to copy. */
	| 'no-keys'
	/** This person has no encrypted workspaces on the server yet (or not confirmed yet). */
	| 'none'
	/** This device's key is from before a new phrase: it must pick up the new one first. */
	| 'stale';

/**
 * After an unlock: makes sure this passkey has a copy of the key this device holds. Asks the server
 * for the copies, checks the one for this passkey opens to the same key, and seals and sends one if
 * not. A request that fails throws; nothing is queued, since the next unlock tries again anyway.
 */
export async function keepPasskeyCopy(args: { store: KeyStore; api: PasskeyCopyApi; userId: string; credentialId: string; prfSecret: Uint8Array }): Promise<KeepOutcome> {
	const person = await args.store.getPerson(args.userId);
	if (!person) return 'no-keys';
	const listed = await args.api.listCopies();
	if (listed.generation === null) return 'none';
	if ((person.recoveryGeneration ?? 0) !== listed.generation) return 'stale';
	const generation = listed.generation;

	const existing = listed.copies.find((copy) => copy.credentialId === args.credentialId);
	if (existing) {
		let opened: Bytes | null = null;
		try {
			opened = await openPasskeyCopy({ wrapped: fromBase64Url(existing.wrapped), prfSecret: args.prfSecret, userId: args.userId, credentialId: args.credentialId, generation });
			if (equalBytes(opened, person.recoveryMasterKey)) return 'kept';
		} catch (error) {
			// Doesn't open (made by a passkey answering with another secret, or changed): replaced below.
			if (!(error instanceof DecryptionError) && !(error instanceof CryptoFormatError)) throw error;
		} finally {
			wipe(opened);
		}
	}

	const wrapped = await sealForPasskey({ recoveryMasterKey: person.recoveryMasterKey, prfSecret: args.prfSecret, userId: args.userId, credentialId: args.credentialId, generation });
	const signature = await signPasskeyWrap(identityOf(person), { userId: args.userId, credentialId: args.credentialId, generation, wrapped });
	await args.api.putCopy(args.credentialId, { generation, wrapped: toBase64Url(wrapped), signature: toBase64Url(signature) });
	return 'made';
}

/** The server holds no copy for the passkey that answered (removed since, or a new phrase in between). */
export class NoPasskeyCopyError extends Error {
	constructor() {
		super('this passkey has no copy of your keys');
		this.name = 'NoPasskeyCopyError';
	}
}

/** The passkey's secret doesn't open its copy (or the copy was changed: the two look alike). */
export class PasskeyCopyWontOpenError extends Error {
	constructor() {
		super("this passkey's copy of your keys doesn't open");
		this.name = 'PasskeyCopyWontOpenError';
	}
}

/**
 * "Unlock with fingerprint" on a device without the keys (L3): the passkey that answered opens its
 * copy, and the master key inside makes this a device as the phrase would (decision 46, one routine).
 * Asks for the copies after the touch rather than trusting a list from before it. Nothing is kept
 * here, and nothing sent, unless the copy opens.
 */
export async function becomeDeviceWithPasskey(args: {
	store: KeyStore;
	api: BecomeDeviceApi & PasskeyCopyApi;
	userId: string;
	appDeviceId: string;
	credentialId: string;
	prfSecret: Uint8Array;
	workspaceIds: readonly string[];
}): Promise<{ deviceKeyId: string } & AdoptResult> {
	const listed = await args.api.listCopies();
	const copy = listed.generation === null ? undefined : listed.copies.find((row) => row.credentialId === args.credentialId);
	if (!copy || listed.generation === null) throw new NoPasskeyCopyError();
	let recoveryMasterKey: Bytes;
	try {
		recoveryMasterKey = await openPasskeyCopy({ wrapped: fromBase64Url(copy.wrapped), prfSecret: args.prfSecret, userId: args.userId, credentialId: args.credentialId, generation: listed.generation });
	} catch (error) {
		if (error instanceof DecryptionError || error instanceof CryptoFormatError) throw new PasskeyCopyWontOpenError();
		throw error;
	}
	try {
		return await becomeDevice({
			store: args.store,
			api: args.api,
			userId: args.userId,
			appDeviceId: args.appDeviceId,
			recoveryMasterKey,
			// As with the phrase: the master key authenticates the identity, and only this passkey's
			// secret, which the server never had, could have sealed this copy.
			expectedIdentityPublicKey: null,
			workspaceIds: args.workspaceIds,
		});
	} finally {
		wipe(recoveryMasterKey);
	}
}
